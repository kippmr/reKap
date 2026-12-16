// Recording for agents: the contract, what a target resolves to, the decisions about the output
// file, the `rekap` command line, the MCP server and the socket.
import Foundation
import Testing

@testable import ReKapCore

private let displays = [
  AgentDisplay(displayId: 1, name: "Built-in", isMain: true, bounds: AgentRect(x: 0, y: 0, width: 1440, height: 900)),
  AgentDisplay(displayId: 2, name: "External", bounds: AgentRect(x: 1440, y: 0, width: 1920, height: 1080), scale: 1),
]

private let windows = [
  AgentWindow(windowId: 10, app: "Xcode", bundleId: "com.apple.dt.Xcode", title: "reKap", bounds: AgentRect(x: 100, y: 50, width: 800, height: 600), displayId: 1),
  AgentWindow(windowId: 11, app: "Safari", bundleId: "com.apple.Safari", title: "Checkout", bounds: AgentRect(x: 1500, y: 100, width: 1000, height: 700), displayId: 2),
  AgentWindow(windowId: 12, app: "Safari", bundleId: "com.apple.Safari", title: "Cart", bounds: AgentRect(x: 0, y: 0, width: 500, height: 500), displayId: 1),
  AgentWindow(windowId: 13, app: "Code", bundleId: "com.microsoft.VSCode", title: "main.swift", bounds: AgentRect(x: 0, y: 0, width: 500, height: 500), displayId: 1),
]

private let targets = AgentTargets(displays: displays, windows: windows)

private func code(_ body: () throws -> Void) -> AgentError.Code? {
  do {
    try body()
    return nil
  } catch {
    return (error as? AgentError)?.code
  }
}

// MARK: The contract

@Test func everyMethodHasACommandAndADescription() {
  #expect(AgentMethod.allCases.count == 10)
  #expect(Set(AgentMethod.allCases.map(\.command)).count == 10)
  #expect(AgentMethod.allCases.allSatisfy { !$0.description.isEmpty && $0.params.kind == .object })
}

@Test func schemasAreJsonSchema() {
  let schema = AgentMethod.record.params.json
  #expect(schema["type"] == "object")
  #expect(schema["additionalProperties"] == false)
  #expect(schema["required"] == ["target", "duration"])
  #expect(schema["properties"]?["duration"]?["minimum"] == 0.5)
  #expect(schema["properties"]?["target"]?["properties"]?["type"]?["enum"] == ["display", "region", "window"])
  #expect(schema["properties"]?["format"]?["enum"]?.array?.count == 6)
}

@Test func refusesParametersThatAreNotInTheSchema() {
  #expect(AgentMethod.record.params.problems(in: ["target": ["type": "display"], "duration": 2]) == [])

  #expect(
    AgentMethod.record.params.problems(in: ["target": ["type": "screen"], "duration": 0.1, "fromat": "gif"]) == [
      "params has no “fromat”, it takes: target, duration, fps, showCursor, highlightClicks, systemAudio, microphone, format, output, maxWidth, maxBytes, mute, previewFrames",
      "params.target.type must be one of: display, region, window",
      "params.duration must be >= 0.5",
    ])

  #expect(AgentMethod.record.params.problems(in: [:]) == ["params.target is required", "params.duration is required"])
  #expect(AgentMethod.stopRecording.params.problems(in: ["maxWidth": 100.5, "mute": "yes"]) == ["params.maxWidth must be integer", "params.mute must be boolean"])
  #expect(AgentMethod.listTargets.params.problems(in: "nope") == ["params must be object"])
  #expect(AgentMethod.startRecording.params.problems(in: ["target": ["type": "region", "region": ["x": 0, "y": 0, "width": 1, "height": 10]]]) == ["params.target.region.width must be >= 2"])
}

