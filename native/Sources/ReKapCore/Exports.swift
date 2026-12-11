// The state of the exports and the options the editor offers for one. The app runs the conversions
// and the share services, and reports what happens to an export here; what the Exports window
// shows comes back.
import Foundation

struct ExportRecord {
  var id: String
  var title: String
  var format: String
  var description: String
  /// `inProgress`, `failed`, `canceled` or `completed`
  var status = "inProgress"
  var text = "Loading…"
  var percentage = 0.0
  var image: String?
  /// The converted file, in the temporary folder
  var filePath: String?
  var fileSize: String?
  /// Where “Save to Disk” puts it
  var targetFilePath: String?
  var error: JSON?
  var disableOutputActions = false
}

struct ShareService {
  var pluginName: String
  var title: String
  var formats: [String]
  /// Where the plugin is installed; empty for what reKap does itself
  var pluginPath = ""
}

extension Core {
  // MARK: - Formats and the share services

  static let formats = ["mp4", "hevc", "av1", "gif", "apng", "webm"]

  private static let prettyFormats = [
    "gif": "GIF", "hevc": "MP4 (H265)", "mp4": "MP4 (H264)", "av1": "MP4 (AV1)", "webm": "WebM", "apng": "APNG",
  ]

  static func prettifyFormat(_ format: String) -> String { prettyFormats[format] ?? format }

  private static let builtInShareServices = [
    ShareService(pluginName: "_copyToClipboard", title: "Copy to Clipboard", formats: ["gif", "apng", "mp4"]),
    ShareService(pluginName: "_saveToDisk", title: "Save to Disk", formats: ["gif", "mp4", "webm", "apng", "av1", "hevc"]),
    ShareService(pluginName: "_openWith", title: "Open With", formats: ["mp4", "gif", "apng", "webm", "av1", "hevc"]),
    // The system's share sheet: AirDrop, Messages, Mail, Notes and the share extensions of other apps
    ShareService(pluginName: "_share", title: "Share…", formats: ["gif", "mp4", "webm", "apng", "av1", "hevc"]),
  ]

  /// What reKap does itself, then what the installed plugins add
  var shareServices: [ShareService] {
    Core.builtInShareServices
      + plugins.flatMap { plugin in
        plugin.shareServices.map { ShareService(pluginName: plugin.name, title: $0.title, formats: $0.formats, pluginPath: plugin.directory) }
      }
  }

  func findShareService(_ pluginName: String, _ serviceTitle: String, _ format: String) -> Bool {
    shareServices.contains { $0.pluginName == pluginName && $0.title == serviceTitle && $0.formats.contains(format) }
  }

  // MARK: - “Open With”

  static var openWithExtensions: [String] {
    var extensions: [String] = []
    for format in formats where !extensions.contains(Conversion.formatExtension(format)) {
      extensions.append(Conversion.formatExtension(format))
    }
    return extensions
  }

  /// `byExtension`: for every extension, what `rekap-helper open-with --extension` listed
  func setOpenWithApps(_ byExtension: JSONObject) {
    var next: [String: [JSON]] = [:]

    for format in Core.formats {
      let apps = asList(byExtension[Conversion.formatExtension(format)])
        .filter { $0.object != nil && $0["name"] != "reKap" && $0["name"] != "reKap Beta" }
        .map { app -> JSON in
          let icon = asString(app["icon"])
          return [
            "url": .string(asString(app["url"])),
            "isDefault": .bool(app["isDefault"] == true),
            "name": .string(asString(app["name"])),
            "icon": .string(icon.isEmpty ? "" : "data:image/png;base64,\(icon)"),
          ]
        }

      let number = { (flag: Bool) in flag ? 1.0 : 0.0 }
      let ordered = stableSorted(apps) { a, b in
        a["isDefault"] == b["isDefault"]
          ? number(b["name"] == "Gifski") - number(a["name"] == "Gifski") : number(b["isDefault"] == true) - number(a["isDefault"] == true)
      }

      if !ordered.isEmpty { next[format] = ordered }
    }

    openWithApps = next
  }

