// What the rest of the app leans on: JSON, logging, temporary files and child processes.
import AppKit
import os

func json(_ value: Any?) -> String {
  guard let value, !(value is NSNull) else { return "null" }
  let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
  return data.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
}

func parse(_ text: String) -> Any? {
  try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
}

/// JSON numbers arrive as `NSNumber`, whatever they were
func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue }

/// With REKAP_DEBUG set, what the shell does and what fails goes to standard error
let isDebugging = ProcessInfo.processInfo.environment["REKAP_DEBUG"] != nil
let startedAt = DispatchTime.now().uptimeNanoseconds

/// Prefixed with the milliseconds since the executable started
func debugLog(_ message: @autoclosure () -> String) {
  if isDebugging {
    // A global outside main.swift is only set when it is first read: before the clock is, here
    let start = startedAt
    let elapsed = Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6
    FileHandle.standardError.write(Data((String(format: "%8.1f ms  ", elapsed) + message() + "\n").utf8))
  }
}

/// What went wrong without a dialog to say so: to standard error, and to the system log, where it
/// can be read after the fact (`log show --predicate 'subsystem == "com.kippmr.rekap"' --last 1h`)
func logWarning(_ message: String) {
  FileHandle.standardError.write(Data(("reKap: " + message + "\n").utf8))
  systemLog.warning("\(message, privacy: .public)")
}

private let systemLog = Logger(subsystem: "com.kippmr.rekap", category: "app")

struct ShellError: LocalizedError {
  let message: String
  var name = "Error"
  init(_ message: String, name: String = "Error") {
    self.message = message
    self.name = name
  }
  var errorDescription: String? { message }
}

struct CancelError: Error {}

enum Temporary {
  static let root = URL(fileURLWithPath: NSTemporaryDirectory()).resolvingSymlinksInPath().path

  /// A unique path for a temporary file. The file itself is not created.
  static func file(extension ext: String) -> String {
    "\(root)/\(UUID().uuidString.lowercased()).\(ext)"
  }

  /// A unique, empty temporary directory
  static func directory() -> String {
    let path = "\(root)/rekap-\(UUID().uuidString.prefix(6).lowercased())"
    try? FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
    return path
  }
}

/// The tools reKap.app carries in `Contents/Resources/bin`
enum Binaries {
  /// Elsewhere when the code runs outside of the app (the tests)
  nonisolated(unsafe) static var directory = Bundle.main.resourceURL?.appendingPathComponent("bin").path ?? ""
  static var helper: String { ProcessInfo.processInfo.environment["REKAP_HELPER_PATH"] ?? "\(directory)/rekap-helper" }
  static var ffmpeg: String { "\(directory)/ffmpeg" }
  static var gifsicle: String { "\(directory)/gifsicle" }
}

/// A child process whose output is collected, or handed over as it comes
final class ChildProcess: @unchecked Sendable {
  struct Output {
    let status: Int32
    let stdout: String
    let stderr: String
  }

  private let process = Process()
  private let lock = NSLock()
  private var isCanceled = false

