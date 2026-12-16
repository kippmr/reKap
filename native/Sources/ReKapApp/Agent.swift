// Recording for agents: what the `rekap` command and its MCP server talk to. The contract and the
// decisions are in ReKapCore (Agent*.swift); this listens on the socket and does the part that
// needs the recorder, the converters and the video history. See docs/agents.md.
import AppKit
import ReKapCore

// MARK: - The recordings agents make

/// The recorder itself only ever runs one recording: a session is what an agent holds on to from
/// `start_recording` until it has collected the file, which can be well after the recording ended
/// by itself.
@MainActor
private final class AgentSession {
  enum StoppedBy: String { case request, maxDuration = "max-duration", user }

  let id = String(UUID().uuidString.lowercased().prefix(8))
  let startedAt = Date()
  var target: ResolvedTarget?
  var started: Recorder.Started?
  var maxDuration: Double?
  /// Who ended it, when that was us
  var stoppedBy: StoppedBy?
  /// Ends a recording with a maximum duration
  var timer: Task<Void, Never>?
  /// The last `stop_recording`, and what it asked the file to be: asked again, it gets the same file
  var result: Task<JSON, Error>?
  var resultOptions = ""

  private(set) var outcome: Recorder.Outcome?
  private var waiting: [CheckedContinuation<Recorder.Outcome, Never>] = []

  var hasEnded: Bool { outcome != nil }

  /// Known the moment the recorder says so: what is stopped after this is no longer this recording
  func end(_ outcome: Recorder.Outcome) {
    guard self.outcome == nil else { return }
    self.outcome = outcome
    timer?.cancel()
    waiting.forEach { $0.resume(returning: outcome) }
    waiting = []
  }

  /// Returns once the recording is over
  func ended() async -> Recorder.Outcome {
    if let outcome { return outcome }
    return await withCheckedContinuation { waiting.append($0) }
  }
}

@MainActor
enum Agent {
  private static var server: AgentSocketServer?
  private static var observer: NSObjectProtocol?
  /// Oldest first. An agent may collect a recording late, but not forever.
  private static var sessions: [AgentSession] = []
  private static let maxSessions = 20
  /// What the recorder knows about the recordings of this run, by file: a later export_recording
  /// of one is given the rate it was captured at
  private(set) static var captured: [String: (fps: Double?, encoding: String?)] = [:]
  private static let defaultListLength = 20.0

  static func capture(of filePath: String, is capture: (fps: Double?, encoding: String?)) {
    captured[filePath] = capture
  }

  static var socketPath: String {
    ProcessInfo.processInfo.environment[AgentWire.socketPathVariable] ?? "\(Paths.userData)/\(AgentWire.socketFileName)"
  }

  /// Starts listening for agents. The socket is always there, also when the user turned agents
  /// off: an agent is then told so, instead of finding nothing and concluding that reKap is not running.
  static func start() {
    do {
      try FileManager.default.createDirectory(atPath: Paths.userData, withIntermediateDirectories: true)
      server = try AgentSocketServer(path: socketPath) { line in await Agent.answer(line) }

      // Turned off while an agent records: that recording ends there. It is kept, for when agents are let in again.
      observer = NotificationCenter.default.addObserver(forName: .settingChanged, object: nil, queue: .main) { notification in
        guard notification.object as? String == "allowAgents" else { return }

        Task { @MainActor in
          if !Settings.bool("allowAgents"), let session = activeSession { await end(session, .user) }
        }
      }
    } catch {
      // reKap works without it
      logWarning("Could not listen for agents: \(error.localizedDescription)")
    }
  }

  static func stop() {
    observer.map(NotificationCenter.default.removeObserver)
    observer = nil
    server?.close()
    server = nil
  }

  /// Answers one line of the socket. It never throws: whatever goes wrong is in the response.
  static func answer(_ line: String) async -> String {
    do {
      let request = try AgentWire.parse(line, isEnabled: Settings.bool("allowAgents"))
      return AgentWire.response(id: request.id, result: try await handle(request.method, request.params))
    } catch {
      return AgentWire.response(id: AgentWire.id(of: line), error: AgentError(error))
    }
  }

