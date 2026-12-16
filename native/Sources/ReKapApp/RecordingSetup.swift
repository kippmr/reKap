import Carbon.HIToolbox
import SwiftUI

// Use the property wrapper on Command Line Tools builds without the SwiftUI macro plugin.
typealias ViewState<Value> = SwiftUI.State<Value>

@MainActor
final class RecordingSetup: NSObject, NSWindowDelegate {
  private static var current: RecordingSetup?
  // macOS may quit and reopen the app when the user grants access.
  private static var pendingKey: String { "recordingSetupPending." + Paths.userData }
  private let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 480, height: 480),
    styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)

  static func canOpenCropper(atLaunch: Bool) async -> Bool {
    let screen = await Permissions.hasScreenCaptureAccess()
    if !screen || (Settings.bool("recordAudio") && !Permissions.hasMicrophoneAccess)
      || (atLaunch && UserDefaults.standard.bool(forKey: pendingKey))
    {
      show(screen: screen)
      return false
    }
    UserDefaults.standard.removeObject(forKey: pendingKey)
    current?.window.close()
    return true
  }

  static func show(screen: Bool) {
    UserDefaults.standard.set(true, forKey: pendingKey)
    if current == nil {
      let setup = RecordingSetup()
      current = setup
      let window = setup.window
      window.isReleasedWhenClosed = false
      window.animationBehavior = .utilityWindow
      window.delegate = setup
      window.title = "Set up \(App.name)"
      window.titleVisibility = .hidden
      window.titlebarAppearsTransparent = true
      window.isMovableByWindowBackground = true
      // AppKit owns the full 480-point height, including the transparent title bar.
      let host = NSHostingView(rootView: RecordingSetupView(screen: screen))
      host.sizingOptions = []
      host.safeAreaRegions = []
      window.contentView = host
      window.center()
    }
    NSApp.activate()
    current?.window.makeKeyAndOrderFront(nil)
  }

  /// Keep the setup card beside Settings when there is room, even on a second display.
  static func prepareCard(_ row: CGRect, beside settings: CGRect) async -> CGRect? {
    guard let window = current?.window,
      let display = NSScreen.screens.first(where: { $0.frame.contains(CGPoint(x: settings.midX, y: settings.midY)) })
    else { return nil }
    let area = display.visibleFrame
    let size = window.frame.size
    let y = min(max(area.minY, settings.midY - size.height / 2), area.maxY - size.height)
    let positions = [settings.maxX + 12, settings.minX - size.width - 12]
    guard let target = positions.map({ CGRect(x: $0, y: y, width: size.width, height: size.height) }).first(where: area.contains) else {
      return nil
    }
    if window.frame != target {
      // Fade across displays instead of sweeping a window through unrelated workspaces.
      if window.screen != display || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        await animateSetup(duration: 0.13) { window.animator().alphaValue = 0 }
        window.setFrame(target, display: true)
        await animateSetup(duration: 0.18) { window.animator().alphaValue = 1 }
      } else {
        await animateSetup(duration: 0.38) { window.animator().setFrame(target, display: true) }
      }
    }
    guard !row.isEmpty else { return nil }
    return CGRect(x: window.frame.minX + row.minX, y: window.frame.maxY - row.maxY, width: row.width, height: row.height)
  }

  // Authentication can take focus away from Settings while a drop is completing.
  // Wait for the user to return before launching another permission check.
  static var canRefreshPermissions: Bool {
    guard !IsSecureEventInputEnabled() else { return false }
    return NSApp.isActive || NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.systempreferences"
  }

  static func bringForward() {
    NSApp.activate()
    current?.window.makeKeyAndOrderFront(nil)
  }

  func windowWillClose(_ notification: Notification) {
    Self.current = nil
  }
}

struct RecordingSetupView: View {
  @ViewState var screen: Bool
  @ViewState private var wantsMic = Settings.bool("recordAudio")
  @ViewState private var mic = Permissions.hasMicrophoneAccess
  @ViewState private var guideRequest = 0
  @ViewState private var showingGuide = false
  @ViewState private var showFallback = false
  @ViewState private var rowFrame = CGRect.zero
  @ViewState private var showKeyboard = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ViewState private var error = ""
  @ViewState private var shortcut = Shortcuts.isRegistered ? Settings.shortcuts["triggerCropper"] : nil
  private var ready: Bool { screen && (!wantsMic || mic) }