  /// Asks the process to quit, and kills it if it has not after two seconds
  func cancel() {
    lock.lock()
    isCanceled = true
    lock.unlock()

    guard process.isRunning else { return }
    process.terminate()
    DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [process] in
      if process.isRunning { kill(process.processIdentifier, SIGKILL) }
    }
  }

  var wasCanceled: Bool {
    lock.lock()
    defer { lock.unlock() }
    return isCanceled
  }

  /// `onStderr` is called on the main thread with each chunk
  func run(_ path: String, _ arguments: [String], keepStdout: Bool = true, onStderr: (@MainActor (String) -> Void)? = nil) async throws -> Output {
    let stdout = Pipe()
    let stderr = Pipe()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = arguments
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = keepStdout ? stdout : FileHandle.nullDevice
    process.standardError = stderr

    let collected = Collected()

    if keepStdout {
      stdout.fileHandleForReading.readabilityHandler = { handle in
        collected.appendStdout(handle.availableData)
      }
    }

    stderr.fileHandleForReading.readabilityHandler = { handle in
      let data = handle.availableData
      guard !data.isEmpty else { return }
      collected.appendStderr(data)
      if let onStderr {
        let text = String(decoding: data, as: UTF8.self)
        DispatchQueue.main.async { MainActor.assumeIsolated { onStderr(text) } }
      }
    }

    return try await withCheckedThrowingContinuation { continuation in
      process.terminationHandler = { process in
        // What was written just before the process quit
        stdout.fileHandleForReading.readabilityHandler = nil
        stderr.fileHandleForReading.readabilityHandler = nil
        if keepStdout { collected.appendStdout(stdout.fileHandleForReading.availableData) }
        collected.appendStderr(stderr.fileHandleForReading.availableData)
        continuation.resume(returning: Output(status: process.terminationStatus, stdout: collected.stdout, stderr: collected.stderr))
      }

      do {
        try process.run()
      } catch {
        process.terminationHandler = nil
        continuation.resume(throwing: ShellError("\(URL(fileURLWithPath: path).lastPathComponent) could not be started: \(error.localizedDescription)"))
      }
    }
  }

  private final class Collected: @unchecked Sendable {
    private let lock = NSLock()
    private var out = Data()
    private var err = Data()

    func appendStdout(_ data: Data) {
      lock.lock()
      out.append(data)
      lock.unlock()
    }

    func appendStderr(_ data: Data) {
      lock.lock()
      err.append(data)
      // Only the end matters, and ffmpeg can write a lot
      if err.count > 64 * 1024 { err = err.suffix(16 * 1024) }
      lock.unlock()
    }

    var stdout: String {
      lock.lock()
      defer { lock.unlock() }
      return String(decoding: out, as: UTF8.self)
    }

    var stderr: String {
      lock.lock()
      defer { lock.unlock() }
      return String(decoding: err, as: UTF8.self)
    }
  }
}

func lastLines(_ text: String, _ count: Int = 5) -> String {
  text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n").suffix(count).joined(separator: "\n")
}

// MARK: - rekap-helper

struct HelperError: LocalizedError {
  let message: String
  var code = "helper"
  var path: String?

  init(_ event: [String: Any]) {
    message = event["message"] as? String ?? "rekap-helper failed"
    code = event["code"] as? String ?? "helper"
    path = event["path"] as? String
  }

  init(message: String, code: String = "helper") {
    self.message = message
    self.code = code
  }

  var errorDescription: String? { message }
}

private func parseLine(_ line: Substring) -> [String: Any]? {
  let trimmed = line.trimmingCharacters(in: .whitespaces)
  return trimmed.hasPrefix("{") ? parse(trimmed) as? [String: Any] : nil
}

enum Helper {
  /// Runs a one-shot helper command and returns its JSON result (the last line of its output)
  static func runJson(_ arguments: [String]) async throws -> [String: Any] {
    let output = try await ChildProcess().run(Binaries.helper, arguments)
    let result = output.stdout.split(separator: "\n").compactMap(parseLine).last

    if let result, result["event"] as? String == "error" {
      throw HelperError(result)
    }

    guard output.status == 0, let result else {
      let detail = lastLines(output.stderr)
      throw HelperError(message: detail.isEmpty ? "rekap-helper \(arguments.first ?? "") returned no result" : detail)
    }

    return result
  }
}

/// A long-lived helper process (`record`, `export`) that reports JSON-line events and takes
/// commands on its standard input
@MainActor
final class HelperProcess {
  private let process = Process()
  private let input = Pipe()
  private var stderrTail = ""
  private var pendingOutput = ""
  private var waiters: [(id: Int, names: [String], finish: (Result<[String: Any], Error>) -> Void)] = []
  private var nextWaiter = 0
  private var spawnError: String?

  private(set) var hasExited = false
  var onEvent: (([String: Any]) -> Void)?
  var onExit: (() -> Void)?