@Test func parsesARequestLine() throws {
  let request = try AgentWire.parse(#"{"id": 7, "method": "list_recordings", "params": {"limit": 3}}"#, isEnabled: true)
  #expect(request.id == 7)
  #expect(request.method == .listRecordings)
  #expect(request.params == ["limit": 3])
  #expect(try AgentWire.parse(#"{"id": 1, "method": "recording_status"}"#, isEnabled: true).params == [:])
}

@Test func saysWhatIsWrongWithARequest() {
  #expect(code { _ = try AgentWire.parse("not json", isEnabled: true) } == .invalidRequest)
  #expect(code { _ = try AgentWire.parse(#"{"method": "record"}"#, isEnabled: true) } == .invalidRequest)
  #expect(code { _ = try AgentWire.parse(#"{"id": 1, "method": "explode"}"#, isEnabled: true) } == .unknownMethod)
  #expect(code { _ = try AgentWire.parse(#"{"id": 1, "method": "record", "params": {}}"#, isEnabled: true) } == .invalidParams)
  #expect(code { _ = try AgentWire.parse(#"{"id": 1, "method": "recording_status"}"#, isEnabled: false) } == .agentsDisabled)
  // A method that does not exist is told so even when agents are off
  #expect(code { _ = try AgentWire.parse(#"{"id": 1, "method": "explode"}"#, isEnabled: false) } == .unknownMethod)
  #expect(AgentWire.id(of: #"{"id": 4, "method": "explode"}"#) == 4)
  #expect(AgentWire.id(of: "not json") == nil)
}

@Test func errorsCarryAHintAndSurviveTheWire() throws {
  let error = AgentError(.busy, "The recording 1234 is still running")
  #expect(error.hint?.contains("stop_recording") == true)
  #expect(AgentError(.internal, "Oops").payload == ["code": "internal", "message": "Oops"])

  let line = AgentWire.response(id: 3, error: error)
  #expect(throws: error) { try AgentWire.result(of: line) }
  #expect(try AgentWire.result(of: AgentWire.response(id: 3, result: ["a": 1])) == ["a": 1])
  #expect(AgentError(payload: ["code": "from-the-future", "message": "New"]).code == .internal)
  #expect(AgentError(CoreError("Plain")) == AgentError(.internal, "Plain"))
}

// MARK: Targets

@Test func recordsTheMainDisplayByDefault() throws {
  let (target, source) = try targets.resolve(["type": "display"])
  #expect(target == .display(displayId: 1, bounds: displays[0].bounds))
  #expect(source == RecordingSource(displayId: 1, windowId: nil, bounds: AgentRect(x: 0, y: 0, width: 1440, height: 900)))

  // A whole display is recorded whole, whatever else was sent along
  let other = try targets.resolve(["type": "display", "displayId": 2, "region": ["x": 5, "y": 5, "width": 10, "height": 10]])
  #expect(other.source.bounds == AgentRect(x: 0, y: 0, width: 1920, height: 1080))
  #expect(code { _ = try targets.resolve(["type": "display", "displayId": 9]) } == .notFound)
  #expect(code { _ = try AgentTargets(displays: [], windows: []).resolve(["type": "display"]) } == .notFound)
}

@Test func clipsARegionToItsDisplay() throws {
  let (target, source) = try targets.resolve(["type": "region", "region": ["x": 1400, "y": -10, "width": 100, "height": 110]])
  #expect(target == .region(displayId: 1, region: AgentRect(x: 1400, y: 0, width: 40, height: 100)))
  #expect(source.bounds == AgentRect(x: 1400, y: 0, width: 40, height: 100))
  #expect(code { _ = try targets.resolve(["type": "region"]) } == .invalidParams)
  #expect(code { _ = try targets.resolve(["type": "region", "region": ["x": 5000, "y": 0, "width": 100, "height": 100]]) } == .invalidParams)
}

@Test func findsAWindowByApplicationTitleOrId() throws {
  #expect(targets.window(app: "safari")?.windowId == 11)
  #expect(targets.window(app: "com.apple.Safari", title: "cart")?.windowId == 12)
  #expect(targets.window(title: "main")?.windowId == 13)
  #expect(targets.window(windowId: 12, app: "Xcode")?.windowId == 12)
  // An exact name wins over one that only contains it, however far back its window is
  #expect(targets.window(app: "Code")?.windowId == 13)
  #expect(targets.window(app: "xco")?.windowId == 10)
  #expect(targets.window(app: "Figma") == nil)
}

@Test func aWindowIsRecordedWhereItIsOnItsDisplay() throws {
  let (target, source) = try targets.resolve(["type": "window", "app": "Safari"])
  #expect(target == .window(windows[1]))
  #expect(source == RecordingSource(displayId: 2, windowId: 11, bounds: AgentRect(x: 60, y: 100, width: 1000, height: 700)))
  #expect(target.json["type"] == "window")
  #expect(target.json["app"] == "Safari")
  #expect(code { _ = try targets.resolve(["type": "window"]) } == .invalidParams)

  do {
    _ = try targets.resolve(["type": "window", "app": "Figma", "title": "Draft"])
    Issue.record("Figma is not open")
  } catch let error as AgentError {
    #expect(error.code == .notFound)
    #expect(error.message == "No open window has the application “Figma” and “Draft” in its title")
    #expect(error.hint?.contains("Xcode, Safari, Code") == true)
  }
}

@Test func readsWhatTheHelperListsWithoutItsOwnWindows() {
  let listed = AgentTargets(
    displays: [["id": 1, "name": "Built-in", "isMain": true, "bounds": ["x": 0, "y": 0, "width": 1440, "height": 900], "scale": 2]],
    windows: [
      ["windowId": 5, "pid": 42, "ownerName": "reKap Dev", "bundleId": "", "title": "", "bounds": ["x": 0, "y": 0, "width": 10, "height": 10]],
      ["windowId": 6, "pid": 7, "ownerName": "reKap", "bundleId": "", "title": "", "bounds": ["x": 0, "y": 0, "width": 10, "height": 10]],
      ["windowId": 8, "pid": 9, "ownerName": "Notes", "bundleId": "com.apple.Notes", "title": "Todo", "bounds": ["x": 10, "y": 10, "width": 300, "height": 200]],
    ], ownPid: 42)

  #expect(listed.displays == [displays[0]])
  #expect(listed.windows == [AgentWindow(windowId: 8, app: "Notes", bundleId: "com.apple.Notes", title: "Todo", bounds: AgentRect(x: 10, y: 10, width: 300, height: 200), displayId: 1)])
  #expect(listed.json["windows"]?.array?.first?["displayId"] == 1)
}

// MARK: The output file

@Test func choosesTheFormat() {
  #expect(AgentOutput.format(nil, output: nil) == "webm")
  #expect(AgentOutput.format(nil, output: "/tmp/Demo.GIF") == "gif")
  #expect(AgentOutput.format("hevc", output: "/tmp/demo.mp4") == "hevc")
  #expect(AgentOutput.format(nil, output: "/tmp/folder/") == "webm")
}

@Test func findsAFreeName() {
  let taken: Set = ["/a/Clip.webm", "/a/Clip 2.webm"]
  #expect(AgentOutput.firstFreePath("/a/Clip.webm", isTaken: taken.contains) == "/a/Clip 3.webm")
  #expect(AgentOutput.firstFreePath("/a/Other.webm", isTaken: taken.contains) == "/a/Other.webm")
}

@Test func scalesDownToAWidthOrASize() {
  let source = VideoSize(width: 1920, height: 1080)
  #expect(AgentOutput.fit(source, maxWidth: nil) == source)
  #expect(AgentOutput.fit(source, maxWidth: 4000) == source)
  #expect(AgentOutput.fit(source, maxWidth: 481) == VideoSize(width: 480, height: 270))
  #expect(AgentOutput.fit(source, maxWidth: 17).width == 16)

  // Twice too big: about 0.64 times as wide. Hopelessly too big: never below 0.4 times at once.
  #expect(AgentOutput.shrink(source, excess: 2) == VideoSize(width: 1222, height: 688))
  #expect(AgentOutput.shrink(source, excess: 100) == VideoSize(width: 768, height: 432))
  #expect(AgentOutput.shrink(VideoSize(width: 400, height: 300), excess: 100) == VideoSize(width: 320, height: 240))
  #expect(AgentOutput.shrink(VideoSize(width: 320, height: 240), excess: 2) == nil)
}

@Test func picksThePartTheFramesAndTheFrameRate() throws {
  #expect(AgentOutput.frameTimes(start: 0, end: 6, count: 3) == [1, 3, 5])
  #expect(AgentOutput.frameTimes(start: 2, end: 4, count: 1) == [3])
  #expect(AgentOutput.frameTimes(start: 0, end: 6, count: 0) == [])

  #expect(try AgentOutput.part(start: nil, end: nil, duration: 10) == (0, 10))
  #expect(try AgentOutput.part(start: 2, end: 30, duration: 10) == (2, 10))
  #expect(code { _ = try AgentOutput.part(start: 12, end: nil, duration: 10) } == .invalidParams)
  #expect(code { _ = try AgentOutput.part(start: 3, end: 3.01, duration: 10) } == .invalidParams)
  #expect(try AgentOutput.part(start: 3, end: 3.05, duration: 10) == (3, 3.05))

  #expect(AgentOutput.fps(requested: nil, captured: 60, probed: 12.4, format: "webm") == 60)
  #expect(AgentOutput.fps(requested: 120, captured: nil, probed: 29.97, format: "mp4") == 30)
  #expect(AgentOutput.fps(requested: nil, captured: 60, probed: 60, format: "gif") == 15)
  #expect(AgentOutput.fps(requested: 60, captured: 60, probed: 60, format: "gif") == 50)
  // A file of a screen that hardly changed says little about how fast it can be played
  #expect(AgentOutput.fps(requested: nil, captured: nil, probed: 1, format: "gif") == 15)
  #expect(AgentOutput.fps(requested: nil, captured: nil, probed: 1, format: "mp4") == 15)
  #expect(AgentOutput.fps(requested: 5, captured: nil, probed: 1, format: "gif") == 5)
}

@Test func decidesWhereTheFileGoes() throws {
  let scratch = NSTemporaryDirectory() + "rekap-agent-\(UUID().uuidString)"
  defer { try? FileManager.default.removeItem(atPath: scratch) }
  let destination = { (output: String?, format: String) in
    try AgentOutput.destination(output: output, title: "Clip", format: format, defaultDirectory: "\(scratch)/default", home: "\(scratch)/home")
  }

  #expect(try destination(nil, "webm") == "\(scratch)/default/Clip.webm")
  FileManager.default.createFile(atPath: "\(scratch)/default/Clip.webm", contents: nil)
  // In a directory nothing is ever replaced; a file that was asked for by name is
  #expect(try destination(nil, "webm") == "\(scratch)/default/Clip 2.webm")
  #expect(try destination("\(scratch)/default", "hevc") == "\(scratch)/default/Clip.mp4")
  #expect(try destination("\(scratch)/default/Clip.webm", "webm") == "\(scratch)/default/Clip.webm")
  #expect(try destination("\(scratch)/new/", "gif") == "\(scratch)/new/Clip.gif")
  #expect(try destination("~/out/demo.mp4", "mp4") == "\(scratch)/home/out/demo.mp4")
  #expect(FileManager.default.fileExists(atPath: "\(scratch)/home/out"))
  #expect(code { _ = try destination("relative/demo.mp4", "mp4") } == .invalidParams)
  #expect(code { _ = try destination("\(scratch)/demo.mov", "mp4") } == .invalidParams)
}

// MARK: The command

@Test func readsACommandLine() throws {
  #expect(try AgentCommand.parse([], cwd: "/work") == .help(nil))
  #expect(try AgentCommand.parse(["help", "record"], cwd: "/work") == .help(.record))
  #expect(try AgentCommand.parse(["stop", "-h"], cwd: "/work") == .help(.stopRecording))
  #expect(try AgentCommand.parse(["--version"], cwd: "/work") == .version)
  #expect(try AgentCommand.parse(["mcp"], cwd: "/work") == .mcp)
  #expect(try AgentCommand.parse(["status"], cwd: "/work") == .call(.recordingStatus, [:]))
  // The name of the method works as well as the name of the command
  #expect(try AgentCommand.parse(["list_recordings", "--limit=5"], cwd: "/work") == .call(.listRecordings, ["limit": 5]))
}

@Test func theOptionsOfACommandAreTheParametersOfItsMethod() throws {
  #expect(
    try AgentCommand.parse(["record", "--window", "Safari", "--title", "Checkout", "--duration", "10", "--no-show-cursor", "--mute", "--max-bytes", "10000000"], cwd: "/work")
      == .call(.record, ["duration": 10, "showCursor": false, "mute": true, "maxBytes": 10_000_000, "target": ["type": "window", "app": "Safari", "title": "Checkout"]]))

  #expect(
    try AgentCommand.parse(["start", "--region", "0,0,1280,720", "--display", "2"], cwd: "/work")
      == .call(.startRecording, ["target": ["type": "region", "region": ["x": 0, "y": 0, "width": 1280, "height": 720], "displayId": 2]]))

  // Without any of the target options, the main display
  #expect(try AgentCommand.parse(["start"], cwd: "/work") == .call(.startRecording, ["target": ["type": "display"]]))
  #expect(try AgentCommand.parse(["start", "--window-id", "26065"], cwd: "/work") == .call(.startRecording, ["target": ["type": "window", "windowId": 26065]]))
  #expect(AgentCommand.options(of: .record).map(\.flag).prefix(6) == ["window", "title", "window-id", "region", "display", "duration"])
  #expect(AgentCommand.options(of: .exportRecording).contains { $0.flag == "input" } == false)
}

