// Videos, conversions and exports. The core
// plans a conversion and keeps the state of every export; the processes are run from here.
import AppKit
import UniformTypeIdentifiers

// MARK: - Videos

@MainActor
final class Video {
  let filePath: String
  let title: String
  private(set) var fps: Int?
  private(set) var encoding: String?
  var isNewRecording = false

  private var preview: Task<String?, Never>?
  private var image: Task<(path: String, data: String)?, Never>?

  private static let encodings = [
    "avc1": "h264", "avc3": "h264", "hvc1": "hevc", "hev1": "hevc", "apcn": "prores422", "apch": "prores422", "apcs": "prores422",
    "apco": "prores422", "ap4h": "prores4444", "ap4x": "prores4444",
  ]

  init(filePath: String, title: String? = nil, fps: Int? = nil, encoding: String? = nil) {
    self.filePath = filePath
    self.title = title ?? URL(fileURLWithPath: filePath).deletingPathExtension().lastPathComponent
    self.fps = fps
    self.encoding = encoding
    Media.allow(filePath)
  }

  /// What the editor plays: the file itself when WebKit can play it, an H.264 copy otherwise.
  /// `nil` when the file is gone or is not a video.
  func previewPath() async -> String? {
    if let preview { return await preview.value }

    let task = Task<String?, Never> { @MainActor in
      if fps == nil || encoding == nil {
        guard let info = try? await Helper.runJson(["probe", filePath]) else { return nil }
        fps = fps ?? max(1, Int((number(info["fps"]) ?? 0).rounded()))
        encoding = encoding ?? Video.encodings[info["codec"] as? String ?? ""]
      } else if !FileManager.default.fileExists(atPath: filePath) {
        return nil
      }

      if encoding == "h264" || encoding == "hevc" { return filePath }

      let converted = Temporary.file(extension: "mp4")
      let helper = HelperProcess(["export", filePath, converted, "--codec", "h264"])
      guard (try? await helper.waitFor("done")) != nil else { return nil }
      Media.allow(converted)
      return converted
    }

    preview = task
    return await task.value
  }

  /// The first frame, as a file and as a data URL
  func previewImage() async -> (path: String, data: String)? {
    if let image { return await image.value }

    let task = Task<(path: String, data: String)?, Never> { @MainActor in
      let path = Temporary.file(extension: "jpg")
      guard (try? await Helper.runJson(["thumbnail", filePath, "--out", path, "--time", "0", "--max-size", "512"])) != nil else { return nil }
      let data = (try? Data(contentsOf: URL(fileURLWithPath: path)))?.base64EncodedString()
      return (path, data.map { "data:image/jpeg;base64,\($0)" } ?? "")
    }

    image = task
    return await task.value
  }
}

@MainActor
enum Videos {
  private(set) static var all: [String: Video] = [:]

  static func getOrCreate(filePath: String, title: String? = nil, isNewRecording: Bool = false) -> Video {
    if let existing = all[filePath] { return existing }
    let video = Video(filePath: filePath, title: title)
    video.isNewRecording = isNewRecording
    all[filePath] = video
    return video
  }

  /// What was just recorded, with what the recorder already knows about it
  static func recording(filePath: String, options: [String: Any]) -> Video {
    let video = Video(
      filePath: filePath, title: Core.string("names.timestamped", ["title": "reKapture"]),
      fps: (options["fps"] as? NSNumber)?.intValue, encoding: options["videoCodec"] as? String ?? "h264")
    video.isNewRecording = true
    all[filePath] = video
    return video
  }

  /// Opens an editor for every video among `paths`
  static func open(_ paths: [String]) async {
    let extensions = Core.list("videos.extensions") as? [String] ?? []

    for path in paths where extensions.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
      do {
        try await Windows.openEditor(getOrCreate(filePath: path))
      } catch {
        await Windows.showError(error)
      }
    }
  }
}

// MARK: - The video history

