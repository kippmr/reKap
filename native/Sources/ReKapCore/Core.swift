// reKap's logic that needs no window: settings, the video history, conversion plans, the state of
// the exports, menus as data. The app asks it what to do through `call`, by method name, with JSON
// values going in and coming back, so each answer can be checked without the app.
//
//   try core.call("settings.set", ["key": "showCursor", "value": false])  →  true
//   try core.call("settings.set", ["key": "nope", "value": 1])            →  throws “Unknown setting “nope””
import Foundation

/// What the app knows about the machine and itself, handed in once at launch (`configure`)
struct Environment {
  var userData = ""
  var home = ""
  var cpuCount = 1.0
  var totalMemory = 0.0
  var appName = "reKap"
  var appVersion = ""
  var systemVersion = ""
}

/// Not thread-safe: one instance, used from one thread (the app's main thread)
public final class Core {
  var environment = Environment()

  // Settings.swift
  var settings = JSONObject()
  var flags = JSONObject()

  // History.swift: the entries of the last `history.candidates` and whether their file is where it was saved
  var videos: [JSONObject] = []
  var present: [Bool] = []

  // Plugins.swift: the plugins of the last `plugins.refresh`
  var plugins: [Plugin] = []

  // Exports.swift
  var openWithApps: [String: [JSON]] = [:]
  var records: [String: ExportRecord] = [:]
  var recordOrder: [String] = []
  var nextSequence = 0

  /// For the names and dates that depend on when they are made
  var now: () -> Date = { Date() }

  public init() {}

  // MARK: - The files of the profile directory (`~/Library/Application Support/reKap`)

  private func storePath(_ name: String) -> String { Path.join(environment.userData, "\(name).json") }

  /// The contents of `<name>.json`, or an empty object when there is none (or it is not an object: the files can be edited by hand)
  func readStore(_ name: String) -> JSONObject {
    guard let text = try? String(contentsOfFile: storePath(name), encoding: .utf8), let parsed = try? JSON(parsing: text) else { return JSONObject() }
    return parsed.object ?? JSONObject()
  }

  /// Written through a temporary file, so a crash leaves the previous one
  func writeStore(_ name: String, _ value: JSONObject) {
    let filePath = storePath(name)
    try? FileManager.default.createDirectory(atPath: Path.dirname(filePath), withIntermediateDirectories: true)
    let temporary = filePath + ".tmp"

    do {
      try JSON.object(value).stringified(indent: "\t").write(toFile: temporary, atomically: false, encoding: .utf8)
      guard rename(temporary, filePath) == 0 else { throw CocoaError(.fileWriteUnknown) }
    } catch {
      Files.remove(temporary)
    }
  }

  // MARK: - The one entry point