@Test func pathsAreRelativeToWhereTheCommandRuns() throws {
  #expect(
    try AgentCommand.parse(["export", "clips/in.mp4", "--output", "../out/", "--format", "gif"], cwd: "/work/project")
      == .call(.exportRecording, ["output": "/work/out/", "format": "gif", "input": "/work/project/clips/in.mp4"]))

  #expect(try AgentCommand.parse(["stop", "--output", "/tmp/demo.mp4"], cwd: "/work") == .call(.stopRecording, ["output": "/tmp/demo.mp4"]))
  #expect(try AgentCommand.parse(["stop", "--output", "~/demo.mp4"], cwd: "/work") == .call(.stopRecording, ["output": "~/demo.mp4"]))
}

@Test func saysWhatIsWrongWithACommandLine() {
  let message = { (arguments: [String]) -> String? in
    do {
      _ = try AgentCommand.parse(arguments, cwd: "/work")
      return nil
    } catch {
      return (error as? UsageError)?.message
    }
  }

  #expect(message(["explode"]) == "Unknown command “explode”")
  #expect(message(["record", "--bogus"]) == "Unknown option “--bogus”")
  #expect(message(["record", "--duration", "long"]) == "--duration takes a number, not “long”")
  #expect(message(["record", "--duration"]) == "--duration needs a value: --duration <number>")
  #expect(message(["record", "--region", "1,2,3"]) == "--region takes four numbers, x,y,width,height, not “1,2,3”")
  #expect(message(["record", "--mute=yes"]) == "--mute does not take a value")
  #expect(message(["status", "extra"]) == "Unexpected argument “extra”")
  #expect(message(["export", "a.mp4", "b.mp4"]) == "Unexpected argument “b.mp4”")
  #expect(message(["record", "--region", "abc"]) == "--region takes four numbers, x,y,width,height, not “abc”")
  #expect(message(["record", "--region", "1,2,,4"]) == "--region takes four numbers, x,y,width,height, not “1,2,,4”")

  // What reKap would refuse is said here, about the options
  #expect(message(["record", "--region", "0,0,10,10"]) == "rekap record needs --duration <number>")
  #expect(message(["export"]) == "rekap export needs <input>: Absolute path of the video to convert")
  #expect(message(["export", "a.mp4", "--format", "avi"]) == "--format must be one of: gif, mp4, webm, apng, av1, hevc")
  #expect(message(["record", "--duration", "0.1"]) == "--duration must be >= 0.5")
  #expect(message(["start", "--region", "0,0,1,10"]) == "--region.width must be >= 2")
  #expect(message(["list", "--limit", "1.5"]) == "--limit must be integer")
  #expect(message(["forget"]) == "rekap forget needs the [path] of a video, or --missing")
  #expect(message(["forget", "--missing"]) == nil)
  #expect(message(["export", ""]) == "<input> is empty")
  #expect(message(["start", "--region", "0,0,10,10", "--window", "Safari"]) == "--region and --window do not go together: a window is recorded whole")
  #expect(message(["start", "--window-id", "4", "--region=0,0,10,10"]) == "--region and --window-id do not go together: a window is recorded whole")
  #expect(message(["start", "--window", "Safari", "--title", "Inbox"]) == nil)
  #expect(message(["stop", "--output", "/nowhere/clip.bmp"])?.hasPrefix("--output “clip.bmp” does not end in .webm, the extension of the webm format") == true)
  #expect(message(["stop", "--output", "/nowhere/clip.mp4", "--format", "gif"])?.hasPrefix("--output “clip.mp4” does not end in .gif") == true)
  #expect(message(["stop", "--output", "/nowhere/clip.mp4", "--format", "hevc"]) == nil)
  #expect(message(["stop", "--output", "/nowhere/clips/"]) == nil)
  #expect(message(["stop", "--output", "/tmp"]) == nil)
}