/// `/.vol/<device>/<inode>` opens a file by identity; the kernel then reports its current path
func currentPath(ofFileWithKey key: String) -> String? {
  let parts = key.split(separator: ":")
  guard parts.count == 2, let device = UInt64(parts[0]), let inode = UInt64(parts[1]) else { return nil }
  let descriptor = open("/.vol/\(device)/\(inode)", O_RDONLY | O_EVTONLY)
  guard descriptor >= 0 else { return nil }
  defer { close(descriptor) }
  var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
  guard fcntl(descriptor, F_GETPATH, &buffer) == 0 else { return nil }
  return String(cString: buffer)
}

@MainActor
enum History {
  /// The two steps of the core: which files are gone, then the list with where they went
  private static func located() -> [[String: Any]] {
    (Core.list("history.candidates") as? [[String: Any]] ?? []).map { candidate in
      ["id": candidate["id"] ?? "", "filePath": currentPath(ofFileWithKey: candidate["key"] as? String ?? "") ?? NSNull()]
    }
  }

  static func state() -> Any {
    Core.value("history.state", ["located": located()])
  }

  static func changed() {
    RemoteStates.push("video-history", state())
  }

  /// The core decides what an action means for a video; the system part is done here
  static func perform(_ action: String, videoId: String) async {
    let effect = Core.object("history.action", ["action": action, "videoId": videoId, "located": located()])
    let filePath = effect["filePath"] as? String ?? ""

    switch effect["effect"] as? String {
    case "open":
      if !NSWorkspace.shared.open(URL(fileURLWithPath: filePath)) {
        await Windows.showError(ShellError("No application could open the file"), title: "Could not open \(filePath)")
      }
    case "reveal":
      NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: filePath)])
    case "copy":
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(effect["text"] as? String ?? "", forType: .string)
    case "changed":
      changed()
    default:
      break
    }
  }

  /// Remembers a file that was just saved, with a frame of the video it was made from as its picture
  static func add(filePath: String, format: String, width: Double, height: Double, fps: Double, duration: Double, source: (path: String, time: Double)) async {
    let id = UUID().uuidString.lowercased()
    let directory = Core.string("history.thumbnailsDirectory")
    let thumbnailPath = "\(directory)/\(id).jpg"
    try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)

    let thumbnail = try? await Helper.runJson([
      "thumbnail", source.path, "--out", thumbnailPath, "--time", String(max(0, source.time)), "--max-size", "288",
    ])

    Core.value(
      "history.add",
      [
        "id": id, "filePath": filePath, "format": format, "width": width, "height": height, "fps": fps, "duration": duration,
        // Without a picture the entry is listed all the same
        "thumbnailPath": thumbnail == nil ? "" : thumbnailPath,
      ])
    changed()
  }
}

// MARK: - Conversions

/// One converted file. Exports that would get the exact same file share it.
@MainActor
final class Conversion {
  private static var all: [String: Conversion] = [:]

  let video: Video
  let format: String
  let options: [String: Any]
  private(set) var convertedFilePath: String?

  private var isRunning = false
  private var process: ChildProcess?
  private var waiters: [String: (finish: (Result<String, Error>) -> Void, progress: (String, Double) -> Void)] = [:]

  private init(video: Video, format: String, options: [String: Any]) {
    self.video = video
    self.format = format
    self.options = options
  }

  static func getOrCreate(_ video: Video, _ format: String, _ options: [String: Any]) -> Conversion {
    let key = Core.string("conversion.key", ["filePath": video.filePath, "format": format, "options": options])
    if let existing = all[key] { return existing }
    let conversion = Conversion(video: video, format: format, options: options)
    all[key] = conversion
    return conversion
  }

  var fileExists: Bool { convertedFilePath.map(FileManager.default.fileExists(atPath:)) ?? false }

