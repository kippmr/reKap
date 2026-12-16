// Recording for agents: what an agent can ask reKap to do. This one table is the contract of all
// three ways in: the socket the app listens on, the `rekap` command and its MCP server. The app
// validates requests against it, the MCP server serves it as its tools, and the command derives
// its options and its help from it. See docs/agents.md.
import Foundation

// MARK: - Schemas

/// A JSON Schema, as far as reKap needs one. One schema does three jobs: it validates a request,
/// it is the `inputSchema` of an MCP tool and it names the options of a command.
public struct Schema: Sendable {
  public enum Kind: String, Sendable { case string, number, integer, boolean, object }

  public let kind: Kind
  public var description = ""
  public var values: [String] = []
  public var minimum: Double?
  public var maximum: Double?
  /// In the order they are listed in
  public var properties: [(name: String, schema: Schema)] = []
  public var required: [String] = []

  public static func string(_ description: String) -> Schema { Schema(kind: .string, description: description) }
  public static func boolean(_ description: String) -> Schema { Schema(kind: .boolean, description: description) }

  public static func number(_ description: String, minimum: Double? = nil, maximum: Double? = nil) -> Schema {
    Schema(kind: .number, description: description, minimum: minimum, maximum: maximum)
  }

  public static func integer(_ description: String, minimum: Double? = nil, maximum: Double? = nil) -> Schema {
    Schema(kind: .integer, description: description, minimum: minimum, maximum: maximum)
  }

  public static func oneOf(_ values: [String], _ description: String) -> Schema {
    Schema(kind: .string, description: description, values: values)
  }

  /// An object with exactly these properties: anything else is refused, so a misspelled option
  /// is an error instead of being ignored.
  public static func object(
    _ description: String = "", required: [(String, Schema)] = [], optional: [(String, Schema)] = []
  ) -> Schema {
    Schema(
      kind: .object, description: description, properties: (required + optional).map { (name: $0.0, schema: $0.1) },
      required: required.map(\.0))
  }

  public func property(_ name: String) -> Schema? { properties.first { $0.name == name }?.schema }

  public var json: JSON {
    var schema = JSONObject()
    schema["type"] = .string(kind.rawValue)
    if !description.isEmpty { schema["description"] = .string(description) }
    if !values.isEmpty { schema["enum"] = .array(values.map { .string($0) }) }
    if let minimum { schema["minimum"] = .number(minimum) }
    if let maximum { schema["maximum"] = .number(maximum) }

    if kind == .object {
      schema["properties"] = .object(JSONObject(properties.map { ($0.name, $0.schema.json) }))
      schema["required"] = .array(required.map { .string($0) })
      schema["additionalProperties"] = false
    }

    return .object(schema)
  }

  /// What is wrong with `value`, in words an agent can act on: which parameter, and what it may be
  public func problems(in value: JSON, at path: String = "params") -> [String] {
    switch kind {
    case .string:
      guard let text = value.string else { return ["\(path) must be string"] }
      return values.isEmpty || values.contains(text) ? [] : ["\(path) must be one of: \(values.joined(separator: ", "))"]
    case .boolean:
      return value.bool == nil ? ["\(path) must be boolean"] : []
    case .number, .integer:
      guard let number = value.number, kind == .number || number == number.rounded() else { return ["\(path) must be \(kind.rawValue)"] }
      if let minimum, number < minimum { return ["\(path) must be >= \(jsString(minimum))"] }
      if let maximum, number > maximum { return ["\(path) must be <= \(jsString(maximum))"] }
      return []
    case .object:
      guard let object = value.object else { return ["\(path) must be object"] }
      let names = properties.map(\.name)
      let takes = path == "params" && !names.isEmpty ? ", it takes: \(names.joined(separator: ", "))" : ""

      return required.filter { !object.has($0) }.map { "\(path).\($0) is required" }
        + object.keys.filter { !names.contains($0) }.map { "\(path) has no “\($0)”\(takes)" }
        + properties.flatMap { property in object[property.name].map { property.schema.problems(in: $0, at: "\(path).\(property.name)") } ?? [] }
    }
  }
}

// MARK: - Errors