  private static func handle(_ method: AgentMethod, _ params: JSON) async throws -> JSON {
    switch method {
    case .listTargets: try await targets().json
    case .startRecording: try await startRecording(params)
    case .stopRecording: try await stopRecording(params)
    case .record: try await record(params)
    case .recordingStatus: await status()
    case .pauseRecording: try await whileRecording { await Recorder.pause() }
    case .resumeRecording: try await whileRecording { await Recorder.resume() }
    case .exportRecording: try await AgentExport.run(AgentExport.Request(params, inputPath: asString(params["input"])))
    case .listRecordings: listRecordings(limit: asNumber(params["limit"], defaultListLength))
    case .forgetRecordings: try forgetRecordings(path: params["path"]?.string, missing: asBoolean(params["missing"]))
    }
  }

  // MARK: Targets

  /// The displays and the windows that can be recorded right now. The bounds are global points
  /// with a top-left origin; the id of a display is its `CGDirectDisplayID`: what the recording helper takes.
  private static func targets() async throws -> AgentTargets {
    do {
      async let displays = Helper.runJson(["displays"])
      async let windows = Helper.runJson(["windows"])

      return AgentTargets(
        displays: asList(JSON(any: try await displays)["displays"]), windows: asList(JSON(any: try await windows)["windows"]),
        ownPid: Double(ProcessInfo.processInfo.processIdentifier))
    } catch {
      throw AgentError(.internal, "Could not list the displays and windows: \(error.localizedDescription)")
    }
  }

  // MARK: Recording

  private static var activeSession: AgentSession? { sessions.first { !$0.hasEnded } }

  private static func toAgentError(_ error: Error?, fallback: String) -> AgentError {
    guard let error else { return AgentError(.recordingFailed, fallback) }
    if let error = error as? AgentError { return error }

    let codes: [String: AgentError.Code] = [
      "screen-permission": .screenPermission, "microphone-permission": .microphonePermission, "not-found": .notFound,
    ]

    return AgentError((error as? HelperError).flatMap { codes[$0.code] } ?? .recordingFailed, error.localizedDescription)
  }

  private static func describe(_ session: AgentSession) -> JSON {
    let options = session.started?.options ?? [:]
    var recording = JSONObject()
    recording["id"] = .string(session.id)
    recording["state"] = Recorder.state == .paused ? "paused" : "recording"
    recording["target"] = session.target?.json
    recording["startedAt"] = .string(ISO8601DateFormatter().string(from: session.startedAt))
    // Recorded seconds so far, pauses left out
    recording["duration"] = .number((Recorder.duration / 10).rounded() / 100)
    recording["width"] = .number(session.started?.width ?? 0)
    recording["height"] = .number(session.started?.height ?? 0)
    recording["fps"] = .number(number(options["fps"]) ?? 0)
    recording["systemAudio"] = .bool(options["recordSystemAudio"] as? Bool ?? false)
    recording["microphone"] = .bool(session.started?.microphone ?? false)
    if let maxDuration = session.maxDuration { recording["maxDuration"] = .number(maxDuration) }
    return .object(recording)
  }

  private static func assertIdle() throws {
    guard Recorder.state != .idle else { return }

    throw AgentError(
      .busy, activeSession.map { "The recording \($0.id) is still running" } ?? "The user is recording with reKap right now")
  }

  /// Whether to record the microphone: when asked to, or else when the user records with it.
  /// Agents are answered with an error, in place of the dialogs the user gets.
  private static func resolveMicrophone(_ requested: Bool?) async throws -> Bool {
    guard requested ?? Settings.bool("recordAudio") else { return false }
    if await Permissions.ensureMicrophone(fallback: { false }) { return true }
    if requested == true { throw AgentError(.microphonePermission, "reKap is not allowed to use the microphone") }
    return false
  }

  private static func end(_ session: AgentSession, _ stoppedBy: AgentSession.StoppedBy) async {
    // The recorder may be recording something else by now
    guard !session.hasEnded else { return }
    session.stoppedBy = session.stoppedBy ?? stoppedBy
    await Recorder.stop()
  }