  /// The converted file, converting the video first when needed. `waiter` names who is waiting,
  /// so it can stop waiting (`abandon`).
  func filePath(waiter: String, progress: @escaping (String, Double) -> Void) async throws -> String {
    if let convertedFilePath {
      if fileExists { return convertedFilePath }
      // The system cleaned up its temporary folder
      self.convertedFilePath = nil
    }

    return try await withCheckedThrowingContinuation { continuation in
      waiters[waiter] = ({ continuation.resume(with: $0) }, progress)

      if !isRunning {
        isRunning = true
        Task { @MainActor in
          let result: Result<String, Error>
          do {
            result = .success(try await convert())
          } catch {
            result = .failure(error)
          }

          isRunning = false
          process = nil
          let waiting = waiters.values
          waiters = [:]
          waiting.forEach { $0.finish(result) }
        }
      }
    }
  }

  /// `waiter` no longer wants the file. The conversion itself only stops once nobody waits for it.
  func abandon(_ waiter: String) {
    waiters.removeValue(forKey: waiter)?.finish(.failure(CancelError()))
    if waiters.isEmpty { process?.cancel() }
  }

  private func videoInfo(_ path: String) async -> [String: Any] {
    // ffmpeg describes its input on standard error, and exits with an error for having no output
    let output = try? await ChildProcess().run(Binaries.ffmpeg, ["-hide_banner", "-i", path], keepStdout: false)
    return Core.object("conversion.parseInfo", ["output": output?.stderr ?? ""])
  }

  private func run(_ command: [String: Any]) async throws {
    let program = command["program"] as? String ?? "ffmpeg"
    let label = command["label"] as? String ?? ""
    let duration = number(command["duration"]) ?? 0
    let started = Date()
    var pending = ""

    let child = ChildProcess()
    process = child

    let output = try await child.run(
      program == "gifsicle" ? Binaries.gifsicle : Binaries.ffmpeg, command["args"] as? [String] ?? [], keepStdout: false
    ) { [weak self] chunk in
      // Only complete status lines say where the conversion is
      pending += chunk
      guard let end = pending.lastIndex(where: { $0 == "\r" || $0 == "\n" }) else { return }
      let lines = String(pending[..<end])
      pending = String(pending[pending.index(after: end)...])

      let progress = Core.value(
        "conversion.progress",
        ["output": lines, "elapsed": Date().timeIntervalSince(started) * 1000, "duration": duration, "label": label])

      if let progress = progress as? [String: Any], let text = progress["text"] as? String {
        self?.waiters.values.forEach { $0.progress(text, number(progress["percentage"]) ?? 0) }
      }
    }

    if child.wasCanceled { throw CancelError() }

    if output.status != 0 {
      throw ShellError("\(program) exited with code: \(output.status)\n\n\(String(output.stderr.suffix(16 * 1024)))")
    }
  }

  private func convert() async throws -> String {
    let outputDirectory = Temporary.directory()
    var arguments = options
    arguments["format"] = format
    arguments["info"] = await videoInfo(video.filePath)
    arguments["inputPath"] = video.filePath
    arguments["outputDirectory"] = outputDirectory
    arguments["title"] = video.title
    arguments["palettePath"] = Temporary.file(extension: "png")

    do {
      let plan = try Core.call("conversion.plan", arguments) as? [String: Any] ?? [:]
      let outputPath = plan["outputPath"] as? String ?? ""

      // Every stage has to succeed; within a stage the attempts are tried until one does
      for stage in plan["stages"] as? [[String: Any]] ?? [] {
        var failure: Error = ShellError("Nothing to convert with")
        var hasSucceeded = false

        for attempt in stage["attempts"] as? [[String: Any]] ?? [] where !hasSucceeded {
          defer {
            for path in attempt["cleanup"] as? [String] ?? [] {
              try? FileManager.default.removeItem(atPath: path)
            }
          }

          do {
            for command in attempt["commands"] as? [[String: Any]] ?? [] {
              try await run(command)
            }

            // A stream copy cuts on packets: make sure the result is as long as was asked for
            if let verify = attempt["verify"] as? [String: Any] {
              let duration = number(await videoInfo(verify["path"] as? String ?? "")["duration"])
              guard let duration, abs(duration - (number(verify["duration"]) ?? 0)) <= (number(verify["tolerance"]) ?? 0) else {
                throw ShellError("The copied video does not have the expected duration")
              }
            }

            hasSucceeded = true
          } catch is CancelError {
            throw CancelError()
          } catch {
            failure = error
          }
        }

        if !hasSucceeded { throw failure }
      }

      Media.allow(outputPath)
      convertedFilePath = outputPath
      return outputPath
    } catch {
      try? FileManager.default.removeItem(atPath: outputDirectory)
      throw error
    }
  }
}