@Test func forgetsByAPathRelativeToWhereTheCommandRuns() throws {
  #expect(try AgentCommand.parse(["forget", "clips/a.mp4"], cwd: "/work") == .call(.forgetRecordings, ["path": "/work/clips/a.mp4"]))
  #expect(try AgentCommand.parse(["forget", "--missing"], cwd: "/work") == .call(.forgetRecordings, ["missing": true]))
}

@Test func saysItInTheWordsOfTheCommand() {
  #expect(AgentCommand.wording("Call list_targets, then start_recording or record.") == "Call `rekap targets`, then `rekap start` or record.")
  #expect(AgentCommand.wording("with `maxDuration`, or `microphone: false`") == "with `--max-duration`, or `--no-microphone`")
  #expect(AgentCommand.wording("the `id` and the `path`") == "the `id` and the `path`")

  let error = AgentCommand.wording(AgentError(.notRecording, "No recording is running"))
  #expect(error.code == .notRecording)
  #expect(error.hint == "Nothing is being recorded: `rekap start` starts a recording, `rekap status` says what is running.")

  // No help names a method where a command is typed
  let help = ([AgentCommand.help()] + AgentMethod.allCases.map { AgentCommand.help($0) }).joined()
  #expect(AgentMethod.allCases.filter { $0.rawValue != $0.command }.allSatisfy { !help.contains($0.rawValue) })
}

