import ApplicationServices
import Carbon.HIToolbox
import SwiftUI

/// Both System Settings and the Accessibility API report positions from the top left.
enum ScreenRecordingLayout {
  // A small window-sharing indicator can precede the actual Settings window.
  static func settingsFrame(in frames: [CGRect]) -> CGRect? {
    frames.first { $0.width >= 640 && $0.height >= 480 }
  }

  static func guideFrame(settings: CGRect, list: CGRect?, display: CGRect) -> CGRect? {
    // Without Accessibility access, macOS only exposes the window. Use the standard
    // macOS 27 pane dimensions, with the sidebar on the left and the list at the top.
    let target = list ?? CGRect(x: settings.maxX - 488, y: settings.minY + 120, width: 468, height: 454)
    let frame = CGRect(x: target.minX, y: target.maxY + 8, width: target.width, height: 100)
    guard frame.width >= 360, display.contains(frame), settings.intersects(target) else { return nil }
    return frame
  }
}

@MainActor
func animateSetup(duration: TimeInterval, changes: () -> Void) async {
  await withCheckedContinuation { continuation in
    NSAnimationContext.runAnimationGroup { context in
      context.duration = duration
      context.timingFunction = CAMediaTimingFunction(controlPoints: 0.25, 0.85, 0.25, 1)
      changes()
    } completionHandler: {
      continuation.resume()
    }
  }
}

/// A separate, nonactivating window keeps System Settings in front during the drag.
@MainActor
final class ScreenRecordingGuide: NSPanel {
  // A nonactivating panel can still take keyboard focus when clicked. This panel
  // only needs mouse events, including while dragging the app into Settings.
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  init() {
    super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    isReleasedWhenClosed = false
    hidesOnDeactivate = false
    isOpaque = false
    backgroundColor = .clear
    hasShadow = true
    level = .floating
    title = "\(App.name) Screen Recording"
    animationBehavior = .none
  }

  func present(from source: CGRect?, to destination: CGRect, reduceMotion: Bool, dismiss: @escaping () -> Void) async {
    let origin = reduceMotion ? nil : source
    var start = destination
    if let origin {
      start.origin = CGPoint(x: origin.midX - start.width / 2, y: origin.midY - start.height / 2)
    } else if !reduceMotion {
      start.origin.y -= 18
    }
    ignoresMouseEvents = true
    setFrame(start, display: false)
    contentView = NSHostingView(rootView: GuideCard(source: origin?.size, dismiss: dismiss))
    alphaValue = origin == nil ? 0 : 1
    orderFrontRegardless()
    await animateSetup(duration: origin == nil ? 0.28 : 0.78) {
      animator().alphaValue = 1
      animator().setFrame(destination, display: true)
    }
    ignoresMouseEvents = false
    debugLog("Screen recording guide at \(frame) from \(start)")
  }