/// Every way a request can fail. The code is stable; the hint says what to do about it and is written for the agent.
public struct AgentError: LocalizedError, Equatable, Sendable {
  public enum Code: String, CaseIterable, Sendable {
    case invalidRequest = "invalid-request"
    case invalidParams = "invalid-params"
    case unknownMethod = "unknown-method"
    case agentsDisabled = "agents-disabled"
    case notRunning = "not-running"
    case busy
    case notRecording = "not-recording"
    case notFound = "not-found"
    case screenPermission = "screen-permission"
    case microphonePermission = "microphone-permission"
    case recordingFailed = "recording-failed"
    case exportFailed = "export-failed"
    case `internal`

    var hint: String? {
      switch self {
      case .agentsDisabled: "The user turned off control by agents. Ask them to turn on “Let agents record” in the reKap preferences."
      case .notRunning: "reKap is not running and could not be started. Ask the user to open reKap."
      case .busy: "Only one recording runs at a time. Call stop_recording first, or wait until recording_status reports idle."
      case .notRecording: "Nothing is being recorded: start_recording starts a recording, recording_status says what is running."
      case .notFound: "Call list_targets to see the displays and windows that can be recorded."
      case .screenPermission:
        "reKap is not allowed to record the screen. Ask the user to allow reKap under System Settings > Privacy & Security > Screen & System Audio Recording, then to open reKap again. Trying again before that will fail the same way."
      case .microphonePermission:
        "reKap is not allowed to use the microphone. Ask the user to allow reKap under System Settings > Privacy & Security > Microphone, or record with `microphone: false`."
      default: nil
      }
    }
  }

  public let code: Code
  public let message: String
  public let hint: String?

  public init(_ code: Code, _ message: String, hint: String? = nil) {
    self.code = code
    self.message = message
    self.hint = hint ?? code.hint
  }

  /// Whatever went wrong, as an error an agent can be answered with
  public init(_ error: Error, as code: Code = .internal) {
    self = (error as? AgentError) ?? AgentError(code, error.localizedDescription)
  }

  /// The error another reKap answered with
  public init(payload: JSON) {
    code = Code(rawValue: asString(payload["code"])) ?? .internal
    message = asString(payload["message"], "reKap answered with an error")
    hint = payload["hint"]?.string
  }

  public var errorDescription: String? { message }

  public var payload: JSON {
    var payload = JSONObject()
    payload["code"] = .string(code.rawValue)
    payload["message"] = .string(message)
    if let hint { payload["hint"] = .string(hint) }
    return .object(payload)
  }
}

// MARK: - Methods

public enum AgentMethod: String, CaseIterable, Sendable {
  case listTargets = "list_targets"
  case startRecording = "start_recording"
  case stopRecording = "stop_recording"
  case record
  case recordingStatus = "recording_status"
  case pauseRecording = "pause_recording"
  case resumeRecording = "resume_recording"
  case exportRecording = "export_recording"
  case listRecordings = "list_recordings"
  case forgetRecordings = "forget_recordings"

  public static let formats = ["gif", "mp4", "webm", "apng", "av1", "hevc"]
  public static let defaultFormat = "webm"

  private static let rectangle = Schema.object(
    "region: the rectangle to record, in points from the top-left corner of the display. The video is in pixels: twice as many on a Retina display",
    required: [
      ("x", .number("Left edge")), ("y", .number("Top edge")), ("width", .number("Width", minimum: 2)),
      ("height", .number("Height", minimum: 2)),
    ])

  private static let target = Schema.object(
    "What to record",
    required: [
      (
        "type",
        .oneOf(
          ["display", "region", "window"],
          "display: a whole display. region: a rectangle of a display. window: one window, which is followed when it moves and recorded even when other windows cover it"
        )
      )
    ],
    optional: [
      ("displayId", .integer("display, region: `displayId` from list_targets. Defaults to the main display")),
      ("region", rectangle),
      ("windowId", .integer("window: `windowId` from list_targets, when `app` and `title` cannot tell two windows apart")),
      ("app", .string("window: application name or bundle identifier, for example \"Safari\". Its frontmost window is recorded")),
      ("title", .string("window: text the window title has to contain, to pick one of several windows")),
    ])

  /// How the screen is captured. Whatever is left out follows the settings the user chose in reKap.
  private static let capture: [(String, Schema)] = [
    ("fps", .integer("Frames per second, at most the refresh rate of the display", minimum: 1, maximum: 240)),
    ("showCursor", .boolean("Whether the mouse cursor is in the recording")),
    ("highlightClicks", .boolean("Whether clicks are highlighted")),
    ("systemAudio", .boolean("Record the sound of the computer")),
    ("microphone", .boolean("Record the microphone")),
  ]