  var body: some View {
    ZStack {
      if showKeyboard {
        VStack(spacing: 16) {
          ShortcutKeyboard(shortcut: shortcut.flatMap(Accelerator.init))
          Button("Open Recorder") { Task { await Windows.openCropper() } }
            .buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
        }
        .padding(.bottom, 26)
        .transition(.opacity.animation(.easeOut(duration: 0.32).delay(0.16)))
      } else {
        permissions
          .transition(.opacity.animation(.easeIn(duration: 0.24)))
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(.regularMaterial)
    .task {
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(1))
        if Task.isCancelled { return }
        guard RecordingSetup.canRefreshPermissions else { continue }
        if !screen {
          let granted = await Permissions.hasScreenCaptureAccess()
          if Task.isCancelled { return }
          guard RecordingSetup.canRefreshPermissions else { continue }
          screen = granted
        }
        mic = Permissions.hasMicrophoneAccess
        wantsMic = Settings.bool("recordAudio")
        shortcut = Shortcuts.isRegistered ? Settings.shortcuts["triggerCropper"] : nil
      }
    }
    .task(id: screen ? 0 : guideRequest) {
      guard guideRequest > 0 && !screen else { return }
      await presentGuide()
    }
    .task(id: ready) {
      guard ready else {
        showKeyboard = false
        return
      }
      // Let the user see the completed permission before changing pages.
      if showingGuide || guideRequest > 0 { try? await Task.sleep(for: .milliseconds(300)) }
      if !Task.isCancelled { withAnimation { showKeyboard = true } }
    }
  }

  private func presentGuide() async {
    let panel = ScreenRecordingGuide()
    defer {
      panel.dismissGuide()
      withAnimation(.easeOut(duration: 0.2)) { showingGuide = false }
    }
    // Keep the row in place while Settings opens. Only show inline instructions
    // if we actually need the fallback.
    let deadline = ContinuousClock.now + .seconds(5)
    while !Task.isCancelled {
      if let target = ScreenRecordingGuide.target() {
        if !showingGuide {
          let source = await RecordingSetup.prepareCard(rowFrame, beside: target.settings)
          guard !Task.isCancelled, let current = ScreenRecordingGuide.target() else { return }
          showingGuide = true
          await panel.present(from: source, to: current.guide, reduceMotion: reduceMotion) {
            guideRequest = 0
            RecordingSetup.bringForward()
          }
        } else if panel.frame != target.guide {
          panel.setFrame(target.guide, display: true)
        }
      } else if showingGuide {
        guideRequest = 0
        return
      } else if ContinuousClock.now >= deadline {
        withAnimation(.easeOut(duration: 0.24)) { showFallback = true }
        return
      }
      try? await Task.sleep(for: .milliseconds(120))
    }
  }

  private var permissions: some View {
    VStack(spacing: 12) {
      Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 52, height: 52)
      Text("Set up \(App.name)").font(.largeTitle.bold())
      Text("Allow access in macOS to start recording.").foregroundStyle(.secondary)
      ZStack {
        if showingGuide && !screen {
          Text("Complete in System Settings")
            .font(.callout.weight(.medium)).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.secondary.opacity(0.35), style: StrokeStyle(dash: [5, 4])))
        } else {
          PermissionRow.screen(granted: screen) {
            showFallback = false
            guideRequest += 1
            Permissions.openSystemSettings("Privacy_ScreenCapture")
          }
        }
      }
      .frame(height: 68)
      .onGeometryChange(for: CGRect.self) {
        $0.frame(in: .global)
      } action: {
        rowFrame = $0
      }
      .animation(.easeOut(duration: 0.18), value: screen)
      if showFallback && !screen {
        Text("Turn on \(App.name) in Screen & System Audio Recording.\nIf it’s missing, drag the app below into the list.")
          .multilineTextAlignment(.center)
        RecordingAppDragItem()
      }
      if wantsMic {
        PermissionRow.row("Microphone", "mic.fill", "Include your voice.", mic) {
          Task {
            mic = await Permissions.ensureMicrophone(fallback: { false })
            if !mic { Permissions.openSystemSettings("Privacy_Microphone") }
          }
        }
        if !mic {
          Button("Continue without microphone") {
            do {
              try Settings.set("recordAudio", false)
              wantsMic = false
            } catch { self.error = error.localizedDescription }
          }
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }.padding(.horizontal, 28)
  }
}

enum PermissionRow {
  static func screen(granted: Bool, action: @escaping () -> Void) -> some View {
    row("Screen Recording", "rectangle.dashed.badge.record", "Capture the area you select.", granted, action: action)
  }

  static func row(_ title: String, _ icon: String, _ detail: String, _ granted: Bool, action: @escaping () -> Void) -> some View {
    HStack(spacing: 14) {
      Image(systemName: icon).font(.title2).foregroundStyle(.white)
        .frame(width: 36, height: 36).background(.blue, in: RoundedRectangle(cornerRadius: 9))
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.headline)
        Text(detail).font(.callout).foregroundStyle(.secondary)
      }
      Spacer()
      if granted {
        Label("Done", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
      } else {
        Button("Allow", action: action).accessibilityLabel("Allow " + title)
      }
    }.padding(16).background(.background, in: RoundedRectangle(cornerRadius: 16))
  }
}