// MARK: - Exports

/// The system's share sheet for a converted file
@MainActor
final class ShareSheet: NSObject, @preconcurrency NSSharingServicePickerDelegate, @preconcurrency NSSharingServiceDelegate {
  private static var current: ShareSheet?
  private var finish: ((Result<Bool, Error>) -> Void)?

  /// Shows the services that take the file, next to the export button of the window the export
  /// came from (or in the Exports window when that one is gone). Returns whether the file was
  /// handed to one: what the service then does with it is the service's business.
  static func share(_ filePath: String, from page: Page?) async throws -> Bool {
    var anchor = page.flatMap { $0.isVisible ? $0 : nil }
    if anchor == nil {
      await Windows.openExports()
      anchor = Page.all.last { $0.kind == "exports" }
    }
    guard let anchor else { return false }

    // One at a time: a new sheet replaces the one that is open
    current?.picker?.close()
    let sheet = ShareSheet()
    current = sheet
    defer { if current === sheet { current = nil } }

    return try await withCheckedThrowingContinuation { continuation in
      sheet.finish = { continuation.resume(with: $0) }
      let picker = NSSharingServicePicker(items: [URL(fileURLWithPath: filePath)])
      picker.delegate = sheet
      sheet.picker = picker

      anchor.show()
      let bounds = anchor.webView.bounds
      // The export button is in the bottom right corner of the editor
      let corner = NSRect(x: bounds.maxX - 90, y: anchor.webView.isFlipped ? bounds.maxY - 40 : bounds.minY + 40, width: 1, height: 1)
      picker.show(relativeTo: anchor.kind == "editor" ? corner : NSRect(x: bounds.midX, y: bounds.midY, width: 1, height: 1), of: anchor.webView, preferredEdge: .minY)
      Debug.didShowShareSheet(picker, for: filePath)
    }
  }

  private var picker: NSSharingServicePicker?

  private func end(_ result: Result<Bool, Error>) {
    finish?(result)
    finish = nil
  }

  func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, didChoose service: NSSharingService?) {
    if service == nil { end(.success(false)) }
  }

  func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, delegateFor sharingService: NSSharingService) -> NSSharingServiceDelegate? {
    self
  }

  func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) {
    end(.success(true))
  }

  func sharingService(_ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error) {
    // Closing the window of a service (Mail, Messages) is not a failure
    if (error as NSError).domain == NSCocoaErrorDomain, (error as NSError).code == NSUserCancelledError {
      end(.success(false))
    } else {
      end(.failure(error))
    }
  }
}

@MainActor
final class ExportJob {
  let id: String
  let video: Video
  let format: String
  let conversionOptions: [String: Any]
  let pluginName: String
  let appUrl: String?
  let targetFilePath: String?
  /// The window the export was started from
  weak var page: Page?
  /// The share service of the plugin, by its title
  var serviceTitle = ""
  /// The plugin the converted file is with
  var pluginRun: PluginRun?
  var conversion: Conversion?
  var isCanceled = false

  init(id: String, video: Video, format: String, conversionOptions: [String: Any], pluginName: String, appUrl: String?, targetFilePath: String?) {
    self.id = id
    self.video = video
    self.format = format
    self.conversionOptions = conversionOptions
    self.pluginName = pluginName
    self.appUrl = appUrl
    self.targetFilePath = targetFilePath
  }
}

private final class FileDragSource: NSObject, NSDraggingSource {
  func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation { .copy }
}

@MainActor
enum Exports {
  private static var jobs: [String: ExportJob] = [:]
  private static var lastSavedDirectory: String?
  private static let dragSource = FileDragSource()

