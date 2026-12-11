// reKap's logic (the ReKapCore module): settings, the video history, conversion plans, the state
// of the exports, menus as data. The app asks it what to do by method name, with JSON-like values
// in both directions, and does the part that needs the system itself.
import Foundation
import ReKapCore

@MainActor
enum Core {
  /// Not thread-safe: main thread only
  private static let logic = ReKapCore.Core()

  static func start(_ environment: [String: Any]) {
    _ = try? call("configure", environment)
  }

  @discardableResult
  static func call(_ method: String, _ arguments: [String: Any] = [:]) throws -> Any {
    try logic.call(method, JSON(any: arguments)).any
  }

  /// For the calls that cannot fail other than by a mistake in the shell
  static func value(_ method: String, _ arguments: [String: Any] = [:]) -> Any {
    do {
      return try call(method, arguments)
    } catch {
      debugLog("core \(method): \(error.localizedDescription)")
      return NSNull()
    }
  }

  static func object(_ method: String, _ arguments: [String: Any] = [:]) -> [String: Any] {
    value(method, arguments) as? [String: Any] ?? [:]
  }

  static func list(_ method: String, _ arguments: [String: Any] = [:]) -> [Any] {
    value(method, arguments) as? [Any] ?? []
  }

  static func string(_ method: String, _ arguments: [String: Any] = [:]) -> String {
    value(method, arguments) as? String ?? ""
  }

  static func bool(_ method: String, _ arguments: [String: Any] = [:]) -> Bool {
    value(method, arguments) as? Bool ?? false
  }
}

/// The settings and flags, as the core last reported them. Every change goes through the core,
/// which validates and stores it; the pages are told about what changed.
@MainActor
enum Settings {
  private(set) static var values: [String: Any] = [:]
  private(set) static var flags: [String: Any] = [:]
  private(set) static var shortcutDefinitions: [String: Any] = [:]

  static func load() {
    let all = Core.object("settings.all")
    values = all["settings"] as? [String: Any] ?? [:]
    flags = all["flags"] as? [String: Any] ?? [:]
    shortcutDefinitions = all["shortcuts"] as? [String: Any] ?? [:]
  }

  /// After anything that may have changed a setting in the core
  static func sync() {
    let before = values
    let flagsBefore = flags
    load()

    for (key, value) in values where json(value) != json(before[key] ?? NSNull()) {
      Page.broadcast("settings.changed", key, value)
      NotificationCenter.default.post(name: .settingChanged, object: key)
    }

    for (key, value) in flags where json(value) != json(flagsBefore[key] ?? NSNull()) {
      Page.broadcast("flags.changed", key, value)
    }
  }

  static func set(_ key: String, _ value: Any) throws {
    defer { sync() }
    try Core.call("settings.set", ["key": key, "value": value])
  }

  static func bool(_ key: String) -> Bool { values[key] as? Bool ?? false }
  static func string(_ key: String) -> String { values[key] as? String ?? "" }
  static var shortcuts: [String: String] { values["shortcuts"] as? [String: String] ?? [:] }
}

extension Notification.Name {
  static let settingChanged = Notification.Name("rekap.settingChanged")
}
