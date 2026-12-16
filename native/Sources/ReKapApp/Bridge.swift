// What a page can ask for: every method of `MainMethods` (renderer/common/bridge.ts).
import AppKit
import ServiceManagement
import UniformTypeIdentifiers

@MainActor
enum App {
  static let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "reKap"
  static let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
}

/// State that lives in the app and is shown by pages
@MainActor
enum RemoteStates {
  private static let actions: [String: [String]] = [
    "editor-options": ["updatePluginUsage", "updateFpsUsage"],
    "exports": ["cancel", "copy", "retry", "openInEditor", "showInFolder"],
    "exports-list": [],
    "video-history": ["open", "showInFolder", "copyPath", "remove", "clear"],
  ]

  private static func key(_ name: String, _ id: String) -> String { "\(name)\n\(id)" }

  static func subscribe(_ page: Page, _ name: String, _ id: String?) throws -> [String] {
    guard let names = actions[name] else { throw ShellError("Unknown remote state “\(name)”") }
    page.subscriptions[key(name, id ?? String(page.id)), default: 0] += 1
    return names
  }

  static func unsubscribe(_ page: Page, _ name: String, _ id: String?) {
    let key = key(name, id ?? String(page.id))
    guard let count = page.subscriptions[key] else { return }
    page.subscriptions[key] = count > 1 ? count - 1 : nil
  }

  /// With an `id`, to the pages that show that one; without, to every page that shows the state
  static func push(_ name: String, _ state: Any, id: String? = nil) {
    for page in Page.all {
      if let id {
        if page.subscriptions[key(name, id)] != nil {
          page.send("remoteState.updated", name, ["state": state, "id": id])
        }
      } else if page.subscriptions.keys.contains(where: { $0.hasPrefix(name + "\n") }) {
        page.send("remoteState.updated", name, ["state": state])
      }
    }
  }

  static func state(_ page: Page, _ name: String, _ id: String?) async throws -> Any? {
    switch name {
    case "editor-options": return Core.value("editorOptions.state")
    case "exports": return Core.value("exports.state", ["id": id ?? ""])
    case "exports-list": return Core.list("exports.list")
    case "video-history": return History.state()
    default: throw ShellError("Unknown remote state “\(name)”")
    }
  }

  static func call(_ page: Page, _ name: String, _ action: [String: Any]) async throws -> Any? {
    let actionKey = action["key"] as? String ?? ""
    let data = action["data"] as? [Any] ?? []
    let id = action["id"] as? String ?? String(page.id)

    guard actions[name]?.contains(actionKey) == true else {
      throw ShellError("Unknown action “\(actionKey)” for remote state “\(name)”")
    }

    switch name {
    case "editor-options":
      let options = data.first as? [String: Any] ?? [:]
      let state: Any =
        actionKey == "updatePluginUsage"
        ? Core.value(
          "editorOptions.updatePluginUsage",
          ["format": options["format"] ?? "", "plugin": options["plugin"] ?? "", "now": Date().timeIntervalSince1970 * 1000])
        : Core.value("editorOptions.updateFpsUsage", ["format": options["format"] ?? "", "fps": options["fps"] ?? -1])
      push(name, state)
    case "exports":
      await Exports.perform(actionKey, id)
    case "video-history":
      await History.perform(actionKey, videoId: data.first as? String ?? "")
    default:
      break
    }

    return nil
  }
}

@MainActor
enum Bridge {
  private static let privacyPanes = ["Privacy_Microphone", "Privacy_ScreenCapture", "Privacy_Accessibility", "Privacy_AudioCapture"]