  private static let saveExtensions = ["mp4": "mp4", "webm": "webm", "gif": "gif", "apng": "apng", "av1": "mp4", "hevc": "mp4"]

  /// Tells the core what happened to an export, and the pages what it looks like now
  private static func event(_ id: String, _ type: String, _ details: [String: Any] = [:]) {
    var arguments = details
    arguments["id"] = id
    arguments["type"] = type

    if let state = Core.value("exports.event", arguments) as? [String: Any] {
      RemoteStates.push("exports", state, id: id)
    }
  }

  private static func copyToClipboard(_ path: String) {
    // A reference to the file, to paste in Finder, Mail, Slack, ...
    let pasteboard = NSPasteboard.general
    pasteboard.clearContents()
    pasteboard.declareTypes([.fileURL, .string], owner: nil)
    pasteboard.setString(URL(fileURLWithPath: path).absoluteString, forType: .fileURL)
    pasteboard.setString(path, forType: .string)
  }

  private static func askForTargetFilePath(_ page: Page, format: String, fileName: String) async -> String? {
    // Tests cannot click through a save panel: they name the folder instead
    if let directory = ProcessInfo.processInfo.environment["REKAP_DEBUG_SAVE_DIRECTORY"] {
      return "\(directory)/\(fileName).\(saveExtensions[format] ?? format)"
    }

    let directory = Settings.string("rekapturesDir")
    try? FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)

    let panel = NSSavePanel()
    panel.message = fileName
    panel.directoryURL = URL(fileURLWithPath: lastSavedDirectory ?? directory)
    panel.nameFieldStringValue = fileName
    if let type = saveExtensions[format].flatMap({ UTType(filenameExtension: $0) }) { panel.allowedContentTypes = [type] }