  /// The application is launched by its URL: only the ones that were offered for this format
  func isOpenWithApp(_ format: String, _ url: String) -> Bool {
    (openWithApps[format] ?? []).contains { $0["url"]?.string == url }
  }

  // MARK: - The options of the editor

  private static let defaultUsage: JSONObject = {
    var usage = JSONObject()
    for (index, format) in ["gif", "mp4", "webm", "hevc", "av1", "apng"].enumerated() {
      usage[format] = ["lastUsed": .number(Double(6 - index)), "plugins": ["default": 1]]
    }
    return usage
  }()

  private func readUsage() -> JSONObject { Core.defaultUsage.merging(readStore("export-usage-history")) }

  private func readFpsHistory() -> JSONObject {
    let stored = readStore("fps-usage-history")
    var history = JSONObject()

    for format in Core.formats {
      let fps = asNumber(stored[format], format == "gif" ? Conversion.maxGifFps : 60)
      // A value stored before GIFs were limited can be higher than what the converter does
      history[format] = .number(format == "gif" ? min(fps, Conversion.maxGifFps) : fps)
    }

    return history
  }

  func editorOptions() -> JSON {
    let usage = readUsage()

    let options = Core.formats.map { format -> JSON in
      let formatUsage = asObject(usage[format])
      let pluginUsage = asObject(formatUsage["plugins"])

      let plugins = shareServices
        // “Open With” is only offered once an application is known for the format
        .filter { $0.formats.contains(format) && ($0.pluginName != "_openWith" || openWithApps[format] != nil) }
        .map { service -> JSON in
          [
            "title": .string(service.title),
            "pluginName": .string(service.pluginName),
            "pluginPath": .string(service.pluginPath),
            "apps": service.pluginName == "_openWith" ? openWithApps[format].map(JSON.array) : nil,
            "lastUsed": .number(asNumber(pluginUsage[service.pluginName])),
          ]
        }

      return [
        "format": .string(format),
        "prettyFormat": .string(Core.prettifyFormat(format)),
        "plugins": .array(stableSorted(plugins) { asNumber($1["lastUsed"]) - asNumber($0["lastUsed"]) }),
        "lastUsed": .number(asNumber(formatUsage["lastUsed"])),
      ]
    }

    return [
      "formats": .array(stableSorted(options) { asNumber($1["lastUsed"]) - asNumber($0["lastUsed"]) }),
      "editServices": [],
      "fpsHistory": .object(readFpsHistory()),
    ]
  }

  func updatePluginUsage(_ format: String, _ plugin: String, _ now: Double) {
    guard Core.formats.contains(format) else { return }
    var usage = readUsage()
    var plugins = asObject(asObject(usage[format])["plugins"])
    plugins[plugin] = .number(now)
    usage[format] = ["lastUsed": .number(now), "plugins": .object(plugins)]
    writeStore("export-usage-history", usage)
  }

  func updateFpsUsage(_ format: String, _ fps: Double) {
    guard Core.formats.contains(format), fps >= 0 else { return }
    var history = readFpsHistory()
    history[format] = .number(format == "gif" ? min(fps, Conversion.maxGifFps) : fps)
    writeStore("fps-usage-history", history)
  }

  // MARK: - Exports

  /// `1.34 MB`
  static func prettyBytes(_ size: Double) -> String {
    let units = ["B", "kB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"]
    guard size >= 1 else { return "\(jsString(size)) B" }

    var exponent = min(Int((log10(size) / 3).rounded(.down)), units.count - 1)
    // Three significant digits
    var value = Double(String(format: "%.2e", size / pow(1000, Double(exponent)))) ?? size

    // 999 999 bytes round up to the next unit
    if value >= 1000, exponent < units.count - 1 {
      value /= 1000
      exponent += 1
    }

    return "\(jsString(value)) \(units[exponent])"
  }