  private static func startRecording(_ params: JSON) async throws -> JSON {
    try assertIdle()

    // Shows the prompt of the system the first time, which is the user's to answer
    guard await Permissions.requestScreenCapture() else {
      throw AgentError(.screenPermission, "reKap is not allowed to record the screen")
    }

    let microphone = try await resolveMicrophone(params["microphone"]?.bool)
    let (target, source) = try await targets().resolve(params["target"] ?? .null)

    // Again, now that nothing is awaited between this and the recorder taking the recording
    try assertIdle()

    var capture: [String: Any] = ["microphone": microphone]
    for key in ["fps", "showCursor", "highlightClicks", "systemAudio"] { capture[key] = params[key]?.any }

    var request: [String: Any] = ["displayId": source.displayId, "cropperBounds": source.bounds.json.any]
    if let windowId = source.windowId { request["windowId"] = windowId }

    let session = AgentSession()
    session.target = target
    session.maxDuration = params["maxDuration"]?.number

    // Known from here on: whoever asks while it starts is told about this recording
    sessions = Array((sessions + [session]).suffix(maxSessions))

    guard let started = await Recorder.start(request, headless: Recorder.Headless(capture: capture, onEnd: session.end)) else {
      sessions.removeAll { $0 === session }
      // Taken between the check and the start, or it did not start: the recorder said why
      guard let outcome = session.outcome else { throw AgentError(.busy, "reKap started recording something else just now") }
      throw toAgentError(outcome.error, fallback: "The recording did not start")
    }

    session.started = started

    if let maxDuration = session.maxDuration, !session.hasEnded {
      session.timer = Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(maxDuration * 1_000_000_000))
        if !Task.isCancelled { await end(session, .maxDuration) }
      }
    }

    return describe(session)
  }

  private static func finish(_ session: AgentSession, _ output: JSON) async throws -> JSON {
    await end(session, .request)
    let outcome = await session.ended()

    guard let filePath = outcome.filePath else { throw toAgentError(outcome.error, fallback: "Nothing was recorded") }

    captured[filePath] = (number(outcome.options["fps"]), outcome.options["videoCodec"] as? String)
    let request = AgentExport.Request(output, inputPath: filePath)

    var result = try await AgentExport.run(request).object ?? JSONObject()
    result["id"] = .string(session.id)
    result["target"] = session.target?.json
    // Not by us: from the menu bar, or the window or display went away
    result["stoppedBy"] = .string((session.stoppedBy ?? .user).rawValue)

    // What was recorded until then is in the file
    if let error = outcome.error {
      result["warnings"] = .array(
        asList(result["warnings"]) + [.string("The recording ended early: \(toAgentError(error, fallback: "").message)")])
    }

    return .object(result)
  }

  private static func stopRecording(_ params: JSON) async throws -> JSON {
    let id = params["id"]?.string

    guard let session = id.map({ id in sessions.first { $0.id == id } }) ?? sessions.last else {
      throw AgentError(
        .notRecording, id.map { "There is no recording with the id \($0)" } ?? "No recording was started",
        hint: id == nil ? nil : "Leave `id` out for the most recent recording. recording_status has the `id` of the one that is running.")
    }

    // Still starting: there is nothing to stop yet
    while session.started == nil, !session.hasEnded, sessions.contains(where: { $0 === session }) {
      try? await Task.sleep(nanoseconds: 20_000_000)
    }

    guard session.started != nil || session.hasEnded else { throw AgentError(.notRecording, "The recording did not start") }

    var output = params.object ?? JSONObject()
    output["id"] = nil
    let options = JSON.object(output).stringified()

    // Asked again the same way, or without saying how: the file there is. Asked for another
    // format, size or place: the recording is saved again that way.
    let previous = session.result.flatMap { output.keys.isEmpty || session.resultOptions == options ? $0 : nil }
    let result = previous ?? Task { @MainActor in try await finish(session, .object(output)) }
    session.result = result
    if previous == nil { session.resultOptions = options }

    do {
      return try await result.value
    } catch {
      // The recording is still there: the next call tries again, with other options for example
      if session.result == result { session.result = nil }
      throw error
    }
  }

  private static func record(_ params: JSON) async throws -> JSON {
    let outputKeys = ["format", "output", "maxWidth", "maxBytes", "mute", "previewFrames"]
    var start = JSONObject()
    var output = JSONObject()

    for (key, value) in (params.object ?? JSONObject()).pairs where key != "duration" {
      if outputKeys.contains(key) { output[key] = value } else { start[key] = value }
    }

    // The recording ends by itself: also when whoever asked for it is gone by then
    start["maxDuration"] = params["duration"]
    let id = asString(try await startRecording(.object(start))["id"])
    _ = await sessions.first { $0.id == id }?.ended()

    output["id"] = .string(id)
    var result = try await stopRecording(.object(output)).object ?? JSONObject()
    // It ran for as long as was asked: `max-duration` is what start_recording calls that
    if result["stoppedBy"] == "max-duration" { result["stoppedBy"] = "duration" }
    return .object(result)
  }

  private static func whileRecording(_ action: () async -> Void) async throws -> JSON {
    guard let session = activeSession else { throw AgentError(.notRecording, "No recording is running") }
    await action()
    return describe(session)
  }

  private static func status() async -> JSON {
    let recording = activeSession.map(describe)
    var status = JSONObject()
    status["version"] = .string(App.version)
    // `in-use`: the user is recording by hand
    status["state"] = recording?["state"] ?? (Recorder.state == .idle ? "idle" : "in-use")
    status["screenRecordingPermission"] = .bool(await Permissions.hasScreenCaptureAccess())
    status["recording"] = recording
    return .object(status)
  }

  // MARK: The video history

  /// Takes videos off the list. Their files are not touched: an agent that wants one gone deletes it itself.
  private static func forgetRecordings(path: String?, missing: Bool) throws -> JSON {
    guard path != nil || missing else {
      throw AgentError(
        .invalidParams, "forget_recordings: give the `path` of a video, or `missing` for every video whose file is gone",
        hint: AgentMethod.forgetRecordings.parameterSummary)
    }

    let forgotten = asList(JSON(any: History.state())).filter { video in
      (path != nil && (video["filePath"]?.string == path || video["location"]?["filePath"]?.string == path))
        || (missing && (video["location"]?["status"] == "missing" || video["location"]?["isInTrash"] == true))
    }

    if let path, forgotten.isEmpty, !missing {
      throw AgentError(.notFound, "No saved video is listed at \(path)", hint: "list_recordings has the `path` of every video reKap saved.")
    }

    for video in forgotten {
      // The core removes from the list it read last
      _ = History.state()
      _ = Core.object("history.action", ["action": "remove", "videoId": asString(video["id"]), "located": [[String: Any]]()])
    }

    if !forgotten.isEmpty { History.changed() }
    return ["removed": .number(Double(forgotten.count)), "paths": .array(forgotten.compactMap { $0["filePath"] })]
  }

  private static func listRecordings(limit: Double) -> JSON {
    let videos = asList(JSON(any: History.state())).prefix(Int(limit))

    return [
      "recordings": .array(
        videos.map { video in
          var recording = JSONObject()
          recording["path"] = video["filePath"]
          for key in ["format", "fileSize", "duration", "width", "height", "fps", "savedAt"] { recording[key] = video[key] }
          recording["duration"] = video["duration"]?.number.map { .number(($0 * 1000).rounded() / 1000) }
          // `false` when the file was moved away from `path` or deleted since
          recording["isAvailable"] = .bool(video["location"]?["status"] == "available")
          return .object(recording)
        })
    ]
  }
}

