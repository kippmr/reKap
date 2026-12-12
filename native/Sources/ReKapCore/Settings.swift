// The settings (`config.json`) and flags (`flags.json`), with the checks a value has to pass
// before reKap acts on it.
import Foundation

extension Core {
  static let defaultInputDeviceId = "SYSTEM_DEFAULT"

  /// Shortcut name -> human readable description
  static let shortcuts = JSONObject([("triggerCropper", "Toggle reKap")])

  private static let booleanSettings = [
    "showCursor", "highlightClicks", "record60fps", "recordHevc", "loopExports", "recordAudio", "recordSystemAudio", "lossyCompression",
    "enableShortcuts", "allowAgents",
  ]

  private static let objectSettings = ["shortcuts", "cropper", "actionBar"]

  private var defaultSettings: JSONObject {
    JSONObject([
      ("rekapturesDir", .string("\(environment.home)/Movies/reKaptures")),
      ("showCursor", true),
      ("highlightClicks", false),
      ("record60fps", false),
      ("recordHevc", false),
      ("loopExports", true),
      ("recordAudio", false),
      ("recordSystemAudio", false),
      ("audioInputDeviceId", .string(Core.defaultInputDeviceId)),
      ("lossyCompression", false),
      ("enableShortcuts", true),
      // Whether agents may record through the `rekap` command and its MCP server (Agent.swift)
      ("allowAgents", true),
      ("shortcuts", ["triggerCropper": "Command+Shift+5"]),
      ("cropper", [:]),
      ("actionBar", [:]),
    ])
  }

  private static let defaultFlags = JSONObject([("backgroundEditorConversion", false), ("editorDragTooltip", false)])

  /// Reads both files. The transient state of the cropper is reset on every launch.
  func loadSettings() {
    settings = defaultSettings.merging(readStore("config"))
    settings["cropper"] = [:]
    settings["actionBar"] = [:]
    writeStore("config", settings)
    flags = Core.defaultFlags.merging(readStore("flags"))
  }

  func getBooleanSetting(_ key: String) -> Bool { settings[key] == .bool(true) }

  private static func isDirectory(_ value: JSON?) -> Bool {
    guard let directory = value?.string, directory.hasPrefix("/") else { return false }
    return Files.status(directory)?.isDirectory ?? false
  }

  private static func isValidShortcut(_ value: JSON?) -> Bool {
    guard let shortcut = value?.string else { return false }
    return shortcut.isEmpty || Accelerator.isValid(shortcut)
  }

  /// The type each setting has, then what has to hold before reKap acts on a value
  private func validateSetting(_ key: String, _ value: JSON?) throws {
    guard defaultSettings.has(key) else { throw CoreError("Unknown setting “\(key)”") }

    if Core.booleanSettings.contains(key), value?.bool == nil {
      throw CoreError("Config schema violation: `\(key)` must be boolean")
    }

    if Core.objectSettings.contains(key), value?.object == nil {
      throw CoreError("Config schema violation: `\(key)` must be object")
    }

    if key == "audioInputDeviceId", value?.string == nil, value != .null {
      throw CoreError("Config schema violation: `audioInputDeviceId` must be string,null")
    }

    if key == "rekapturesDir", !Core.isDirectory(value) {
      throw CoreError("The folder for the recordings has to be an existing folder")
    }

    if key == "shortcuts" {
      for (name, shortcut) in asObject(value).pairs where !Core.shortcuts.has(name) || !Core.isValidShortcut(shortcut) {
        throw CoreError("Invalid shortcut “\(jsDescription(shortcut))” for “\(name)”")
      }
    }
  }

  /// Returns whether the value changed (and with that, whether the windows have to be told)
  @discardableResult
  func setSetting(_ key: String, _ value: JSON?) throws -> Bool {
    try validateSetting(key, value)
    if settings[key]?.stringified() == value?.stringified() { return false }

    settings[key] = value
    writeStore("config", settings)
    return true
  }

  func setFlag(_ key: String, _ value: JSON?) throws -> Bool {
    guard Core.defaultFlags.has(key) else { throw CoreError("Unknown flag “\(key)”") }
    guard let value, value.bool != nil else { throw CoreError("Config schema violation: `\(key)` must be boolean") }
    if flags[key] == value { return false }

    flags[key] = value
    writeStore("flags", flags)
    return true
  }

  func getShortcut(_ name: String) -> String { asString(asObject(settings["shortcuts"])[name]) }

  /// Returns the shortcut to release and the one to register (either can be empty)
  func updateShortcut(_ name: String, _ shortcut: JSON?) throws -> JSON {
    guard Core.shortcuts.has(name) else { throw CoreError("Unknown shortcut “\(name)”") }

    if let shortcut, shortcut != .null, !Core.isValidShortcut(shortcut) {
      throw CoreError("Invalid shortcut “\(shortcut.stringified())”")
    }

    let previous = getShortcut(name)
    let next = asString(shortcut)

    if previous != next {
      var all = asObject(settings["shortcuts"])
      all[name] = .string(next)
      try setSetting("shortcuts", .object(all))
    }

    return ["previous": .string(previous), "next": .string(next)]
  }
}

/// Whether a shortcut is one the system can register: `Command+Shift+5`. The Preferences page
/// builds them with the same rules (renderer: accelerator-validator.ts).
enum Accelerator {
  private static let modifiers: Set<String> = [
    "Command", "Cmd", "Control", "Ctrl", "CommandOrControl", "CmdOrCtrl", "Alt", "Option", "AltGr", "Shift", "Super", "Meta",
  ]

  static let codes = [
    "Plus", "Space", "Tab", "Capslock", "Numlock", "Scrolllock", "Backspace", "Delete", "Insert", "Return", "Enter", "Up", "Down", "Left",
    "Right", "Home", "End", "PageUp", "PageDown", "Escape", "Esc", "VolumeUp", "VolumeDown", "VolumeMute", "MediaNextTrack",
    "MediaPreviousTrack", "MediaStop", "MediaPlayPause", "PrintScreen", "num0", "num1", "num2", "num3", "num4", "num5", "num6", "num7",
    "num8", "num9", "numdec", "numadd", "numsub", "nummult", "numdiv",
  ]

  private static let keyCode = Pattern(
    ##"^([\d!"#$%&'()@A-Z~`*+,\-.^/:;=_<>?\[\\\]{|}]|F([1-9]|1\d|2[0-4])|"## + codes.joined(separator: "|") + ")$")

  static func isValid(_ accelerator: String) -> Bool {
    if accelerator.isEmpty { return true }
    let parts = accelerator.components(separatedBy: "+")
    guard parts.count >= 2, let key = parts.last, key.unicodeScalars.allSatisfy(\.isASCII), keyCode.matches(key) else { return false }

    let metaKeys = parts.dropLast()
    return metaKeys.allSatisfy(modifiers.contains) && metaKeys.contains { $0 != "Shift" }
  }
}