  private static func baseName(_ filePath: String) -> String {
    let name = Path.basename(filePath)
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return name }
    return String(name[..<dot])
  }

  /// A new export, in progress. `args`: `now`, `videoTitle`, `format`, `conversionOptions` and, for
  /// “Save to Disk”, `targetFilePath`. Returns its id.
  func createExport(_ args: JSON) -> String {
    let options = args["conversionOptions"]
    let targetFilePath = asString(args["targetFilePath"])
    // Two exports can be created in the same millisecond
    let id = "\(jsString(asNumber(args["now"])))-\(nextSequence)"
    nextSequence += 1

    records[id] = ExportRecord(
      id: id,
      title: targetFilePath.isEmpty ? asString(args["videoTitle"]) : Core.baseName(targetFilePath),
      format: asString(args["format"]),
      description:
        "\(jsString(asNumber(options?["width"]))) x \(jsString(asNumber(options?["height"]))) at \(jsString(asNumber(options?["fps"]))) FPS",
      targetFilePath: targetFilePath.isEmpty ? nil : targetFilePath)
    recordOrder.append(id)
    return id
  }

  func exportState(_ id: String) -> JSON {
    guard let record = records[id] else { return .null }
    let isAnimatedImage = ["gif", "apng"].contains(record.format)

    return [
      "id": .string(record.id),
      "title": .string(record.title),
      "titleWithFormat": .string("\(record.title).\(record.format)"),
      "description": .string(record.description),
      "canCopy": .bool(record.filePath != nil && (isAnimatedImage || record.format == "mp4")),
      "status": .string(record.status),
      "message": .string(record.text),
      "progress": .number(record.percentage),
      "image": record.image.map(JSON.string),
      "filePath": record.filePath.map(JSON.string),
      "error": record.error,
      "fileSize": record.fileSize.map(JSON.string),
      "disableOutputActions": .bool(record.disableOutputActions),
      "canPreviewExport": .bool(isAnimatedImage && record.filePath != nil),
      // Not part of what the page reads: where “Show in Finder” and dragging point to. If “Save to
      // Disk” was used, the file in its final destination, not the temporary one.
      "finalFilePath": record.filePath.map { .string(record.targetFilePath ?? $0) },
    ]
  }

  /// Something happened to an export. Returns its new state, or `null` when nothing changed.
  func exportEvent(_ args: JSON) -> JSON {
    let id = asString(args["id"])
    guard var record = records[id] else { return .null }

    switch asString(args["type"]) {
    case "progress":
      guard record.status == "inProgress" else { return .null }
      record.text = asString(args["text"])
      record.percentage = asNumber(args["percentage"])
    case "converted":
      // The file size and the output actions are available from here on
      record.filePath = asString(args["filePath"])
      record.fileSize = Core.prettyBytes(asNumber(args["size"]))
    case "conversionLost":
      // The temporary file is gone (the system cleans up its temporary folder)
      record.filePath = nil
      record.fileSize = nil
    case "completed":
      guard record.status == "inProgress" else { return .null }
      record.status = "completed"
      record.text = "Export completed"
    case "canceled":
      guard record.status == "inProgress" else { return .null }
      record.status = "canceled"
      record.text = "Export canceled"
    case "failed":
      record.status = "failed"
      record.text = "Export failed"

      if record.error == nil {
        let error = args["error"]
        record.error = [
          "name": .string(asString(error?["name"], "Error")),
          "message": .string(asString(error?["message"])),
          "stack": error?["stack"]?.string.map(JSON.string),
        ]
      }
    case "retry":
      record.status = "inProgress"
      record.error = nil
      record.text = "Loading…"
    case "image": record.image = asString(args["data"])
    default: return .null
    }

    records[id] = record
    return exportState(id)
  }
}