  init(_ arguments: [String]) {
    let output = Pipe()
    let errors = Pipe()
    process.executableURL = URL(fileURLWithPath: Binaries.helper)
    process.arguments = arguments
    process.standardInput = input
    process.standardOutput = output
    process.standardError = errors

    output.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let text = String(decoding: handle.availableData, as: UTF8.self)
      guard !text.isEmpty else { return }
      DispatchQueue.main.async { MainActor.assumeIsolated { self?.received(text) } }
    }

    errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let text = String(decoding: handle.availableData, as: UTF8.self)
      guard !text.isEmpty else { return }
      DispatchQueue.main.async { MainActor.assumeIsolated { self?.stderrTail = String(((self?.stderrTail ?? "") + text).suffix(4096)) } }
    }

    process.terminationHandler = { [weak self] _ in
      output.fileHandleForReading.readabilityHandler = nil
      errors.fileHandleForReading.readabilityHandler = nil
      let rest = String(decoding: output.fileHandleForReading.availableData, as: UTF8.self)
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.received(rest + "\n")
          self?.finish()
        }
      }
    }

    do {
      try process.run()
    } catch {
      spawnError = error.localizedDescription
      DispatchQueue.main.async { MainActor.assumeIsolated { self.finish() } }
    }
  }

  private func received(_ text: String) {
    pendingOutput += text

    while let newline = pendingOutput.firstIndex(of: "\n") {
      let line = pendingOutput[..<newline]
      pendingOutput = String(pendingOutput[pendingOutput.index(after: newline)...])

      guard let event = parseLine(line), let name = event["event"] as? String else { continue }

      onEvent?(event)

      for waiter in waiters {
        if waiter.names.contains(name) {
          waiter.finish(.success(event))
        } else if name == "error" {
          waiter.finish(.failure(HelperError(event)))
        }
      }
    }
  }

  private func finish() {
    guard !hasExited else { return }
    hasExited = true

    for waiter in waiters {
      waiter.finish(.failure(exitError))
    }

    onExit?()
  }

  private var exitError: HelperError {
    let detail = lastLines(stderrTail)
    return HelperError(message: spawnError ?? (detail.isEmpty ? "rekap-helper exited unexpectedly" : detail))
  }

  /// Writes a control command (`pause`, `resume`, `stop`) to the helper
  func send(_ command: String) {
    guard !hasExited else { return }
    try? input.fileHandleForWriting.write(contentsOf: Data((command + "\n").utf8))
  }

  /// The first event named in `names`. Throws when the helper reports an error or exits first,
  /// or (with the code `timeout`) when nothing happened in time.
  func waitFor(_ names: String..., timeout: TimeInterval? = nil) async throws -> [String: Any] {
    if hasExited { throw exitError }

    let id = nextWaiter
    nextWaiter += 1

    return try await withCheckedThrowingContinuation { continuation in
      var isDone = false
      let finish: (Result<[String: Any], Error>) -> Void = { [weak self] result in
        guard !isDone else { return }
        isDone = true
        self?.waiters.removeAll { $0.id == id }
        continuation.resume(with: result)
      }

      waiters.append((id, names, finish))

      if let timeout {
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
          finish(.failure(HelperError(message: "rekap-helper did not report “\(names.joined(separator: "” or “"))” in time", code: "timeout")))
        }
      }
    }
  }

  func kill() {
    if !hasExited { process.terminate() }
  }

  /// Asks the helper to quit and returns once it is gone. It is killed if it has not quit after five seconds.
  func terminate() async {
    guard !hasExited else { return }
    let pid = process.processIdentifier
    process.terminate()
    DispatchQueue.global().asyncAfter(deadline: .now() + 5) { [process] in
      if process.isRunning { Darwin.kill(pid, SIGKILL) }
    }

    while !hasExited {
      try? await Task.sleep(nanoseconds: 20_000_000)
    }
  }
}

@MainActor
func sleep(milliseconds: Int) async {
  try? await Task.sleep(nanoseconds: UInt64(milliseconds) * 1_000_000)
}