@Test func writesItsHelpFromTheSameTable() throws {
  let overview = AgentCommand.help()
  #expect(AgentMethod.allCases.allSatisfy { overview.contains("  \($0.command) ") })
  #expect(overview.contains("  record   Record for a fixed number of seconds and return the saved video file\n"))

  let help = AgentCommand.help(.exportRecording)
  #expect(help.hasPrefix("Usage: rekap export <input> [options]\n\nSave a video that already exists"))
  #expect(help.contains("  --max-width <number>"))
  #expect(help.contains("  --mute "))
  #expect(AgentCommand.help(.recordingStatus) == "Usage: rekap status\n\n\(AgentMethod.recordingStatus.description)")

  // What has to be given is in the usage, and what happens when nothing says what to record
  let record = AgentCommand.help(.record)
  #expect(record.hasPrefix("Usage: rekap record --duration <number> [options]\n"))
  #expect(record.contains(" Required. How long to record, in seconds\n"))
  #expect(record.hasSuffix("and without any of these the whole display."))
  #expect(AgentCommand.help(.forgetRecordings).hasPrefix("Usage: rekap forget [path] [options]\n"))
  #expect(AgentCommand.help(.startRecording).contains("`rekap stop`"))

  #expect(try AgentCommand.parse(["help", "mcp"], cwd: "/") == .mcpHelp)
  #expect(try AgentCommand.parse(["mcp", "--help"], cwd: "/") == .mcpHelp)
  #expect(try AgentCommand.parse(["mcp"], cwd: "/") == .mcp)
  #expect(AgentCommand.mcpHelp.contains("one JSON-RPC 2.0 message per line"))
  #expect(AgentCommand.mcpHelp.contains("  stop_recording     rekap stop"))
}