  /// What file a recording becomes
  private static let output: [(String, Schema)] = [
    (
      "format",
      .oneOf(
        formats,
        "File format. webm (the default) is the smallest. mp4 is ready at once, without re-encoding. gif and apng have no sound and default to 15 fps. Taken from the extension of `output` when left out"
      )
    ),
    (
      "output",
      .string("Absolute path of the file to write, or of a directory to save it in. Defaults to the folder the user saves their recordings to")
    ),
    ("maxWidth", .integer("Scale the video down to at most this many pixels wide", minimum: 16)),
    (
      "maxBytes",
      .integer("Size limit of the file in bytes, for example 10000000 for a 10 MB upload limit: the video is scaled down until it fits", minimum: 1)
    ),
    ("mute", .boolean("Leave the sound out of the file")),
    (
      "previewFrames",
      .integer(
        "How many still pictures of the recording to return, spread evenly over it, so you can look at what was recorded. Default 3, 0 for none",
        minimum: 0, maximum: 12)
    ),
  ]

  /// The name of the `rekap` subcommand
  public var command: String {
    switch self {
    case .listTargets: "targets"
    case .startRecording: "start"
    case .stopRecording: "stop"
    case .record: "record"
    case .recordingStatus: "status"
    case .pauseRecording: "pause"
    case .resumeRecording: "resume"
    case .exportRecording: "export"
    case .listRecordings: "list"
    case .forgetRecordings: "forget"
    }
  }

  /// What the tool does and when to use it: this is what an agent chooses a tool by
  public var description: String {
    switch self {
    case .listTargets:
      "List what can be recorded: the displays and the windows that are open, front to back. Only needed to find a `displayId`, a `windowId` or the size of something: a window can be recorded by application name without it."
    case .startRecording:
      "Start recording a display, a region of one or a window, and return at once. Use this to record while you do something else, such as driving the application being recorded, then call stop_recording to get the file. Only one recording runs at a time."
    case .stopRecording:
      "Stop the recording and save it as a video file. Returns the absolute path of the file, ready to upload or attach, with its size, duration and dimensions, and still pictures to check it by. Also collects a recording that already ended by itself (`maxDuration`, or stopped by the user). Calling it again returns the same file; called again with another format, size or `output`, it saves the recording again that way."
    case .record:
      "Record for a fixed number of seconds and return the saved video file: start_recording, a wait and stop_recording in one call. The call takes as long as the recording plus the encoding, so for more than about 30 seconds use start_recording and stop_recording."
    case .recordingStatus:
      "Whether something is being recorded, for how long and of what, and whether reKap is allowed to record the screen."
    case .pauseRecording: "Pause the recording. The time until resume_recording is left out of the video without leaving a gap."
    case .resumeRecording: "Continue a paused recording."
    case .exportRecording:
      "Save a video that already exists (the `sourcePath` of a recording, or any mp4 or mov file) in another format or size, or cut down to a part of it."
    case .listRecordings: "The videos reKap saved earlier, newest first, with where each file is now."
    case .forgetRecordings:
      "Remove videos from the list reKap keeps of what it saved: the one saved at `path`, or with `missing` every one whose file is gone. The files themselves are never deleted. Use this to clean up after recordings that were only a test."
    }
  }

  public var params: Schema {
    switch self {
    case .listTargets, .recordingStatus, .pauseRecording, .resumeRecording: .object()
    case .startRecording:
      .object(
        required: [("target", AgentMethod.target)],
        optional: AgentMethod.capture + [
          ("maxDuration", .number("Stop by itself after this many seconds. Without it the recording runs until stop_recording", minimum: 0.5))
        ])
    case .stopRecording:
      .object(
        optional: [("id", .string("`id` of the recording, from start_recording. Defaults to the most recent one"))] + AgentMethod.output)
    case .record:
      .object(
        required: [("target", AgentMethod.target), ("duration", .number("How long to record, in seconds", minimum: 0.5))],
        optional: AgentMethod.capture + AgentMethod.output)
    case .exportRecording:
      .object(
        required: [("input", .string("Absolute path of the video to convert"))],
        optional: AgentMethod.output + [
          ("fps", .integer("Frames per second, at most those of the video", minimum: 1, maximum: 240)),
          ("start", .number("Where the part to keep starts, in seconds", minimum: 0)),
          ("end", .number("Where the part to keep ends, in seconds", minimum: 0)),
        ])
    case .listRecordings: .object(optional: [("limit", .integer("How many to return. Default 20", minimum: 1, maximum: 500))])
    case .forgetRecordings:
      .object(
        optional: [
          ("path", .string("Absolute path the video was saved at: `path` from list_recordings")),
          ("missing", .boolean("Remove every video whose file is in the Trash, was deleted or cannot be found any more")),
        ])
    }
  }

