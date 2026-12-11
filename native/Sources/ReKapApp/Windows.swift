// reKap's windows: which frame each page gets, and when it opens and closes.
import AppKit
import ReKapCore
import UniformTypeIdentifiers

/// The pages and the settings count screen coordinates from the top left of the primary display, AppKit from its bottom left
@MainActor
enum Screens {
  static var primaryHeight: CGFloat { NSScreen.screens.first?.frame.height ?? 0 }

  static func id(_ screen: NSScreen) -> UInt32 {
    (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
  }

  static func topLeftRect(_ frame: NSRect) -> [String: Any] {
    ["x": frame.minX, "y": primaryHeight - frame.maxY, "width": frame.width, "height": frame.height]
  }

  static func frame(x: CGFloat, y: CGFloat, width: CGFloat, height: CGFloat) -> NSRect {
    NSRect(x: x, y: primaryHeight - y - height, width: width, height: height)
  }

  static var underPointer: NSScreen? {
    NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
  }
}

struct DialogButton {
  var label: String
  var activeLabel: String?
  /// Without an action, the button closes the dialog with its index
  var action: ((DialogHandle) async -> Void)?

  init(_ label: String, activeLabel: String? = nil, action: ((DialogHandle) async -> Void)? = nil) {
    self.label = label
    self.activeLabel = activeLabel
    self.action = action
  }
}

/// What a dialog button's action can do with its dialog
@MainActor
final class DialogHandle {
  var close: (Int?) -> Void = { _ in }
  var update: (_ message: String?, _ defaultId: Int?, _ buttons: [DialogButton]) async -> Void = { _, _, _ in }
}

@MainActor
enum Windows {
  // MARK: Frames

  private static let windowBackground = NSColor(name: nil) { appearance in
    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
      ? NSColor(srgbRed: 0x1c / 255, green: 0x1c / 255, blue: 0x1e / 255, alpha: 1)
      : NSColor(srgbRed: 0xf3 / 255, green: 0xf3 / 255, blue: 0xf5 / 255, alpha: 1)
  }

  /// The macOS 27 chrome: no title bar of its own, the page draws
  /// the toolbar and the system centres the window buttons in a unified toolbar of the same height
  private static func nativeWindow(title: String, width: CGFloat, height: CGFloat, minimum: NSSize? = nil, minimizable: Bool = true)
    -> NSWindow
  {
    var mask: NSWindow.StyleMask = [.titled, .closable, .fullSizeContentView]
    if minimizable { mask.insert(.miniaturizable) }
    if minimum != nil { mask.insert(.resizable) }

    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: mask, backing: .buffered, defer: true)
    window.title = title
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.toolbar = NSToolbar(identifier: "rekap")
    window.toolbarStyle = .unified
    if let minimum { window.contentMinSize = minimum }
    window.collectionBehavior.insert(.fullScreenNone)
    window.backgroundColor = windowBackground
    window.center()
    return window
  }