// MARK: - Exporting without the editor

/// From a recording to a file where the agent can pick it up, with the conversions the editor
/// uses and none of its windows, dialogs or plugins.
@MainActor
enum AgentExport {
  struct Request {
    var inputPath: String
    var format: String?
    var output: String?
    var maxWidth: Double?
    var maxBytes: Double?
    var mute: Bool
    var previewFrames: Int
    var fps: Double?
    /// The part to keep, in seconds
    var start: Double?
    var end: Double?
    var encoding: String?
    /// The rate it was captured at, when that is known
    var captureFps: Double?

    @MainActor
    init(_ params: JSON, inputPath: String) {
      self.inputPath = inputPath
      format = params["format"]?.string
      output = params["output"]?.string
      maxWidth = params["maxWidth"]?.number
      maxBytes = params["maxBytes"]?.number
      mute = asBoolean(params["mute"])
      previewFrames = Int(asNumber(params["previewFrames"], AgentOutput.defaultPreviewFrames))
      fps = params["fps"]?.number
      start = params["start"]?.number
      end = params["end"]?.number
      encoding = Agent.captured[inputPath]?.encoding
      captureFps = Agent.captured[inputPath]?.fps
    }
  }

  private static let encodings = ["avc1": "h264", "avc3": "h264", "hvc1": "hevc", "hev1": "hevc"]