// MARK: The MCP server

private let recorded: JSON = ["path": "/tmp/clip.webm", "previewFrames": []]

private func server() -> AgentMCP {
  AgentMCP(version: "1.2.3") { method, params in
    if method == .recordingStatus { throw AgentError(.busy, "Busy") }
    return method == .record ? recorded : ["method": .string(method.rawValue), "params": params]
  }
}

@Test func introducesItselfAndListsItsTools() async {
  let hello = await server().handle(["jsonrpc": "2.0", "id": 1, "method": "initialize", "params": ["protocolVersion": "2025-03-26"]])
  #expect(hello?["id"] == 1)
  #expect(hello?["result"]?["protocolVersion"] == "2025-03-26")
  #expect(hello?["result"]?["serverInfo"] == ["name": "rekap", "title": "reKap", "version": "1.2.3"])
  #expect(hello?["result"]?["capabilities"] == ["tools": [:]])

  // A revision it does not know: answered with the newest it speaks
  let other = await server().handle(["jsonrpc": "2.0", "id": "a", "method": "initialize", "params": ["protocolVersion": "1999-01-01"]])
  #expect(other?["result"]?["protocolVersion"] == "2025-06-18")
  #expect(other?["id"] == "a")

  let tools = await server().handle(["jsonrpc": "2.0", "id": 2, "method": "tools/list"])?["result"]?["tools"]?.array ?? []
  #expect(tools.map { $0["name"] } == AgentMethod.names.map { .string($0) })
  #expect(tools[0]["annotations"] == ["readOnlyHint": true, "openWorldHint": false])
  #expect(tools[1]["annotations"]?["readOnlyHint"] == false)
  #expect(tools[1]["inputSchema"] == AgentMethod.startRecording.params.json)
}

