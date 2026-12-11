// Menus, the menu bar item and the global shortcut. What a menu contains is decided by the core
// (ReKapCore/Menus.swift); here its templates become `NSMenu`s and the picked item's action is carried out.
import AppKit
import Carbon.HIToolbox

/// `Command+Shift+5`: how shortcuts are written in the settings and the menu templates
struct Accelerator {
  var key = ""
  var modifiers: NSEvent.ModifierFlags = []

  init?(_ text: String) {
    if text.isEmpty { return nil }

    for part in text.split(separator: "+", omittingEmptySubsequences: false).map(String.init) {
      switch part.lowercased() {
      case "command", "cmd", "commandorcontrol", "cmdorctrl", "super", "meta": modifiers.insert(.command)
      case "shift": modifiers.insert(.shift)
      case "alt", "option": modifiers.insert(.option)
      case "control", "ctrl": modifiers.insert(.control)
      // `Command++`
      case "": key = "+"
      case "plus": key = "+"
      default: key = part
      }
    }

    if key.isEmpty { return nil }
  }

  /// For `NSMenuItem.keyEquivalent`
  var keyEquivalent: String {
    switch key.lowercased() {
    case "space": return " "
    case "tab": return "\t"
    case "return", "enter": return "\r"
    case "backspace": return "\u{8}"
    case "delete": return "\u{7f}"
    case "escape", "esc": return "\u{1b}"
    case "up": return String(UnicodeScalar(NSUpArrowFunctionKey)!)
    case "down": return String(UnicodeScalar(NSDownArrowFunctionKey)!)
    case "left": return String(UnicodeScalar(NSLeftArrowFunctionKey)!)
    case "right": return String(UnicodeScalar(NSRightArrowFunctionKey)!)
    default: return key.lowercased()
    }
  }

  private static let keyCodes: [String: Int] = [
    "a": kVK_ANSI_A, "b": kVK_ANSI_B, "c": kVK_ANSI_C, "d": kVK_ANSI_D, "e": kVK_ANSI_E, "f": kVK_ANSI_F, "g": kVK_ANSI_G,
    "h": kVK_ANSI_H, "i": kVK_ANSI_I, "j": kVK_ANSI_J, "k": kVK_ANSI_K, "l": kVK_ANSI_L, "m": kVK_ANSI_M, "n": kVK_ANSI_N,
    "o": kVK_ANSI_O, "p": kVK_ANSI_P, "q": kVK_ANSI_Q, "r": kVK_ANSI_R, "s": kVK_ANSI_S, "t": kVK_ANSI_T, "u": kVK_ANSI_U,
    "v": kVK_ANSI_V, "w": kVK_ANSI_W, "x": kVK_ANSI_X, "y": kVK_ANSI_Y, "z": kVK_ANSI_Z,
    "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3, "4": kVK_ANSI_4, "5": kVK_ANSI_5, "6": kVK_ANSI_6,
    "7": kVK_ANSI_7, "8": kVK_ANSI_8, "9": kVK_ANSI_9,
    ")": kVK_ANSI_0, "!": kVK_ANSI_1, "@": kVK_ANSI_2, "#": kVK_ANSI_3, "$": kVK_ANSI_4, "%": kVK_ANSI_5, "^": kVK_ANSI_6,
    "&": kVK_ANSI_7, "*": kVK_ANSI_8, "(": kVK_ANSI_9,
    "-": kVK_ANSI_Minus, "_": kVK_ANSI_Minus, "=": kVK_ANSI_Equal, "+": kVK_ANSI_Equal, "[": kVK_ANSI_LeftBracket,
    "{": kVK_ANSI_LeftBracket, "]": kVK_ANSI_RightBracket, "}": kVK_ANSI_RightBracket, "\\": kVK_ANSI_Backslash,
    "|": kVK_ANSI_Backslash, ";": kVK_ANSI_Semicolon, ":": kVK_ANSI_Semicolon, "'": kVK_ANSI_Quote, "\"": kVK_ANSI_Quote,
    ",": kVK_ANSI_Comma, "<": kVK_ANSI_Comma, ".": kVK_ANSI_Period, ">": kVK_ANSI_Period, "/": kVK_ANSI_Slash,
    "?": kVK_ANSI_Slash, "`": kVK_ANSI_Grave, "~": kVK_ANSI_Grave,
    "space": kVK_Space, "tab": kVK_Tab, "return": kVK_Return, "enter": kVK_Return, "backspace": kVK_Delete,
    "delete": kVK_ForwardDelete, "escape": kVK_Escape, "esc": kVK_Escape, "up": kVK_UpArrow, "down": kVK_DownArrow,
    "left": kVK_LeftArrow, "right": kVK_RightArrow, "home": kVK_Home, "end": kVK_End, "pageup": kVK_PageUp,
    "pagedown": kVK_PageDown,
    "f1": kVK_F1, "f2": kVK_F2, "f3": kVK_F3, "f4": kVK_F4, "f5": kVK_F5, "f6": kVK_F6, "f7": kVK_F7, "f8": kVK_F8,
    "f9": kVK_F9, "f10": kVK_F10, "f11": kVK_F11, "f12": kVK_F12, "f13": kVK_F13, "f14": kVK_F14, "f15": kVK_F15,
    "f16": kVK_F16, "f17": kVK_F17, "f18": kVK_F18, "f19": kVK_F19, "f20": kVK_F20,
  ]