  public func call(_ method: String, _ args: JSON = .object(JSONObject())) throws -> JSON {
    let args = JSON.object(args.object ?? JSONObject())

    switch method {
    // Once, before anything else: where reKap keeps its files and what the app knows about the machine
    case "configure":
      environment.userData = asString(args["userData"])
      environment.home = asString(args["home"])
      environment.cpuCount = asNumber(args["cpuCount"], 1)
      environment.totalMemory = asNumber(args["totalMemory"])
      environment.appName = asString(args["appName"], "reKap")
      environment.appVersion = asString(args["appVersion"])
      environment.systemVersion = asString(args["systemVersion"])
      loadSettings()
      refreshPlugins()
      return allSettings()
    case "settings.all": return allSettings()
    case "settings.set": return .bool(try setSetting(asString(args["key"]), args["value"]))
    case "flags.set": return .bool(try setFlag(asString(args["key"]), args["value"]))
    case "shortcuts.get": return .string(getShortcut(asString(args["name"])))
    case "shortcuts.update": return try updateShortcut(asString(args["name"]), args["shortcut"])

    case "history.candidates": return historyCandidates()
    case "history.state": return .array(historyState(asList(args["located"])))
    case "history.action": return historyAction(asString(args["action"]), videoId: asString(args["videoId"]), located: asList(args["located"]))
    case "history.add": return .bool(addSavedVideo(args))
    case "history.thumbnailsDirectory": return .string(thumbnailsDirectory)
    case "history.isThumbnail": return .bool(isThumbnailPath(asString(args["filePath"])))

    case "conversion.parseInfo": return Conversion.parseVideoInfo(asString(args["output"])).json
    case "conversion.plan": return try planConversion(args)
    case "conversion.progress": return Conversion.progress(args)
    case "conversion.key": return .string(conversionKey(args))

    case "exports.create": return .string(createExport(args))
    case "exports.event": return exportEvent(args)
    case "exports.state": return exportState(asString(args["id"]))
    case "exports.list": return .array(recordOrder.map { .string($0) })
    case "exports.inProgress": return .bool(records.values.contains { $0.status == "inProgress" })
    case "exports.isShareService":
      return .bool(findShareService(asString(args["pluginName"]), asString(args["serviceTitle"]), asString(args["format"])))

    case "openWith.extensions": return .array(Core.openWithExtensions.map { .string($0) })
    case "openWith.set":
      setOpenWithApps(asObject(args["byExtension"]))
      return true
    case "openWith.isApp": return .bool(isOpenWithApp(asString(args["format"]), asString(args["url"])))

    case "editorOptions.state": return editorOptions()
    case "editorOptions.updatePluginUsage":
      updatePluginUsage(asString(args["format"]), asString(args["plugin"]), asNumber(args["now"]))
      return editorOptions()
    case "editorOptions.updateFpsUsage":
      updateFpsUsage(asString(args["format"]), asNumber(args["fps"], -1))
      return editorOptions()

    case "menus.cog": return .array(cogMenu(args))
    case "menus.record": return .array(recordMenu(duration: asNumber(args["duration"]), isPaused: asBoolean(args["isPaused"])))
    case "menus.application": return .array(applicationMenu(hasSaveOriginal: asBoolean(args["hasSaveOriginal"])))

    case "recordings.setCurrent":
      setCurrentRecording(args)
      return true
    case "recordings.stopCurrent":
      stopCurrentRecording(asString(args["name"]))
      return true
    case "recordings.active": return activeRecording()
    case "recordings.clearActive":
      clearActiveRecording(asString(args["filePath"]))
      return true
    case "recordings.clean":
      cleanPastRecordings()
      return true

    case "windows.sort": return .array(sortWindows(asList(args["windows"]), ownPid: asNumber(args["pid"])))
    case "windows.used":
      if let window = args["window"]?.object { recordWindowUsage(window, asNumber(args["now"])) }
      return true

    case "errors.dialog": return errorDialog(args)
    case "feedback.url": return .string(feedbackUrl())
    case "links.parse": return Core.parseDeepLink(asString(args["url"]))

    case "plugins.directory": return .string(pluginsDirectory)
    case "plugins.folder": return .string(Plugin.folder(asString(args["name"])))
    case "plugins.refresh":
      refreshPlugins()
      return .array(plugins.map { pluginInfo($0, isInstalled: true) })
    case "plugins.installed": return .array(plugins.map { pluginInfo($0, isInstalled: true) })
    case "plugins.fromRegistry": return .array(registryPlugins(asList(args["packages"]), asObject(args["details"])))
    case "plugins.validate": return try Plugin(package: args["package"], directory: asString(args["directory"])).json
    case "plugins.remove": return removePlugin(asString(args["name"]))
    case "plugins.service": return pluginService(asString(args["pluginName"]), asString(args["serviceTitle"]))
    case "plugins.allowsRequest": return .bool(pluginAllowsRequest(asString(args["pluginName"]), asString(args["url"])))
    case "plugins.config.state": return try pluginConfigState(asString(args["pluginName"]))
    case "plugins.config.set": return try setPluginConfig(asString(args["pluginName"]), asString(args["key"]), args["value"])
    case "names.timestamped": return .string(timestampedName(asString(args["title"], "reKapture"), asString(args["extension"])))
    case "formats.pretty": return .string(Core.prettifyFormat(asString(args["format"])))
    case "videos.extensions": return .array(Core.supportedVideoExtensions.map { .string($0) })

    default: throw CoreError("Unknown method “\(method)”")
    }
  }

  private func allSettings() -> JSON {
    ["settings": .object(settings), "flags": .object(flags), "shortcuts": .object(Core.shortcuts)]
  }
}