@Test func aToolCallIsACallToReKap() async throws {
  let frame = NSTemporaryDirectory() + "rekap-frame-\(UUID().uuidString).jpg"
  try Data([0xFF, 0xD8, 0xFF]).write(to: URL(fileURLWithPath: frame))
  defer { try? FileManager.default.removeItem(atPath: frame) }

  let withFrames = AgentMCP(version: "1") { _, _ in ["path": "/tmp/clip.webm", "previewFrames": [["path": .string(frame), "time": 1], ["path": "/gone.jpg", "time": 2]]] }
  let result = await withFrames.handle(["jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": ["name": "record", "arguments": ["duration": 1]]])?["result"]
  let content = result?["content"]?.array ?? []

  #expect(result?["isError"] == false)
  #expect(result?["structuredContent"]?["path"] == "/tmp/clip.webm")
  #expect(content.count == 2)
  #expect(try JSON(parsing: asString(content[0]["text"]))["path"] == "/tmp/clip.webm")
  // The pictures themselves, for an agent that cannot open a file
  #expect(content[1] == ["type": "image", "data": "/9j/", "mimeType": "image/jpeg"])

  let passed = await server().handle(["jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": ["name": "list_recordings", "arguments": ["limit": 2]]])
  #expect(passed?["result"]?["structuredContent"] == ["method": "list_recordings", "params": ["limit": 2]])
}