    guard await panel.beginSheetModal(for: page.window) == .OK, let url = panel.url else { return nil }
    lastSavedDirectory = url.deletingLastPathComponent().path
    return url.path
  }

  /// Returns the id of the new export, or `nil` when there is nothing to export (the save panel was canceled)
  static func create(_ options: [String: Any], from page: Page) async throws -> String? {
    let format = options["format"] as? String ?? ""
    let share = (options["plugins"] as? [String: Any])?["share"] as? [String: Any] ?? [:]
    let pluginName = share["pluginName"] as? String ?? ""
    let appUrl = (share["app"] as? [String: Any])?["url"] as? String
    let conversionOptions = options["conversionOptions"] as? [String: Any] ?? [:]

    // The application is launched by its URL: only the ones that were offered for this format
    if let appUrl, !Core.bool("openWith.isApp", ["format": format, "url": appUrl]) {
      throw ShellError("Unknown application to open the export with")
    }

    guard let video = Videos.all[options["filePath"] as? String ?? ""] else { return nil }

    var targetFilePath: String?
    if pluginName == "_saveToDisk" {
      targetFilePath = await askForTargetFilePath(page, format: format, fileName: video.title)
      if targetFilePath == nil { return nil }
    }

    guard Core.bool("exports.isShareService", ["pluginName": pluginName, "serviceTitle": share["serviceTitle"] ?? "", "format": format]) else {
      return nil
    }

    let id = Core.string(
      "exports.create",
      [
        "now": (Date().timeIntervalSince1970 * 1000).rounded(), "videoTitle": video.title, "format": format,
        "conversionOptions": conversionOptions, "targetFilePath": targetFilePath ?? "",
      ])
    let job = ExportJob(
      id: id, video: video, format: format, conversionOptions: conversionOptions, pluginName: pluginName, appUrl: appUrl,
      targetFilePath: targetFilePath)
    job.page = page
    job.serviceTitle = share["serviceTitle"] as? String ?? ""
    jobs[id] = job

    RemoteStates.push("exports-list", Core.list("exports.list"))
    // “Export History” is enabled from the first export on
    Menus.updateApplicationMenu(for: Page.all.first { $0.window.isKeyWindow })

    Task { @MainActor in
      if let image = await video.previewImage(), !image.data.isEmpty { event(id, "image", ["data": image.data]) }
    }

    start(job)
    return id
  }

  /// Hands the converted file to the share service of a plugin
  private static func runPlugin(_ job: ExportJob, _ filePath: String) async throws {
    let serviceTitle = job.serviceTitle
    guard let service = Core.value("plugins.service", ["pluginName": job.pluginName, "serviceTitle": serviceTitle]) as? [String: Any] else {
      throw ShellError("The plugin “\(job.pluginName)” is not installed any more")
    }

    guard service["isConfigValid"] as? Bool == true else {
      // The settings are the message: no error dialog on top of them
      await Windows.openConfig(job.pluginName, from: job.page)
      throw ShellError("“\(serviceTitle)” has to be set up before it can be used", name: PluginRun.setupNeeded)
    }

    let id = job.id
    let title = service["title"] as? String ?? job.pluginName
    let pluginName = job.pluginName
    let run = PluginRun(
      service: service, filePath: filePath, format: job.format, prettyFormat: Core.string("formats.pretty", ["format": job.format]),
      host: PluginRun.Host(
        setProgress: { text, percentage in event(id, "progress", ["text": text, "percentage": percentage ?? 0]) },
        copyToClipboard: { text in
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(text, forType: .string)
        },
        notify: { text in Notifications.shared.show(title: title, body: text) },
        setConfig: { key, value in _ = try? Core.call("plugins.config.set", ["pluginName": pluginName, "key": key, "value": value]) }))

    job.pluginRun = run
    defer { job.pluginRun = nil }
    event(id, "progress", ["text": serviceTitle, "percentage": 0])
    try await run.start()
  }

  private static func start(_ job: ExportJob) {
    Task { @MainActor in
      do {
        let conversion = Conversion.getOrCreate(job.video, job.format, job.conversionOptions)
        job.conversion = conversion
        if conversion.convertedFilePath != nil, !conversion.fileExists { event(job.id, "conversionLost") }

        let filePath = try await conversion.filePath(waiter: job.id) { text, percentage in
          event(job.id, "progress", ["text": text, "percentage": percentage])
        }

        let size = (try? FileManager.default.attributesOfItem(atPath: filePath))?[.size] as? NSNumber
        event(job.id, "converted", ["filePath": filePath, "size": size?.doubleValue ?? 0])
        if job.isCanceled { return }

        // What the export was made for
        switch job.pluginName {
        case "_copyToClipboard":
          copyToClipboard(filePath)
          Notifications.shared.show(title: App.name, body: "The \(Core.string("formats.pretty", ["format": job.format])) has been copied to the clipboard")
        case "_saveToDisk":
          guard let target = job.targetFilePath else { break }
          try? FileManager.default.removeItem(atPath: target)
          try FileManager.default.copyItem(atPath: filePath, toPath: target)
          Notifications.shared.show(title: "File saved successfully!", body: "Click to show the file in Finder") {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: target)])
          }
        case "_openWith":
          _ = try await Helper.runJson(["open-with", filePath, "--app", job.appUrl ?? ""])
        case "_share":
          // Picking nothing calls the export off
          guard try await ShareSheet.share(filePath, from: job.page) else {
            job.isCanceled = true
            event(job.id, "canceled")
            return
          }
        default:
          try await runPlugin(job, filePath)
        }

        if job.isCanceled { return }
        event(job.id, "completed")

        if let target = job.targetFilePath {
          let options = job.conversionOptions
          let startTime = number(options["startTime"]) ?? 0
          await History.add(
            filePath: target, format: job.format, width: number(options["width"]) ?? 0, height: number(options["height"]) ?? 0,
            fps: number(options["fps"]) ?? 0, duration: max(0, (number(options["endTime"]) ?? 0) - startTime),
            source: (job.video.filePath, startTime))
        }
      } catch is CancelError {
        // `cancel` already said so
      } catch {
        if job.isCanceled { return }
        var description: [String: Any] = ["name": "Error", "message": error.localizedDescription]
        description["stack"] = "Error: \(error.localizedDescription)"
        event(job.id, "failed", ["error": description])
        if (error as? ShellError)?.name != PluginRun.setupNeeded { await Windows.showError(description) }
      }
    }
  }

  /// The actions of the Exports window and of the editor's conversion view
  static func perform(_ action: String, _ id: String) async {
    guard let job = jobs[id] else { return }

    switch action {
    case "cancel":
      guard Core.value("exports.state", ["id": id]) as? [String: Any] != nil else { return }
      // Only an export in progress changes
      let before = (Core.value("exports.state", ["id": id]) as? [String: Any])?["status"] as? String
      guard before == "inProgress" else { return }
      job.isCanceled = true
      event(id, "canceled")
      job.conversion?.abandon(id)
      job.pluginRun?.cancel()
    case "retry":
      job.isCanceled = false
      event(id, "retry")
      start(job)
    case "copy":
      if let filePath = job.conversion?.convertedFilePath {
        copyToClipboard(filePath)
        Notifications.shared.show(title: App.name, body: "The file has been copied to the clipboard")
      }
    case "openInEditor":
      try? await Windows.openEditor(job.video)
    case "showInFolder":
      let state = Core.object("exports.state", ["id": id])
      if let filePath = state["finalFilePath"] as? String, state["disableOutputActions"] as? Bool != true {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: filePath)])
      }
    default:
      break
    }
  }

  /// Dragging a finished export out of the window drags the file
  static func startDrag(_ id: String, from page: Page) {
    let state = Core.object("exports.state", ["id": id])

    guard state["status"] as? String == "completed", let job = jobs[id], job.conversion?.fileExists == true,
      let filePath = state["finalFilePath"] as? String ?? job.conversion?.convertedFilePath,
      let event = NSApp.currentEvent, [.leftMouseDown, .leftMouseDragged].contains(event.type)
    else { return }

    Task { @MainActor in
      let item = NSDraggingItem(pasteboardWriter: NSURL(fileURLWithPath: filePath))
      let icon = await job.video.previewImage().flatMap { NSImage(contentsOfFile: $0.path) } ?? NSWorkspace.shared.icon(forFile: filePath)
      // 64 points on its longer side
      let scale = 64 / max(icon.size.width, icon.size.height, 1)
      let size = NSSize(width: icon.size.width * scale, height: icon.size.height * scale)
      let point = page.webView.convert(event.locationInWindow, from: nil)
      item.setDraggingFrame(NSRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), contents: icon)
      page.webView.beginDraggingSession(with: [item], event: event, source: dragSource)
    }
  }

  /// Whether reKap may quit: nothing is being exported, or the user chose to cancel the exports
  static func confirmQuit() -> Bool {
    guard Core.bool("exports.inProgress") else { return true }

    Task { await Windows.openExports() }
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.messageText = "Do you want to continue exporting?"
    alert.informativeText = "reKap is currently exporting files. If you quit, the export task will be canceled."
    alert.addButton(withTitle: "Continue")
    alert.addButton(withTitle: "Quit")
    return alert.runModal() != .alertFirstButtonReturn
  }

  /// Stops what is still running, for quitting
  static func cancelAll() {
    for job in jobs.values {
      job.isCanceled = true
      job.conversion?.abandon(job.id)
      job.pluginRun?.cancel()
    }
  }
}

/// The applications that open each format, for the “Open With” share service
@MainActor
enum OpenWith {
  static func load() async {
    var byExtension: [String: Any] = [:]

    for fileExtension in Core.list("openWith.extensions") as? [String] ?? [] {
      let result = try? await Helper.runJson(["open-with", "--extension", fileExtension, "--icon-size", "32"])
      byExtension[fileExtension] = result?["apps"] ?? []
    }

    Core.value("openWith.set", ["byExtension": byExtension])
    RemoteStates.push("editor-options", Core.value("editorOptions.state"))
  }
}