  /// A window whose page draws everything, over the system's window material (`frame: false`, `vibrancy: 'window'`)
  private static func framelessWindow(title: String, width: CGFloat, height: CGFloat, minimum: NSSize? = nil, hasButtons: Bool) -> NSWindow {
    var mask: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .fullSizeContentView]
    if minimum != nil { mask.insert(.resizable) }

    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: mask, backing: .buffered, defer: true)
    window.title = title
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isMovableByWindowBackground = false
    if let minimum { window.minSize = minimum }

    if !hasButtons {
      for button in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
        window.standardWindowButton(button)?.isHidden = true
      }
    }

    window.center()
    return window
  }

  // MARK: Cropper

  private static var croppers: [UInt32: CropperOverlay] = [:]
  private(set) static var isCropperOpen = false
  private(set) static var isSelectingApp = false
  private static var isCropperRecording = false
  private static var cropperObservers: [NSObjectProtocol] = []

  private static func closeAllCroppers() {
    for observer in cropperObservers {
      NSWorkspace.shared.notificationCenter.removeObserver(observer)
      NotificationCenter.default.removeObserver(observer)
    }
    cropperObservers = []

    let open = croppers.values
    croppers = [:]
    isCropperOpen = false
    isSelectingApp = false
    isCropperRecording = false
    for cropper in open { cropper.close() }

    // Without a window left, reKap is a menu bar item again
    DispatchQueue.main.async { Dock.update() }
  }

  /// Not while recording: the croppers show what is being recorded
  static func closeCropper() {
    if !isCropperRecording { closeAllCroppers() }
  }

  static func closeRecordingCroppers() { closeAllCroppers() }

  static func openCropper() async {
    if isCropperRecording { return }
    closeAllCroppers()

    guard !focusEditorAskingToDiscard(), await Permissions.ensureScreenCapture() else { return }

    if Settings.bool("recordAudio"), !Permissions.hasMicrophoneAccess {
      let isGranted = await Permissions.ensureMicrophone {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "reKap cannot access the microphone."
        alert.informativeText =
          "Audio recording is enabled but reKap does not have access to the microphone. Continue without audio or grant reKap access to the microphone in System Settings."
        alert.addButton(withTitle: "Continue")
        alert.addButton(withTitle: "Open System Settings")
        NSApp.activate(ignoringOtherApps: true)

        if alert.runModal() == .alertFirstButtonReturn {
          try? Settings.set("recordAudio", false)
          return true
        }

        Permissions.openSystemSettings("Privacy_Microphone")
        return false
      }

      if !isGranted { return }
    }

    // Another call got here while this one was asking
    if isCropperOpen { return }
    isCropperOpen = true

    let active = Screens.underPointer

    for screen in NSScreen.screens {
      croppers[Screens.id(screen)] = CropperOverlay(screen: screen, isActive: screen == active)
    }

    for cropper in croppers.values {
      cropper.window.orderFrontRegardless()
    }

    NSApp.activate(ignoringOtherApps: true)
    if let active { croppers[Screens.id(active)]?.window.makeKeyAndOrderFront(nil) }

    // The croppers belong to the space they were opened on, and to the displays that were there
    cropperObservers = [
      NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { if !isCropperRecording { closeAllCroppers() } }
      },
      NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { if !isCropperRecording { closeAllCroppers() } }
      },
    ]
  }

  /// “Record this window”: brings the window to the front and makes its frame the selected area
  static func selectApp(_ app: [String: Any]) async {
    isSelectingApp = true
    _ = try? await Helper.runJson(["activate", "--window", String((app["windowId"] as? NSNumber)?.intValue ?? 0)])

    let bounds = app["bounds"] as? [String: Any] ?? [:]
    let x = number(bounds["x"]) ?? 0
    let y = number(bounds["y"]) ?? 0
    let width = number(bounds["width"]) ?? 0
    let height = number(bounds["height"]) ?? 0
    let frame = Screens.frame(x: x, y: y, width: width, height: height)

    // The display most of the window is on
    let screen = NSScreen.screens.max { a, b in
      let first = a.frame.intersection(frame)
      let second = b.frame.intersection(frame)
      return first.width * first.height < second.width * second.height
    }

    // The other application needs a moment to come to the front
    await sleep(milliseconds: 300)
    isSelectingApp = false

    guard let screen, let cropper = croppers[Screens.id(screen)] else { return }
    for other in croppers.values where other !== cropper { other.setActive(false) }

    let origin = Screens.topLeftRect(screen.frame)
    NSApp.activate(ignoringOtherApps: true)
    cropper.window.makeKeyAndOrderFront(nil)
    cropper.selectApp(
      app["ownerName"] as? String ?? "",
      frame: CropperModel.Rect(x: x - Double(origin["x"] as? CGFloat ?? 0), y: y - Double(origin["y"] as? CGFloat ?? 0), width: width, height: height))
  }

  /// A recording is starting: the croppers stay as the frame around what is recorded
  static func disableCroppers() {
    isCropperRecording = true

    for cropper in croppers.values {
      cropper.window.ignoresMouseEvents = true
      cropper.window.collectionBehavior.insert(.canJoinAllSpaces)
    }
  }

  static func setCroppersRecording() {
    for cropper in croppers.values {
      cropper.setRecording()
    }
  }

  /// The applications with a window on screen, for “record this window”
  static func appsMenu(selected: String?) async -> NSMenu {
    let result = (try? await Helper.runJson(["windows", "--icon-size", "32"])) ?? [:]
    let windows =
      Core.list("windows.sort", ["windows": result["windows"] ?? [], "pid": ProcessInfo.processInfo.processIdentifier]) as? [[String: Any]] ?? []

    let template = windows.enumerated().map { index, window -> [String: Any] in
      var item: [String: Any] = [
        "label": window["ownerName"] as? String ?? "", "type": "checkbox", "checked": window["ownerName"] as? String == selected,
        "clickId": String(index),
      ]
      if let icon = window["icon"] as? String { item["icon"] = "data:image/png;base64,\(icon)" }
      return item
    }

    return Menus.build(template) { clickId, _ in
      guard let index = Int(clickId), windows.indices.contains(index) else { return }
      Core.value("windows.used", ["window": windows[index], "now": Date().timeIntervalSince1970 * 1000])
      Task { await selectApp(windows[index]) }
    }
  }

  /// The croppers, for the checks
  static var cropperStates: [[String: Any]] { croppers.values.sorted { $0.displayId < $1.displayId }.map(\.debugState) }
  static var activeCropper: CropperOverlay? { croppers.values.first { $0.isActive } }

  // MARK: Editor

  private static var editors: [String: Page] = [:]
  private static var editorsAskingToDiscard: [String] = []

  /// While an editor asks whether its recording can be discarded, nothing new is recorded
  private static func focusEditorAskingToDiscard() -> Bool {
    guard let path = editorsAskingToDiscard.first else { return false }
    editors[path]?.window.makeKeyAndOrderFront(nil)
    return true
  }

  static func openEditor(_ video: Video) async throws {
    if let existing = editors[video.filePath] {
      existing.show()
      return
    }

    guard let previewPath = await video.previewPath() else {
      throw ShellError("The video could not be opened: \(video.filePath)")
    }

    // Opened in the meantime
    if let existing = editors[video.filePath] {
      existing.show()
      return
    }

    let window = framelessWindow(title: video.title, width: 900, height: 900 * 9 / 16 + 48, minimum: NSSize(width: 360, height: 392), hasButtons: false)
    let page = Page(
      kind: "editor", window: window,
      state: ["previewFilePath": previewPath, "filePath": video.filePath, "fps": video.fps ?? 30, "title": video.title])
    page.install(vibrant: true)
    page.video = video
    editors[video.filePath] = page
    page.onClosed.append { editors[video.filePath] = nil }

    if video.isNewRecording {
      window.isDocumentEdited = true
      // The recording only exists in the temporary folder until it is exported or saved
      page.confirmClose = { page in
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = "Are you sure that you want to discard this recording?"
        alert.informativeText = "You will no longer be able to edit and export the original recording."
        alert.addButton(withTitle: "Discard")
        alert.addButton(withTitle: "Cancel")
        editorsAskingToDiscard.append(video.filePath)
        alert.beginSheetModal(for: page.window) { response in
          editorsAskingToDiscard.removeAll { $0 == video.filePath }
          if response == .alertFirstButtonReturn {
            page.confirmClose = nil
            page.close()
          }
        }
      }
    }

    await page.showWhenReady()
  }

  static func editorVideo(of page: Page) -> Video? { page.kind == "editor" ? page.video : nil }

  /// “Save Original…”: the recording itself, without converting it
  static func saveOriginal(_ video: Video, _ page: Page) async {
    let target: URL

    // Tests cannot click through a save panel: they name the folder instead
    if let directory = ProcessInfo.processInfo.environment["REKAP_DEBUG_SAVE_DIRECTORY"] {
      target = URL(fileURLWithPath: "\(directory)/\(video.title) original.mp4")
    } else {
      let panel = NSSavePanel()
      panel.nameFieldStringValue = "\(video.title).mp4"
      guard await panel.beginSheetModal(for: page.window) == .OK, let url = panel.url else { return }
      target = url
    }

    do {
      try? FileManager.default.removeItem(at: target)
      // A clone on APFS: instant, and no second copy on disk
      try FileManager.default.copyItem(at: URL(fileURLWithPath: video.filePath), to: target)
    } catch {
      await showError(error, title: "Could not save the recording")
      return
    }

    if let info = try? await Helper.runJson(["probe", target.path]) {
      await History.add(
        filePath: target.path, format: "mp4", width: number(info["width"]) ?? 0, height: number(info["height"]) ?? 0,
        fps: (number(info["fps"]) ?? 0).rounded(), duration: number(info["duration"]) ?? 0, source: (video.filePath, 0))
    }
  }

  // MARK: Exports, history, preferences

  private static var exportsPage: Page?

  static func openExports() async {
    if let exportsPage {
      exportsPage.show()
      return
    }

    let window = framelessWindow(title: "Exports", width: 320, height: 360, hasButtons: true)
    window.collectionBehavior.insert(.fullScreenNone)
    let page = Page(kind: "exports", window: window)
    page.install(vibrant: true)
    exportsPage = page
    page.onClosed.append { exportsPage = nil }
    await page.showWhenReady()
  }

  private static var historyPage: Page?

  static func openHistory() async {
    closeCropper()

    if let historyPage {
      historyPage.show()
      return
    }

    let window = nativeWindow(title: "Video History", width: 680, height: 560, minimum: NSSize(width: 520, height: 360))
    let page = Page(kind: "history", window: window)
    page.install(vibrant: false)
    historyPage = page
    page.onClosed.append { historyPage = nil }
    await page.showWhenReady()
  }

  private static var preferencesPage: Page?

  @discardableResult
  static func openPreferences(_ options: [String: Any]? = nil) async -> Page? {
    closeCropper()

    if let page = preferencesPage {
      if let options {
        page.args = options
        page.send("preferences.options", options)
      }

      await page.showWhenReady()
      return preferencesPage
    }

    let window = nativeWindow(title: "Preferences", width: 600, height: 640, minimizable: false)
    let page = Page(kind: "preferences", window: window, args: options)
    page.install(vibrant: false)
    preferencesPage = page
    page.onClosed.append { if preferencesPage === page { preferencesPage = nil } }
    await page.showWhenReady()
    return page.isClosed ? nil : page
  }

  static func closePreferences() {
    preferencesPage?.close()
  }

  // MARK: The settings of a plugin (pages/config)

  private static var configPage: Page?

  /// A sheet of the window it was asked from: the Preferences, or the editor whose export needs the settings
  static func openConfig(_ pluginName: String, from parent: Page? = nil) async {
    var owner = parent.flatMap { $0.isVisible ? $0 : nil }
    if owner == nil { owner = await openPreferences(["category": "plugins"]) }
    guard let owner, !owner.isClosed else { return }

    configPage?.close()
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 460, height: 480), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: true)
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.backgroundColor = windowBackground
    let page = Page(kind: "config", window: window, args: ["pluginName": pluginName])
    page.install(vibrant: false)
    configPage = page
    page.onClosed.append {
      if configPage === page { configPage = nil }
      // What the plugin lists says whether it is set up
      Plugins.didChange()
    }

    await page.whenReady()
    guard !page.isClosed, !owner.isClosed else { return page.close() }
    owner.show()
    // A page is transparent until it is shown
    window.alphaValue = 1
    // Not awaited: the sheet stays up until its page closes it
    owner.window.beginSheet(window, completionHandler: nil)
  }

  static func closeConfig() {
    configPage?.close()
  }

  // MARK: reKap's own dialog (pages/dialog)

  private static var dialogActions: [Int: (Int) async -> Void] = [:]

  static func performDialogAction(_ page: Page, _ index: Int) async {
    await dialogActions[page.id]?(index)
  }

  /// Returns the index of the button that closed the dialog, or `nil` when it was closed otherwise
  @discardableResult
  static func showDialog(
    title: String? = nil, message: String? = nil, detail: String? = nil, buttons: [DialogButton], defaultId: Int? = nil, cancelId: Int? = nil
  ) async -> Int? {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1), styleMask: [.titled, .closable], backing: .buffered, defer: true)
    window.title = ""
    window.level = .floating
    let page = Page(kind: "dialog", window: window)
    page.install(vibrant: true)

    var currentButtons = buttons
    var wasActionTaken = false
    var isDone = false
    var finish: (Int?) -> Void = { _ in }
    let handle = DialogHandle()

    handle.close = { value in
      wasActionTaken = true
      guard !isDone else { return }
      isDone = true
      dialogActions[page.id] = nil
      page.close()
      finish(value)
    }

    var content: [String: Any] = [:]
    if let title { content["title"] = title }
    if let message { content["message"] = message }
    if let detail { content["detail"] = detail }
    if let defaultId { content["defaultId"] = defaultId }
    if let cancelId { content["cancelId"] = cancelId }

    handle.update = { newMessage, newDefaultId, newButtons in
      wasActionTaken = true
      currentButtons = newButtons
      if let newMessage { content["message"] = newMessage }
      if let newDefaultId { content["defaultId"] = newDefaultId }
      if cancelId == nil { content["cancelId"] = newButtons.firstIndex { $0.label == "Cancel" } }
      content["buttons"] = newButtons.map { button -> [String: Any] in
        var entry: [String: Any] = ["label": button.label]
        if let activeLabel = button.activeLabel { entry["activeLabel"] = activeLabel }
        return entry
      }

      // The page lays the content out and answers with the size it needs
      guard let size = try? await page.request("dialogWindow.data", content) as? [String: Any], !page.isClosed else { return }
      let current = window.contentLayoutRect.size
      window.setContentSize(
        NSSize(width: max(number(size["width"]) ?? 0, current.width, 420), height: max(number(size["height"]) ?? 0, current.height, 150 - 28)))
    }

    dialogActions[page.id] = { index in
      guard currentButtons.indices.contains(index) else {
        handle.close(nil)
        return
      }

      if let action = currentButtons[index].action {
        wasActionTaken = false
        await action(handle)
        // An action that neither closed the dialog nor changed it closes it
        if !wasActionTaken { handle.close(index) }
      } else {
        handle.close(index)
      }
    }

    page.onClosed.append { handle.close(nil) }

    Task { @MainActor in
      let sized = Task { @MainActor in await handle.update(nil, nil, buttons) }
      await page.whenReady()
      // The size normally arrives right away: don't keep the dialog hidden for a page that is slow to answer
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        var isResumed = false
        let resume = {
          if !isResumed {
            isResumed = true
            continuation.resume()
          }
        }
        Task { @MainActor in
          await sized.value
          resume()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { resume() }
      }

      if !page.isClosed {
        window.center()
        page.show()
      }
    }

    return await withCheckedContinuation { continuation in
      finish = { continuation.resume(returning: $0) }
    }
  }

  /// reKap's error dialog: what went wrong, with a way to copy it or report it
  static func showError(_ error: Error, title: String? = nil) async {
    var description: [String: Any] = ["message": error.localizedDescription]
    if let shellError = error as? ShellError { description["name"] = shellError.name }
    if error is HelperError { description["name"] = "HelperError" }
    await showError(description, title: title)
  }

  static func showError(_ error: [String: Any], title: String? = nil) async {
    var arguments = error
    if let title { arguments["title"] = title }
    logWarning("\(title ?? error["name"] as? String ?? "Error"): \(error["message"] as? String ?? "")")

    // Not worth a dialog (a connection that was closed)
    guard let dialog = Core.value("errors.dialog", arguments) as? [String: Any] else { return }

    let copyText = dialog["copyText"] as? String ?? ""
    let issueUrl = dialog["issueUrl"] as? String ?? ""

    await showDialog(
      title: dialog["title"] as? String, detail: dialog["detail"] as? String,
      buttons: [
        DialogButton("Close"),
        DialogButton("Copy Error") { _ in
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(copyText, forType: .string)
        },
        DialogButton("Open Issue") { _ in
          if let url = URL(string: issueUrl) { NSWorkspace.shared.open(url) }
        },
      ], defaultId: 2, cancelId: 0)
  }
}