  private static func probe(_ inputPath: String) async throws -> [String: Any] {
    guard inputPath.hasPrefix("/") else { throw AgentError(.invalidParams, "“\(inputPath)” is not an absolute path") }

    do {
      let info = try await Helper.runJson(["probe", inputPath])

      guard info["hasVideo"] as? Bool == true, (number(info["duration"]) ?? 0) > 0 else {
        throw AgentError(.exportFailed, "There is no video in \(inputPath)")
      }

      return info
    } catch let error as AgentError {
      throw error
    } catch {
      var isDirectory: ObjCBool = false

      // The file is there: what is wrong is what it is
      if FileManager.default.fileExists(atPath: inputPath, isDirectory: &isDirectory) {
        throw AgentError(
          .exportFailed,
          isDirectory.boolValue ? "\(inputPath) is a folder, not a video" : "\(inputPath) is not a video reKap can read",
          hint: "This takes an mp4 or mov file, such as the `sourcePath` of a recording. A webm, gif or apng cannot be converted again: export from the `sourcePath` it was made from.")
      }

      // The helper names the file when that is what is wrong
      let reason = error.localizedDescription

      throw AgentError(
        .notFound, reason.contains(inputPath) ? "Could not read a video: \(reason)" : "Could not read a video from \(inputPath): \(reason)",
        hint: "This takes the `sourcePath` of a recording, or another mp4 or mov file. A recording is deleted when reKap quits.")
    }
  }

  private static func fileSize(_ path: String) -> Double {
    ((try? FileManager.default.attributesOfItem(atPath: path))?[.size] as? NSNumber)?.doubleValue ?? 0
  }

  /// A conversion writes into a directory of its own
  private static func discard(_ filePath: String) {
    try? FileManager.default.removeItem(atPath: (filePath as NSString).deletingLastPathComponent)
  }

  private static func previewFrames(_ inputPath: String, start: Double, end: Double, count: Int) async -> [JSON] {
    guard count > 0 else { return [] }
    let directory = Temporary.directory()
    var frames: [JSON] = []

    for (index, time) in AgentOutput.frameTimes(start: start, end: end, count: count).enumerated() {
      let framePath = "\(directory)/frame-\(index + 1).jpg"

      do {
        let frame = try await Helper.runJson([
          "thumbnail", inputPath, "--out", framePath, "--time", String(time), "--max-size", String(AgentOutput.previewFrameSize),
        ])

        frames.append(["path": .string(framePath), "time": .number((max((number(frame["time"]) ?? time) - start, 0) * 100).rounded() / 100)])
      } catch {
        // The video is what was asked for: it is returned without this picture
        logWarning("Could not create a preview frame: \(error.localizedDescription)")
      }
    }

    return frames
  }

  /// The export that was asked for last: the next one starts when it is done
  private static var last: Task<Void, Never>?

  /// Saves the video at `inputPath` in the format, size and place that were asked for, and adds
  /// it to the video history. Throws an `AgentError`.
  ///
  /// One at a time: two exports of the same video the same way share one conversion, and the
  /// first to finish would clear it away under the other.
  static func run(_ request: Request) async throws -> JSON {
    let previous = last
    let export = Task { @MainActor in
      await previous?.value
      return try await convert(request)
    }

    last = Task { @MainActor in _ = try? await export.value }
    return try await export.value
  }