  static func handle(_ page: Page, _ method: String, _ arguments: [Any]) async throws -> Any? {
    func argument<Value>(_ index: Int) -> Value? { arguments.indices.contains(index) ? arguments[index] as? Value : nil }
    let window = page.window

    switch method {
    case "settings.set":
      try Settings.set(argument(0) ?? "", arguments.count > 1 ? arguments[1] : NSNull())
    case "flags.set":
      defer { Settings.sync() }
      try Core.call("flags.set", ["key": argument(0) ?? "", "value": arguments.count > 1 ? arguments[1] : NSNull()])

    // The window of the page
    case "window.ready": page.markReady()
    case "window.close":
      // A sheet has no close button to press
      if window.sheetParent != nil { page.close() } else { window.performClose(nil) }
    case "window.minimize": window.miniaturize(nil)
    case "window.zoom": window.zoom(nil)
    case "window.toggleFullScreen": window.toggleFullScreen(nil)
    case "window.getBounds": return Screens.topLeftRect(window.frame)
    case "window.getCursorPosition":
      let cursor = NSEvent.mouseLocation
      let content = window.contentRect(forFrameRect: window.frame)
      return ["x": cursor.x - content.minX, "y": content.maxY - cursor.y]
    case "window.setBounds":
      let bounds: [String: Any] = argument(0) ?? [:]
      let current = Screens.topLeftRect(window.frame)
      func value(_ key: String) -> CGFloat { CGFloat(number(bounds[key]) ?? Double(current[key] as? CGFloat ?? 0)) }
      window.setFrame(
        Screens.frame(x: value("x"), y: value("y"), width: value("width"), height: value("height")), display: true,
        animate: argument(1) ?? false)
    case "window.setResizable":
      if argument(0) ?? false { window.styleMask.insert(.resizable) } else { window.styleMask.remove(.resizable) }
    case "window.setFullScreenable":
      let isFullScreenable: Bool = argument(0) ?? false
      window.collectionBehavior.remove(isFullScreenable ? .fullScreenNone : .fullScreenPrimary)
      window.collectionBehavior.insert(isFullScreenable ? .fullScreenPrimary : .fullScreenNone)
    case "window.setIgnoreMouseEvents": window.ignoresMouseEvents = argument(0) ?? false

    // Menus
    case "menu.popup":
      var clicked: String?
      let menu = Menus.build(argument(0) ?? []) { clickId, _ in clicked = clickId }
      popUp(menu, in: page, at: argument(1))
      return clicked
    case "menu.popupCog":
      popUp(await Menus.cog(), in: page, at: argument(0))
    case "menu.popupApps":
      popUp(await Windows.appsMenu(selected: argument(0)), in: page, at: argument(1))

    // Dialogs
    case "dialog.showMessageBox": return await showMessageBox(argument(0) ?? [:], for: window)
    case "dialog.showOpenDialog": return await showOpenDialog(argument(0) ?? [:], for: window)
    case "dialogWindow.performAction":
      await Windows.performDialogAction(page, (arguments.first as? NSNumber)?.intValue ?? -1)

    case "recording.start": await Recorder.start(argument(0) ?? [:])
    case "recording.stop": await Recorder.stop()
    case "recording.pause": await Recorder.pause()
    case "recording.resume": await Recorder.resume()

    case "devices.getAudioDevices": return await Devices.audioInputs()
    case "devices.getDefaultInputDevice": return await Devices.defaultInput()
    case "devices.getSelectedInputDeviceId": return await Devices.selectedInputId()

    case "permissions.hasMicrophoneAccess": return Permissions.hasMicrophoneAccess
    case "permissions.ensureMicrophone": return await Permissions.ensureMicrophone()
    case "permissions.hasScreenCaptureAccess": return await Permissions.hasScreenCaptureAccess()
    case "permissions.ensureScreenCapture": return await Permissions.ensureScreenCapture()
    case "permissions.openSystemPreferences":
      let pane: String = argument(0) ?? ""
      guard privacyPanes.contains(pane) else { throw ShellError("Unknown settings pane “\(pane)”") }
      Permissions.openSystemSettings(pane)

    // Plugins: see Plugins.swift
    case "plugins.getInstalled": return Core.list("plugins.refresh")
    case "plugins.getFromNpm": return try await Plugins.fromNpm()
    case "plugins.install": return try await Plugins.install(argument(0) ?? "")
    case "plugins.uninstall": return Plugins.uninstall(argument(0) ?? "")
    case "plugins.openConfig": await Windows.openConfig(argument(0) ?? "", from: page.kind == "config" ? nil : page)
    case "plugins.viewOnGithub": Plugins.openLink(argument(0) ?? "")
    case "pluginConfig.get":
      let target: [String: Any] = argument(0) ?? [:]
      return try Core.call("plugins.config.state", ["pluginName": target["pluginName"] ?? ""])
    case "pluginConfig.set":
      let target: [String: Any] = argument(0) ?? [:]
      let value: Any = arguments.count > 2 ? arguments[2] : NSNull()
      return try Core.call("plugins.config.set", ["pluginName": target["pluginName"] ?? "", "key": argument(1) ?? "", "value": value])
    case "pluginConfig.openInEditor":
      NSWorkspace.shared.open(URL(fileURLWithPath: Paths.userData + "/plugin-config.json"))
    // Plugins that edit the video are not part of the plugin API
    case "editor.openEditConfig": throw ShellError("The plugin “\(argument(0) ?? "")” is not installed")
    case "plugins.openFolder":
      let directory = Core.string("plugins.directory")
      try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
      NSWorkspace.shared.open(URL(fileURLWithPath: directory))

    case "shortcuts.update":
      defer {
        Settings.sync()
        Shortcuts.refresh()
      }
      try Core.call("shortcuts.update", ["name": argument(0) ?? "", "shortcut": argument(1) ?? ""])
    case "shortcuts.toggle":
      if argument(0) ?? false { Shortcuts.refresh() } else { Shortcuts.unregister() }

    case "app.getOpenAtLogin": return SMAppService.mainApp.status == .enabled
    case "app.setOpenAtLogin":
      if argument(0) ?? false { try SMAppService.mainApp.register() } else { try await SMAppService.mainApp.unregister() }

    case "shell.openExternal":
      guard let url = URL(string: argument(0) ?? ""), ["http", "https", "mailto"].contains(url.scheme?.lowercased()) else {
        throw ShellError("Only http, https and mailto links can be opened")
      }
      NSWorkspace.shared.open(url)
    case "shell.openRekapturesDir":
      let directory = Settings.string("rekapturesDir")
      var isDirectory: ObjCBool = false
      guard FileManager.default.fileExists(atPath: directory, isDirectory: &isDirectory), isDirectory.boolValue else {
        throw ShellError("The folder for the recordings does not exist: \(directory)")
      }
      NSWorkspace.shared.open(URL(fileURLWithPath: directory))
    case "clipboard.writeText":
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(argument(0) ?? "", forType: .string)

    case "preferences.open": await Windows.openPreferences(argument(0))

    case "exports.create": return try await Exports.create(argument(0) ?? [:], from: page)
    case "exports.startDrag": Exports.startDrag(argument(0) ?? "", from: page)
    case "exports.openWindow": await Windows.openExports()

    case "editor.saveSnapshot":
      guard let video = Windows.editorVideo(of: page), let time = number(arguments.first), time.isFinite else { return nil }
      let panel = NSSavePanel()
      panel.nameFieldStringValue = Core.string("names.timestamped", ["title": "Snapshot", "extension": ".jpg"])
      if await panel.beginSheetModal(for: window) == .OK, let target = panel.url {
        _ = try await Helper.runJson(["thumbnail", video.filePath, "--out", target.path, "--time", String(time)])
      }
    case "editor.getPoster":
      return await Windows.editorVideo(of: page)?.previewImage()?.data

    case "remoteState.subscribe": return try RemoteStates.subscribe(page, argument(0) ?? "", argument(1))
    case "remoteState.unsubscribe": RemoteStates.unsubscribe(page, argument(0) ?? "", argument(1))
    case "remoteState.getState": return try await RemoteStates.state(page, argument(0) ?? "", argument(1))
    case "remoteState.callAction": return try await RemoteStates.call(page, argument(0) ?? "", argument(1) ?? [:])

    case "errors.show":
      let options: [String: Any] = argument(1) ?? [:]
      await Windows.showError(argument(0) ?? [:] as [String: Any], title: options["title"] as? String)

    default:
      throw ShellError("Unknown method “\(method)”")
    }

    return nil
  }