  /// For a system-wide hot key
  var keyCode: UInt32? { Accelerator.keyCodes[key.lowercased()].map(UInt32.init) }

  var carbonModifiers: UInt32 {
    var result = 0
    if modifiers.contains(.command) { result |= cmdKey }
    if modifiers.contains(.shift) { result |= shiftKey }
    if modifiers.contains(.option) { result |= optionKey }
    if modifiers.contains(.control) { result |= controlKey }
    return UInt32(result)
  }
}

/// A menu item's target is not retained by the item: it rides along as the represented object
private final class MenuAction: NSObject {
  let run: () -> Void
  init(_ run: @escaping () -> Void) { self.run = run }
  @objc func invoke(_ sender: Any?) { run() }
}

private let roleSelectors: [String: Selector] = [
  "quit": #selector(AppDelegate.quit(_:)), "hide": #selector(NSApplication.hide(_:)),
  "hideOthers": #selector(NSApplication.hideOtherApplications(_:)), "unhide": #selector(NSApplication.unhideAllApplications(_:)),
  "close": #selector(NSWindow.performClose(_:)), "undo": Selector(("undo:")), "redo": Selector(("redo:")),
  "cut": #selector(NSText.cut(_:)), "copy": #selector(NSText.copy(_:)), "paste": #selector(NSText.paste(_:)),
  "delete": #selector(NSText.delete(_:)), "selectAll": #selector(NSText.selectAll(_:)),
  "minimize": #selector(NSWindow.performMiniaturize(_:)), "zoom": #selector(NSWindow.performZoom(_:)),
  "front": #selector(NSApplication.arrangeInFront(_:)),
]

@MainActor
enum Menus {
  /// `pick` gets the `action` and `value` of a core template's item, or the `clickId` of a page's
  static func build(_ template: [[String: Any]], pick: @escaping (_ action: String, _ value: String?) -> Void) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false

    for entry in template where entry["visible"] as? Bool != false {
      if entry["type"] as? String == "separator" {
        menu.addItem(.separator())
        continue
      }

      let item = NSMenuItem(title: entry["label"] as? String ?? "", action: nil, keyEquivalent: "")
      item.isEnabled = entry["enabled"] as? Bool ?? true
      item.state = entry["checked"] as? Bool == true ? .on : .off

      if let accelerator = (entry["accelerator"] as? String).flatMap(Accelerator.init) {
        item.keyEquivalent = accelerator.keyEquivalent
        item.keyEquivalentModifierMask = accelerator.modifiers
      }

      // A page's menu can carry pictures (the icon of an application), drawn at 16 points
      if let icon = entry["icon"] as? String, icon.hasPrefix("data:image/"), let comma = icon.firstIndex(of: ","),
        let data = Data(base64Encoded: String(icon[icon.index(after: comma)...])), let image = NSImage(data: data)
      {
        image.size = NSSize(width: 16, height: 16)
        item.image = image
      }

      let role = entry["role"] as? String

      if let submenu = entry["submenu"] as? [[String: Any]] {
        item.submenu = build(submenu, pick: pick)
        item.submenu?.title = item.title
        if role == "windowMenu" { NSApp.windowsMenu = item.submenu }
        if role == "help" { NSApp.helpMenu = item.submenu }
      } else if role == "services" {
        item.submenu = NSMenu(title: item.title)
        NSApp.servicesMenu = item.submenu
      } else if let role, let selector = roleSelectors[role] {
        // Sent up the responder chain, like the system's own items
        item.action = selector
      } else if let action = entry["action"] as? String ?? entry["clickId"] as? String {
        let value = entry["value"] as? String
        let target = MenuAction { pick(action, value) }
        item.representedObject = target
        item.target = target
        item.action = #selector(MenuAction.invoke(_:))
      }

      menu.addItem(item)
    }

