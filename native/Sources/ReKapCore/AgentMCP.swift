// `rekap mcp`: the methods of Agent.swift as the tools of a Model Context Protocol server on stdin
// and stdout. The server keeps nothing itself: a tool call is a call to reKap.
//
// Written out here instead of taken from an SDK: it is the handful of messages below, one JSON
// object per line.
import Foundation

public struct AgentMCP: Sendable {
  public typealias Call = @Sendable (AgentMethod, JSON) async throws -> JSON

  /// The revisions this speaks. They do not differ in anything used here.
  static let protocolVersions = ["2025-06-18", "2025-03-26", "2024-11-05"]

  static let instructions = [
    "Records the screen of this Mac with reKap and returns the video as a file.",
    "To record while you do something else, call start_recording, do it, then stop_recording. To record a fixed number of seconds, call record.",
    "A result has the absolute `path` of the video, to upload or attach with whatever tool you have for that, and still pictures of it to check what was recorded.",
    "A window is recorded by the name of its application: list_targets is only needed to tell windows apart or to find sizes.",
  ].joined(separator: " ")

  private enum Failure: Double {
    case parseError = -32700
    case invalidRequest = -32600
    case methodNotFound = -32601
    case invalidParams = -32602
  }

  let call: Call
  let version: String

  public init(version: String, call: @escaping Call) {
    self.version = version
    self.call = call
  }

  private static func result(_ id: JSON, _ value: JSON) -> JSON { ["jsonrpc": "2.0", "id": id, "result": value] }

  private static func failure(_ id: JSON, _ code: Failure, _ message: String) -> JSON {
    ["jsonrpc": "2.0", "id": id, "error": ["code": .number(code.rawValue), "message": .string(message)]]
  }

  static let tools: JSON = .array(
    AgentMethod.allCases.map {
      [
        "name": .string($0.rawValue), "description": .string($0.description), "inputSchema": $0.params.json,
        "annotations": ["readOnlyHint": .bool($0.isReadOnly), "openWorldHint": false],
      ]
    })

  /// The pictures themselves: an agent that cannot open a file by its path still sees the recording
  private static func images(of value: JSON) -> [JSON] {
    asList(value["previewFrames"]).compactMap { frame in
      FileManager.default.contents(atPath: asString(frame["path"])).map {
        ["type": "image", "data": .string($0.base64EncodedString()), "mimeType": "image/jpeg"]
      }
    }
  }

  private func callTool(_ method: AgentMethod, _ parameters: JSON) async -> JSON {
    do {
      let value = try await call(method, parameters)

      return [
        "content": .array([["type": "text", "text": .string(value.stringified())]] + AgentMCP.images(of: value)),
        "structuredContent": value,
        "isError": false,
      ]
    } catch {
      // What went wrong and what to do about it is for the agent to read, like a result
      let payload: JSON = ["error": AgentError(error).payload]
      return ["content": [["type": "text", "text": .string(payload.stringified())]], "structuredContent": payload, "isError": true]
    }
  }

  /// Answers one message of an MCP client: with the response to send or, for a notification, with nothing
  public func handle(_ message: JSON) async -> JSON? {
    guard message.object != nil, message["jsonrpc"] == "2.0" else {
      return AgentMCP.failure(.null, .invalidRequest, "Not a JSON-RPC 2.0 message")
    }

    // Without a method: responses to requests of ours, of which there are none. Without an id: a notification.
    guard let method = message["method"]?.string, let id = message["id"], id != .null else { return nil }
    let params = message["params"] ?? .object(JSONObject())

    switch method {
    case "initialize":
      let requested = params["protocolVersion"]?.string

      return AgentMCP.result(
        id,
        [
          "protocolVersion": .string(requested.flatMap { AgentMCP.protocolVersions.contains($0) ? $0 : nil } ?? AgentMCP.protocolVersions[0]),
          "capabilities": ["tools": [:]],
          "serverInfo": ["name": "rekap", "title": "reKap", "version": .string(version)],
          "instructions": .string(AgentMCP.instructions),
        ])
    case "ping": return AgentMCP.result(id, [:])
    case "tools/list": return AgentMCP.result(id, ["tools": AgentMCP.tools])
    case "tools/call":
      guard let name = params["name"]?.string else {
        return AgentMCP.failure(id, .invalidParams, "tools/call needs the `name` of a tool: \(AgentMethod.names.joined(separator: ", "))")
      }

      guard let tool = AgentMethod(rawValue: name) else {
        return AgentMCP.failure(id, .invalidParams, "Unknown tool: \(name). There are: \(AgentMethod.names.joined(separator: ", "))")
      }

      return AgentMCP.result(id, await callTool(tool, params["arguments"] ?? .object(JSONObject())))
    default: return AgentMCP.failure(id, .methodNotFound, "Method not found: \(method)")
    }
  }

  /// Whether `line` calls a tool, which takes as long as reKap takes: everything else is answered at once
  public static func isToolCall(_ line: String) -> Bool {
    (try? JSON(parsing: line))?["method"] == "tools/call"
  }

  /// Answers one line of the client: the line to write back, if any
  public func answer(_ line: String) async -> String? {
    guard let message = try? JSON(parsing: line) else { return AgentMCP.failure(.null, .parseError, "Not JSON").stringified() }
    return await handle(message)?.stringified()
  }
}
