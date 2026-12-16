// The socket agents reach reKap through: a Unix socket only the user can open, one JSON object
// per line in each direction. It is a socket and not a port so that nothing but the user's own
// processes can connect: not another account on the machine, and not a web page.
import Foundation

private enum Socket {
  /// A `sockaddr_un` for `path`, or `nil` when the path does not fit in one
  static func address(_ path: String) -> sockaddr_un? {
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard bytes.count < capacity else { return nil }

    withUnsafeMutableBytes(of: &address.sun_path) { buffer in
      buffer.copyBytes(from: bytes)
      buffer[bytes.count] = 0
    }

    return address
  }

  static func with<Result>(_ address: sockaddr_un, _ body: (UnsafePointer<sockaddr>, socklen_t) -> Result) -> Result {
    var address = address
    return withUnsafePointer(to: &address) { pointer in
      pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
  }

  static func open() -> Int32 {
    let descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
    // A client that went away must not take the process with it when it is written to
    var on: Int32 = 1
    setsockopt(descriptor, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
    return descriptor
  }

  static func write(_ descriptor: Int32, _ text: String) -> Bool {
    var bytes = Array(text.utf8)[...]

    while !bytes.isEmpty {
      let written = bytes.withUnsafeBytes { Darwin.write(descriptor, $0.baseAddress, $0.count) }
      if written < 0 && errno == EINTR { continue }
      guard written > 0 else { return false }
      bytes = bytes.dropFirst(written)
    }

    return true
  }

  /// Calls `onLine` for every line until the other side closes, a line is too long or `onLine`
  /// returns `false`. What was sent last counts as a line without its line break. Returns `false`
  /// when it stopped at a line that is too long.
  @discardableResult
  static func readLines(_ descriptor: Int32, _ onLine: (String) -> Bool) -> Bool {
    var pending = [UInt8]()
    var buffer = [UInt8](repeating: 0, count: 64 * 1024)

    while true {
      let count = buffer.withUnsafeMutableBytes { Darwin.read(descriptor, $0.baseAddress, $0.count) }
      if count < 0 && errno == EINTR { continue }
      guard count > 0 else {
        let last = String(decoding: pending, as: UTF8.self)
        if !last.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { _ = onLine(last) }
        return true
      }

      pending += buffer[..<count]

      while let end = pending.firstIndex(of: UInt8(ascii: "\n")) {
        let line = String(decoding: pending[..<end], as: UTF8.self)
        pending.removeSubrange(...end)
        if !line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !onLine(line) { return true }
      }

      if pending.count > AgentWire.maxLineLength { return false }
    }
  }
}

/// Listens on a socket and answers each line with `answer`
public final class AgentSocketServer: @unchecked Sendable {
  public typealias Answer = @Sendable (String) async -> String

  private let path: String
  private let descriptor: Int32
  private let answer: Answer

  /// A file that is already there is replaced: it can only be what an earlier run left behind.
  public init(path: String, answer: @escaping Answer) throws {
    guard let address = Socket.address(path) else { throw AgentError(.internal, "The path of the socket is too long: \(path)") }
    self.path = path
    self.answer = answer
    unlink(path)
    descriptor = Socket.open()

    // Nobody can connect before `listen`, and by then only the user can: there is no moment where
    // others can. (Not with `umask`: that is the whole process's, and other threads create files.)
    guard Socket.with(address, { bind(descriptor, $0, $1) }) == 0, chmod(path, 0o600) == 0, listen(descriptor, SOMAXCONN) == 0 else {
      let reason = String(cString: strerror(errno))
      Darwin.close(descriptor)
      throw AgentError(.internal, "Could not listen on \(path): \(reason)")
    }

    let thread = Thread { [self] in accept() }
    thread.name = "rekap.agent.accept"
    thread.start()
  }

  private func accept() {
    while true {
      let client = Darwin.accept(descriptor, nil, nil)
      if client < 0 && errno == EINTR { continue }
      // Closed
      guard client >= 0 else { return }

      var on: Int32 = 1
      setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))

      let thread = Thread { [self] in serve(client) }
      thread.name = "rekap.agent.client"
      thread.start()
    }
  }

  private func serve(_ client: Int32) {
    // Answered one after the other, and written from one place. A client that went away is not
    // our problem: what it asked for carries on (`record`).
    let wasReadable = Socket.readLines(client) { line in
      let done = DispatchSemaphore(value: 0)
      let answer = self.answer

      Task {
        _ = Socket.write(client, await answer(line) + "\n")
        done.signal()
      }

      done.wait()
      return true
    }

    // Said before hanging up, for whoever is still listening
    if !wasReadable {
      let error = AgentError(.invalidRequest, "A request is one line of at most \(AgentWire.maxLineLength) bytes")
      _ = Socket.write(client, AgentWire.response(id: nil, error: error) + "\n")
    }

    Darwin.close(client)
  }

  public func close() {
    // Wakes the thread that waits in `accept`
    shutdown(descriptor, SHUT_RDWR)
    Darwin.close(descriptor)
    unlink(path)
  }
}

/// The other end: what the `rekap` command and its MCP server call reKap with
public struct AgentClient: Sendable {
  public let socketPath: String

  public init(socketPath: String) {
    self.socketPath = socketPath
  }

  /// One connection per request: there is nothing to keep between two of them. Blocks until the
  /// answer is in, which for `record` is as long as the recording.
  ///
  /// Throws an `AgentError`: the one reKap answered with, or `not-running` when nothing listens there.
  public func call(_ method: AgentMethod, _ params: JSON) throws -> JSON {
    guard let address = Socket.address(socketPath) else { throw AgentError(.internal, "The path of the socket is too long: \(socketPath)") }
    let descriptor = Socket.open()
    defer { Darwin.close(descriptor) }

    guard Socket.with(address, { connect(descriptor, $0, $1) }) == 0 else {
      throw [ENOENT, ECONNREFUSED].contains(errno)
        ? AgentError(.notRunning, "reKap is not running")
        : AgentError(.internal, "Could not reach reKap: \(String(cString: strerror(errno)))")
    }

    guard Socket.write(descriptor, AgentWire.request(method, params) + "\n") else {
      throw AgentError(.internal, "Could not reach reKap: the connection was closed")
    }

    var answer: String?
    Socket.readLines(descriptor) { line in
      answer = line
      return false
    }

    guard let answer else { throw AgentError(.internal, "reKap closed the connection without an answer") }
    return try AgentWire.result(of: answer)
  }

  /// Like `call`, but reKap is started when it is not running, and called again once it listens
  public func call(
    _ method: AgentMethod, _ params: JSON, startingWith start: () throws -> Void, timeout: TimeInterval = 20, interval: TimeInterval = 0.25
  ) throws -> JSON {
    do {
      return try call(method, params)
    } catch let error as AgentError where error.code == .notRunning {
      try start()
      let deadline = Date().addingTimeInterval(timeout)

      while true {
        do {
          return try call(method, params)
        } catch let error as AgentError where error.code == .notRunning && Date() < deadline {
          Thread.sleep(forTimeInterval: interval)
        }
      }
    }
  }
}