    return menu
  }

  // MARK: The menus of the core

  /// The menu of the menu bar item, and of the cog in the cropper
  static func cog() async -> NSMenu {
    let hasAccess = Permissions.hasMicrophoneAccess
    var devices: [[String: Any]] = []
    var defaultDevice: Any = NSNull()

    if hasAccess {
      devices = await Devices.audioInputs()
      defaultDevice = await Devices.defaultInput() ?? NSNull()
    }

    let template = Core.list("menus.cog", ["hasMicrophoneAccess": hasAccess, "devices": devices, "defaultDevice": defaultDevice])
    // The core resets a selected device that is gone
    Settings.sync()
    return build(template as? [[String: Any]] ?? [], pick: perform)
  }

  static func record(isPaused: Bool) -> NSMenu {
    let template = Core.list("menus.record", ["duration": Recorder.duration, "isPaused": isPaused])
    return build(template as? [[String: Any]] ?? [], pick: perform)
  }

  private static var shownFor: (page: Int?, hasSaveOriginal: Bool)?

  /// The menu bar. An editor of a new recording also gets “Save Original…”.
  static func updateApplicationMenu(for page: Page?) {
    let hasSaveOriginal = page?.video?.isNewRecording == true
    saveOriginalPage = hasSaveOriginal ? page : nil

    // “Export History” is only enabled once something was exported
    let template = Core.list("menus.application", ["hasSaveOriginal": hasSaveOriginal])
    NSApp.mainMenu = build(template as? [[String: Any]] ?? [], pick: perform)
  }

  private static weak var saveOriginalPage: Page?

  static func perform(_ action: String, _ value: String?) {
    Task { @MainActor in
      switch action {
      case "about":
        NSApp.activate(ignoringOtherApps: true)
        NSApp.orderFrontStandardAboutPanel(options: [
          .init(rawValue: "Copyright"): "Copyright © 2026 Matthew Kipp. Based on Kap, copyright © Wulkano."
        ])
      case "preferences":
        await Windows.openPreferences()
      case "openVideo":
        Windows.closeCropper()
        NSApp.activate(ignoringOtherApps: true)
        let panel = NSOpenPanel()
        panel.allowedContentTypes = (Core.list("videos.extensions") as? [String] ?? []).compactMap { .init(filenameExtension: $0) }
        panel.allowsMultipleSelection = false
        if await panel.begin() == .OK {
          await Videos.open(panel.urls.map(\.path))
        }
      case "videoHistory":
        await Windows.openHistory()
      case "exportHistory":
        await Windows.openExports()
      case "sendFeedback":
        if let url = URL(string: Core.string("feedback.url")) { NSWorkspace.shared.open(url) }
      case "microphone.none":
        try? Settings.set("recordAudio", false)
      case "microphone.select":
        try? Settings.set("recordAudio", true)
        try? Settings.set("audioInputDeviceId", value ?? "")
      case "recording.pause":
        await Recorder.pause()
      case "recording.resume":
        await Recorder.resume()
      case "recording.stop":
        await Recorder.stop()
      case "saveOriginal":
        if let page = saveOriginalPage, let video = page.video { await Windows.saveOriginal(video, page) }
      default:
        debugLog("unknown menu action: \(action)")
      }
    }
  }
}

// MARK: - The menu bar item

@MainActor
enum Tray {
  enum Mode { case idle, disabled, recording, paused }

  private static var item: NSStatusItem!
  private static var mode = Mode.idle
  private static var animation: Timer?
  private static let handler = MenuAction { Tray.clicked() }

  /// The image that was shown last, for the checks
  private(set) static var imageName = ""

  private static func image(_ name: String) -> NSImage? {
    imageName = name
    let image = NSImage(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("static/\(name).png"))
    // The @2x file next to it is picked up by name
    if let retina = NSImageRep(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("static/\(name)@2x.png")) {
      retina.size = image?.size ?? retina.size
      image?.addRepresentation(retina)
    }
    image?.isTemplate = true
    return image
  }