  func dismissGuide() {
    guard isVisible else { return }
    ignoresMouseEvents = true
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.16
      animator().alphaValue = 0
    } completionHandler: { [self] in
      orderOut(nil)
    }
  }

  /// Follow moves across displays, but don't put a guide over another app or a system dialog.
  static func target() -> (guide: CGRect, settings: CGRect)? {
    guard !IsSecureEventInputEnabled(),
      let app = NSWorkspace.shared.frontmostApplication, app.bundleIdentifier == "com.apple.systempreferences",
      let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
    else { return nil }
    let frames = windows.compactMap { window -> CGRect? in
      guard window[kCGWindowOwnerPID as String] as? Int == Int(app.processIdentifier), window[kCGWindowLayer as String] as? Int == 0,
        let bounds = window[kCGWindowBounds as String] as? NSDictionary
      else { return nil }
      return CGRect(dictionaryRepresentation: bounds)
    }
    guard let settings = ScreenRecordingLayout.settingsFrame(in: frames) else { return nil }
    let displays = NSScreen.screens.map { screen in
      let frame = screen.visibleFrame
      return CGRect(x: frame.minX, y: Screens.primaryHeight - frame.maxY, width: frame.width, height: frame.height)
    }
    let list = Self.recordingList(pid: app.processIdentifier, settings: settings)
    guard let guide = displays.compactMap({ ScreenRecordingLayout.guideFrame(settings: settings, list: list, display: $0) }).first
    else { return nil }
    let next = Screens.frame(x: guide.minX, y: guide.minY, width: guide.width, height: guide.height)
    return (next, Screens.frame(x: settings.minX, y: settings.minY, width: settings.width, height: settings.height))
  }

  // Never ask for Accessibility. If already trusted, measure the group containing
  // the first list and its +/- controls, which grows with the number of entries.
  private static func recordingList(pid: pid_t, settings: CGRect) -> CGRect? {
    guard AXIsProcessTrusted() else { return nil }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.1)
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(settings.maxX - 90), Float(settings.minY + 136), &hit) == .success else {
      return nil
    }
    while let element = hit {
      var role: CFTypeRef?
      AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role)
      if role as? String == kAXGroupRole, let rect = bounds(of: element), rect.width >= 360,
        rect.minX > settings.minX + 100, rect.minY >= settings.minY + 90, rect.height >= 48
      {
        return rect
      }
      var parent: CFTypeRef?
      guard AXUIElementCopyAttributeValue(element, kAXParentAttribute as CFString, &parent) == .success,
        let parent, CFGetTypeID(parent) == AXUIElementGetTypeID()
      else { return nil }
      hit = (parent as! AXUIElement)
    }
    return nil
  }

  private static func bounds(of element: AXUIElement) -> CGRect? {
    var position: CFTypeRef?
    var size: CFTypeRef?
    var rect = CGRect.zero
    guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &position) == .success,
      AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &size) == .success,
      let position, let size, CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID(),
      AXValueGetValue(position as! AXValue, .cgPoint, &rect.origin),
      AXValueGetValue(size as! AXValue, .cgSize, &rect.size)
    else { return nil }
    return rect
  }
}

private struct GuideCard: View {
  let source: CGSize?
  @ViewState private var expanded = false
  let dismiss: () -> Void

  var body: some View {
    ZStack {
      if let source, !expanded {
        PermissionRow.screen(granted: false) {}
          .frame(width: source.width, height: source.height)
          .transition(.opacity.combined(with: .scale(scale: 0.96)))
          .accessibilityHidden(true)
      }
      if source == nil || expanded {
        instructions.transition(.opacity.combined(with: .scale(scale: 0.9)))
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .onAppear {
      withAnimation(.easeInOut(duration: 0.32).delay(0.08)) { expanded = true }
    }
  }

  private var instructions: some View {
    HStack(spacing: 14) {
      Button(action: dismiss) {
        Image(systemName: "chevron.left").fontWeight(.semibold).frame(width: 22, height: 22)
      }
      .buttonStyle(.borderless).accessibilityLabel("Back to setup")
      VStack(alignment: .leading, spacing: 8) {
        Label {
          Text("Drag \(App.name) to the list above").font(.headline)
        } icon: {
          Image(systemName: "arrow.up").font(.title3.bold()).foregroundStyle(.blue)
        }
        RecordingAppDragItem()
      }
    }
    .padding(14)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
  }
}

struct RecordingAppDragItem: View {
  var body: some View {
    HStack(spacing: 8) {
      Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 26, height: 26)
      Text(App.name).fontWeight(.medium)
      Spacer()
      Image(systemName: "line.3.horizontal").foregroundStyle(.secondary)
    }
    .padding(.horizontal, 10).frame(height: 40)
    .background(.background, in: RoundedRectangle(cornerRadius: 8))
    .overlay(AppFileDragSource())
  }
}

// SwiftUI's item provider can stage a duplicate .app in com.apple.SwiftUI.Drag-*.
// Give Settings a Finder-style file URL for the actual running bundle instead.
private struct AppFileDragSource: NSViewRepresentable {
  func makeNSView(context: Context) -> DragView { DragView() }
  func updateNSView(_ nsView: DragView, context: Context) {}

  final class DragView: NSView, NSDraggingSource {
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDragged(with event: NSEvent) {
      let item = NSDraggingItem(pasteboardWriter: Bundle.main.bundleURL as NSURL)
      let point = convert(event.locationInWindow, from: nil)
      let frame = NSRect(x: point.x - 18, y: point.y - 18, width: 36, height: 36)
      item.setDraggingFrame(frame, contents: NSApp.applicationIconImage)
      beginDraggingSession(with: [item], event: event, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
      context == .outsideApplication ? .copy : []
    }
  }
}