@Test func anErrorOfReKapIsAResultTheAgentReads() async throws {
  let result = await server().handle(["jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": ["name": "recording_status"]])?["result"]
  #expect(result?["isError"] == true)
  #expect(try JSON(parsing: asString(result?["content"]?.array?.first?["text"]))["error"]?["code"] == "busy")
}

@Test func answersWhatItDoesNotKnowWithAnError() async throws {
  #expect(await server().handle(["jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": ["name": "explode"]])?["error"]?["code"] == -32602)
  #expect(await server().handle(["jsonrpc": "2.0", "id": 7, "method": "resources/list"])?["error"]?["code"] == -32601)
  #expect(await server().handle(["id": 8, "method": "ping"])?["error"]?["code"] == -32600)
  #expect(await server().handle(["jsonrpc": "2.0", "id": 9, "method": "ping"])?["result"] == [:])
  // Notifications and responses are not answered
  #expect(await server().handle(["jsonrpc": "2.0", "method": "notifications/initialized"]) == nil)
  #expect(await server().handle(["jsonrpc": "2.0", "id": 1, "result": [:]]) == nil)
  #expect(try JSON(parsing: await server().answer("{oops") ?? "")["error"]?["code"] == -32700)
  #expect(await server().answer(#"{"jsonrpc": "2.0", "method": "notifications/initialized"}"#) == nil)
  // Only a tool call may be answered after what was sent later
  #expect(AgentMCP.isToolCall(#"{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "record"}}"#))
  #expect(!AgentMCP.isToolCall(#"{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}"#))
  #expect(!AgentMCP.isToolCall("{oops"))
}

// MARK: The socket

private func socketPath() -> String { "/tmp/rekap-\(UUID().uuidString.prefix(8)).sock" }

@Test func aCallGoesOverTheSocketAndBack() throws {
  let path = socketPath()
  let server = try AgentSocketServer(path: path) { line in
    do {
      let request = try AgentWire.parse(line, isEnabled: true)
      return AgentWire.response(id: request.id, result: ["method": .string(request.method.rawValue), "params": request.params])
    } catch {
      return AgentWire.response(id: AgentWire.id(of: line), error: AgentError(error))
    }
  }
  defer { server.close() }

  let client = AgentClient(socketPath: path)
  #expect(try client.call(.listRecordings, ["limit": 4]) == ["method": "list_recordings", "params": ["limit": 4]])
  #expect(try client.call(.recordingStatus, [:]) == ["method": "recording_status", "params": [:]])
  #expect(code { _ = try client.call(.record, [:]) } == .invalidParams)

  // Only the user can open it
  let permissions = try FileManager.default.attributesOfItem(atPath: path)[.posixPermissions] as? NSNumber
  #expect(permissions?.intValue == 0o600)
}

@Test func nothingListeningIsNotRunning() throws {
  let path = socketPath()
  let client = AgentClient(socketPath: path)
  #expect(code { _ = try client.call(.recordingStatus, [:]) } == .notRunning)

  // What an earlier run left behind is replaced, and gone again once closed
  FileManager.default.createFile(atPath: path, contents: nil)
  let server = try AgentSocketServer(path: path) { _ in AgentWire.response(id: 1, result: true) }
  #expect(try client.call(.recordingStatus, [:]) == true)
  server.close()
  #expect(!FileManager.default.fileExists(atPath: path))
  #expect(code { _ = try client.call(.recordingStatus, [:]) } == .notRunning)
}

@Test func startsReKapWhenItIsNotRunning() throws {
  let path = socketPath()
  let client = AgentClient(socketPath: path)
  nonisolated(unsafe) var server: AgentSocketServer?
  defer { server?.close() }

  let result = try client.call(.recordingStatus, [:], startingWith: {
    server = try AgentSocketServer(path: path) { _ in AgentWire.response(id: 1, result: ["state": "idle"]) }
  })

  #expect(result == ["state": "idle"])

  // It never came up: the call gives up
  let missing = AgentClient(socketPath: socketPath())
  #expect(code { _ = try missing.call(.recordingStatus, [:], startingWith: {}, timeout: 0.3, interval: 0.05) } == .notRunning)
}