  /// The parameter the first argument of the command stands for
  public var positional: String? {
    switch self {
    case .exportRecording: "input"
    case .forgetRecordings: "path"
    default: nil
    }
  }

  /// What the method takes, for whoever got it wrong
  public var parameterSummary: String {
    let schema = params
    guard !schema.properties.isEmpty else { return "\(rawValue) takes no parameters." }
    let names = schema.properties.map { schema.required.contains($0.name) ? "\($0.name) (required)" : $0.name }
    return "\(rawValue) takes: \(names.joined(separator: ", "))."
  }

  /// The tools that change nothing
  public var isReadOnly: Bool { [.listTargets, .recordingStatus, .listRecordings].contains(self) }

  public static var names: [String] { allCases.map(\.rawValue) }

  /// Throws an `invalid-params` error that says what is wrong with `params`, unless they are what the method takes
  public func check(_ params: JSON) throws {
    let problems = self.params.problems(in: params)
    if !problems.isEmpty { throw AgentError(.invalidParams, "\(rawValue): \(problems.joined(separator: "; "))", hint: parameterSummary) }
  }
}

// MARK: - The wire

/// One JSON object per line, each request answered by the response with its `id`:
/// `{"id": 1, "method": "record", "params": {…}}` → `{"id": 1, "result": {…}}` or `{"id": 1, "error": {"code", "message", "hint"}}`
public enum AgentWire {
  public static let socketFileName = "agent.sock"
  /// Overrides where the socket is, for both the app and the command
  public static let socketPathVariable = "REKAP_AGENT_SOCKET"
  /// Everything a request can be is small. A line this long is not one of ours.
  public static let maxLineLength = 1024 * 1024

  public struct Request: Sendable {
    public let id: Double
    public let method: AgentMethod
    public let params: JSON
  }

  public static func request(_ method: AgentMethod, _ params: JSON, id: Double = 1) -> String {
    (["id": .number(id), "method": .string(method.rawValue), "params": params] as JSON).stringified()
  }

  public static func response(id: Double?, result: JSON) -> String {
    (["id": id.map { .number($0) } ?? .null, "result": result] as JSON).stringified()
  }

  public static func response(id: Double?, error: AgentError) -> String {
    (["id": id.map { .number($0) } ?? .null, "error": error.payload] as JSON).stringified()
  }

  /// The id of the request on `line`, when it is one
  public static func id(of line: String) -> Double? {
    (try? JSON(parsing: line))?["id"]?.number
  }

  /// The request on `line`, once it has the shape its method's schema describes: nothing an agent
  /// sends is acted on before that. `isEnabled` is asked for every request: the user can turn
  /// agents off while the app runs.
  public static func parse(_ line: String, isEnabled: Bool) throws -> Request {
    guard let request = try? JSON(parsing: line), request.object != nil, let id = request["id"]?.number, let name = request["method"]?.string
    else {
      throw AgentError(.invalidRequest, "A request is one line of JSON: {\"id\": 1, \"method\": \"…\", \"params\": {…}}")
    }

    guard let method = AgentMethod(rawValue: name) else {
      throw AgentError(.unknownMethod, "There is no method “\(name)”. There are: \(AgentMethod.names.joined(separator: ", "))")
    }

    guard isEnabled else { throw AgentError(.agentsDisabled, "reKap is set not to let agents record") }

    let params = request["params"] ?? .object(JSONObject())
    try method.check(params)
    return Request(id: id, method: method, params: params)
  }

  /// What a response line holds: the result, or the error it was answered with
  public static func result(of line: String) throws -> JSON {
    guard let response = try? JSON(parsing: line), response.object != nil else {
      throw AgentError(.internal, "reKap answered with something that is not a response")
    }

    if let error = response["error"] { throw AgentError(payload: error) }
    return response["result"] ?? .null
  }
}
