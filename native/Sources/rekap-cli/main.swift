// The `rekap` command: reKap for agents and scripts. It records nothing itself. Everything is
// asked of the running app over its socket, because the permission to record the screen is the
// app's: a recorder started from a terminal would need that terminal to be allowed instead.
//
// Built as `rekap-cli` (a product named `rekap` would be the same file as `reKap` on a file system
// that ignores case) and shipped as reKap.app/Contents/Resources/bin/rekap. See docs/agents.md.
import Foundation
import ReKapCore

let releaseBundleId = "com.kippmr.rekap"

/// The application this command is part of, when it is run from inside one. Symlinks are
/// followed: the command is meant to be linked into a directory on the PATH.
let appURL: URL? = {
  guard let executable = Bundle.main.executableURL?.resolvingSymlinksInPath() else { return nil }
  let app = executable.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  return app.pathExtension == "app" ? app : nil
}()

let appInfo = appURL.flatMap { NSDictionary(contentsOf: $0.appendingPathComponent("Contents/Info.plist")) as? [String: Any] } ?? [:]
let version = appInfo["CFBundleShortVersionString"] as? String ?? "0.0.0"
let customSocketPath = ProcessInfo.processInfo.environment[AgentWire.socketPathVariable]

/// Anything but the released app keeps its data, and so its socket, apart from an installed reKap.
/// Outside of an application (a build of the package alone) the command talks to the installed one.
let dataFolder = appURL == nil || appInfo["CFBundleIdentifier"] as? String == releaseBundleId ? "reKap" : "reKap Dev"

let client = AgentClient(
  socketPath: customSocketPath
    ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent(dataFolder).appendingPathComponent(AgentWire.socketFileName).path)

/// In the background, and without the recording overlay the app opens with when the user starts it
func startApp() throws {
  let open = Process()
  open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
  open.arguments = ["-g"] + (appURL.map { ["-a", $0.path] } ?? ["-b", releaseBundleId]) + ["--args", "--background"]
  open.standardOutput = FileHandle.nullDevice
  open.standardError = FileHandle.nullDevice

  do {
    try open.run()
    open.waitUntilExit()
  } catch {
    throw AgentError(.notRunning, "reKap is not running and could not be started: \(error.localizedDescription)")
  }
}

func call(_ method: AgentMethod, _ params: JSON) throws -> JSON {
  // A socket somewhere else is not the installed app's: starting that one would not make it appear
  customSocketPath == nil ? try client.call(method, params, startingWith: startApp) : try client.call(method, params)
}

func write(_ text: String, to handle: FileHandle = .standardOutput) {
  handle.write(Data("\(text)\n".utf8))
}

/// Serves MCP on stdin and stdout until stdin ends, and returns once every call that was still running has been answered
func serveMCP() {
  let server = AgentMCP(version: version) { method, params in
    // A call waits for reKap's answer, for as long as a recording takes: not on a thread the other calls need
    try await withCheckedThrowingContinuation { continuation in
      DispatchQueue.global().async { continuation.resume(with: Result { try call(method, params) }) }
    }
  }

  let pending = DispatchGroup()
  let output = NSLock()

  while let line = readLine(strippingNewline: true) {
    guard !line.trimmingCharacters(in: .whitespaces).isEmpty else { continue }
    pending.enter()

    let answered = DispatchSemaphore(value: 0)

    Task {
      if let answer = await server.answer(line) { output.withLock { write(answer) } }
      answered.signal()
      pending.leave()
    }

    // A tool call is not waited for: a recording in progress must not hold up the next message.
    // Everything else is answered before the next line is read, so the answers come in order.
    if !AgentMCP.isToolCall(line) { answered.wait() }
  }

  pending.wait()
}

do {
  switch try AgentCommand.parse(Array(CommandLine.arguments.dropFirst()), cwd: FileManager.default.currentDirectoryPath) {
  case .help(let method): write(AgentCommand.help(method))
  case .mcpHelp: write(AgentCommand.mcpHelp)
  case .version: write(version)
  case .mcp: serveMCP()
  case .call(let method, let params):
    // Checked by the app against the schema of the method, like any other request
    write(try call(method, params).stringified(indent: isatty(STDOUT_FILENO) == 1 ? "  " : nil))
  }
} catch let error as UsageError {
  write("\(error.message)\n\n\(AgentCommand.help(error.command))", to: .standardError)
  exit(2)
} catch {
  // Said in the words of the command: `rekap stop`, where reKap says stop_recording
  write((["error": AgentCommand.wording(AgentError(error)).payload] as JSON).stringified(), to: .standardError)
  exit(1)
}