  private static func convert(_ request: Request) async throws -> JSON {
    let info = try await probe(request.inputPath)
    let sourceDuration = number(info["duration"]) ?? 0
    let source = VideoSize(width: number(info["width"]) ?? 0, height: number(info["height"]) ?? 0)
    let format = AgentOutput.format(request.format, output: request.output)
    let (start, end) = try AgentOutput.part(start: request.start, end: request.end, duration: sourceDuration)
    let fps = AgentOutput.fps(requested: request.fps, captured: request.captureFps, probed: number(info["fps"]) ?? 30, format: format)
    let isTrimmed = start > 0 || end < sourceDuration
    let title = Core.string("names.timestamped", ["title": "reKapture"])

    let destination = try AgentOutput.destination(
      output: request.output, title: title, format: format, defaultDirectory: Settings.string("rekapturesDir"), home: NSHomeDirectory())

    let video = Video(
      filePath: request.inputPath, title: title, fps: Int(fps), encoding: encodings[info["codec"] as? String ?? ""] ?? request.encoding ?? "h264")

    let convert = { (size: VideoSize) async throws -> String in
      let options: [String: Any] = [
        // Otherwise the video is exported whole, at the size it has
        "shouldCrop": isTrimmed || size != source,
        "startTime": start, "endTime": end, "width": size.width, "height": size.height, "fps": fps, "shouldMute": request.mute,
      ]

      return try await Conversion.getOrCreate(video, format, options).filePath(waiter: UUID().uuidString) { _, _ in }
    }

    var size = AgentOutput.fit(source, maxWidth: request.maxWidth)
    var converted = ""
    var convertedSize = 0.0

    do {
      // Converts until the file is small enough, or cannot usefully get any smaller
      for attempt in 1...AgentOutput.maxConversions {
        converted = try await convert(size)
        convertedSize = fileSize(converted)

        guard let maxBytes = request.maxBytes, convertedSize > maxBytes, attempt < AgentOutput.maxConversions,
          let smaller = AgentOutput.shrink(size, excess: convertedSize / maxBytes)
        else { break }

        discard(converted)
        size = smaller
      }
    } catch {
      // Without everything the converter printed on its way there
      let reason = error.localizedDescription.components(separatedBy: "\n").first ?? ""
      throw AgentError(.exportFailed, "Could not convert the video to \(format): \(reason)")
    }

    do {
      // A clone where the file system has them: the copy is instant and takes no space
      try? FileManager.default.removeItem(atPath: destination)
      try FileManager.default.copyItem(atPath: converted, toPath: destination)
    } catch {
      discard(converted)
      throw AgentError(.exportFailed, "Could not write \(destination): \(error.localizedDescription)")
    }

    discard(converted)

    // An export of a recording is asked to be exported again as readily as the recording itself
    if let capture = Agent.captured[request.inputPath] { Agent.capture(of: destination, is: capture) }

    // What the file itself says, where it can be read: a conversion can end on a longer last frame
    let written = try? await Helper.runJson(["probe", destination])
    let duration = (written.flatMap { number($0["duration"]) }).flatMap { $0 > 0 ? $0 : nil } ?? end - start
    async let frames = previewFrames(request.inputPath, start: start, end: end, count: request.previewFrames)

    await History.add(
      filePath: destination, format: format, width: size.width, height: size.height, fps: fps, duration: duration,
      source: (request.inputPath, start))

    let isTooBig = request.maxBytes.map { convertedSize > $0 } ?? false

    return [
      "path": .string(destination),
      "format": .string(format),
      "fileSize": .number(convertedSize),
      "duration": .number((duration * 1000).rounded() / 1000),
      "width": .number(size.width),
      "height": .number(size.height),
      "fps": .number(fps),
      "hasAudio": .bool(info["hasAudio"] as? Bool == true && !request.mute && !AgentOutput.isAnimation(format)),
      // The video this was made from: what export_recording takes. A recording is kept until reKap quits.
      "sourcePath": .string(request.inputPath),
      "previewFrames": .array(await frames),
      // What did not go as asked
      "warnings": isTooBig
        ? [.string(AgentOutput.tooBigWarning(fileSize: convertedSize, maxBytes: request.maxBytes ?? 0, width: size.width))] : [],
    ]
  }
}