  static func start() {
    item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item.button?.image = image("menubarDefaultTemplate")
    item.button?.target = handler
    item.button?.action = #selector(MenuAction.invoke(_:))
    item.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])

    // A video dropped on the icon opens in the editor
    if let button = item.button {
      let drop = FileDropView(frame: button.bounds)
      drop.autoresizingMask = [.width, .height]
      button.addSubview(drop)
    }
  }

  /// The button of the menu bar item, for the tests that click it
  static var button: NSStatusBarButton? { item?.button }

  private static func clicked() {
    let event = NSApp.currentEvent
    let isRightClick = event?.type == .rightMouseUp || event?.modifierFlags.contains(.control) == true

    Task { @MainActor in
      switch (mode, isRightClick) {
      case (.idle, false): await Windows.openCropper()
      case (.idle, true): popUp(await Menus.cog())
      case (.recording, false):
        // ⌥-click pauses
        if event?.modifierFlags.contains(.option) == true { await Recorder.pause() } else { await Recorder.stop() }
      case (.recording, true): popUp(Menus.record(isPaused: false))
      case (.paused, false): await Recorder.resume()
      case (.paused, true): popUp(Menus.record(isPaused: true))
      case (.disabled, _): break
      }
    }
  }

  private static func popUp(_ menu: NSMenu) {
    Debug.willPopUp(menu)
    item.menu = menu
    item.button?.performClick(nil)
    item.menu = nil
  }

  private static let frameCount = 64

  /// The frames between the icon and the stop button, one every fiftieth of a second, then `last`
  private static func animate(_ frames: [Int], then last: String? = nil) {
    var remaining = frames[...]
    animation = Timer.scheduledTimer(withTimeInterval: 0.02, repeats: true) { timer in
      MainActor.assumeIsolated {
        if let frame = remaining.popFirst() {
          item.button?.image = image("menubar-loading/loading_\(String(format: "%05d", frame))Template")
          return
        }

        timer.invalidate()
        animation = nil
        if let last { item.button?.image = image(last) }
      }
    }
  }

  static func set(_ newMode: Mode) {
    animation?.invalidate()
    animation = nil
    let previous = mode
    mode = newMode

    switch newMode {
    case .idle:
      // The stop button turns back into the icon, the way it came
      if previous == .recording {
        animate(Array((0..<frameCount).reversed()), then: "menubarDefaultTemplate")
      } else {
        item.button?.image = image("menubarDefaultTemplate")
      }
    case .paused: item.button?.image = image("pauseTemplate")
    case .disabled: break
    // The icon turns into the stop button, frame by frame
    case .recording: animate(Array(0..<frameCount))
    }
  }
}

/// Lets the clicks through to the button under it, and takes the videos dropped on it
final class FileDropView: NSView {
  static func videos(on pasteboard: NSPasteboard) -> [String] {
    let extensions = Core.list("videos.extensions") as? [String] ?? []
    let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    return urls.map(\.path).filter { extensions.contains(URL(fileURLWithPath: $0).pathExtension.lowercased()) }
  }

  override init(frame: NSRect) {
    super.init(frame: frame)
    registerForDraggedTypes([.fileURL])
  }

  required init?(coder: NSCoder) { nil }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
    FileDropView.videos(on: sender.draggingPasteboard).isEmpty ? [] : .copy
  }

  override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
    let videos = FileDropView.videos(on: sender.draggingPasteboard)
    guard !videos.isEmpty else { return false }
    Task { await Videos.open(videos) }
    return true
  }
}

// MARK: - The global shortcut

@MainActor
enum Shortcuts {
  private static var hotKey: EventHotKeyRef?
  private static var isHandlerInstalled = false
  /// What the shortcut does: open the cropper, or stop the recording while there is one
  static var action: () -> Void = Shortcuts.openCropper

  static func openCropper() {
    if !Windows.isCropperOpen { Task { await Windows.openCropper() } }
  }

  static func unregister() {
    if let hotKey { UnregisterEventHotKey(hotKey) }
    hotKey = nil
  }

  /// Whether the system took the shortcut of the settings
  static var isRegistered: Bool { hotKey != nil }

  /// Registers what the settings say
  static func refresh() {
    unregister()

    guard Settings.bool("enableShortcuts"), let accelerator = Accelerator(Settings.shortcuts["triggerCropper"] ?? ""),
      let keyCode = accelerator.keyCode
    else { return }

    if !isHandlerInstalled {
      isHandlerInstalled = true
      var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
      InstallEventHandler(
        GetApplicationEventTarget(),
        { _, _, _ in
          DispatchQueue.main.async { MainActor.assumeIsolated { Shortcuts.action() } }
          return noErr
        }, 1, &eventType, nil, nil)
    }

    // 'rKap'
    let status = RegisterEventHotKey(
      keyCode, accelerator.carbonModifiers, EventHotKeyID(signature: 0x724B_6170, id: 1), GetApplicationEventTarget(), 0, &hotKey)
    if status != noErr { logWarning("Could not register the shortcut \(Settings.shortcuts["triggerCropper"] ?? "")") }
  }
}