  // MARK: Menus

  /// `position` is in the page's own coordinates; without one the menu opens under the pointer
  private static func popUp(_ menu: NSMenu, in page: Page, at position: [String: Any]?) {
    let view = page.webView
    var point = view.convert(page.window.mouseLocationOutsideOfEventStream, from: nil)

    if let x = number(position?["x"]), let y = number(position?["y"]) {
      point = NSPoint(x: x.rounded(), y: view.isFlipped ? y.rounded() : view.bounds.height - y.rounded())
    }

    menu.popUp(positioning: nil, at: point, in: view)
  }

  // MARK: Dialogs

  private static func showMessageBox(_ options: [String: Any], for window: NSWindow) async -> [String: Any] {
    let alert = NSAlert()
    alert.messageText = options["message"] as? String ?? ""
    alert.informativeText = options["detail"] as? String ?? ""

    switch options["type"] as? String {
    case "warning": alert.alertStyle = .warning
    case "error": alert.alertStyle = .critical
    default: alert.alertStyle = .informational
    }

    let labels = options["buttons"] as? [String] ?? []
    let defaultId = (options["defaultId"] as? NSNumber)?.intValue ?? 0
    let cancelId = (options["cancelId"] as? NSNumber)?.intValue

    for (index, label) in (labels.isEmpty ? ["OK"] : labels).enumerated() {
      let button = alert.addButton(withTitle: label)
      button.keyEquivalent = index == defaultId ? "\r" : index == cancelId ? "\u{1b}" : ""
    }

    if let checkboxLabel = options["checkboxLabel"] as? String {
      alert.showsSuppressionButton = true
      alert.suppressionButton?.title = checkboxLabel
      alert.suppressionButton?.state = options["checkboxChecked"] as? Bool == true ? .on : .off
    }

    let response = window.isVisible ? await alert.beginSheetModal(for: window) : alert.runModal()
    return [
      "response": response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue,
      "checkboxChecked": alert.suppressionButton?.state == .on,
    ]
  }

  private static func showOpenDialog(_ options: [String: Any], for window: NSWindow) async -> [String: Any] {
    let properties = options["properties"] as? [String] ?? ["openFile"]
    let panel = NSOpenPanel()
    panel.canChooseFiles = properties.contains("openFile")
    panel.canChooseDirectories = properties.contains("openDirectory")
    panel.allowsMultipleSelection = properties.contains("multiSelections")
    panel.canCreateDirectories = properties.contains("createDirectory")
    panel.showsHiddenFiles = properties.contains("showHiddenFiles")
    if let title = options["title"] as? String { panel.message = title }
    if let label = options["buttonLabel"] as? String { panel.prompt = label }
    if let path = options["defaultPath"] as? String { panel.directoryURL = URL(fileURLWithPath: path) }

    let extensions = (options["filters"] as? [[String: Any]] ?? []).flatMap { $0["extensions"] as? [String] ?? [] }
    if !extensions.isEmpty, !extensions.contains("*") {
      panel.allowedContentTypes = extensions.compactMap { UTType(filenameExtension: $0) }
    }

    let response = await panel.beginSheetModal(for: window)
    return ["canceled": response != .OK, "filePaths": response == .OK ? panel.urls.map(\.path) : []]
  }
}
