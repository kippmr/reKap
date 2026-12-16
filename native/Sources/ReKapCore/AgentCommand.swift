// From the arguments of `rekap` to a request, and its help. The options of a command are the
// parameters of its method (`maxWidth` is `--max-width`), read from the schema: a parameter that is
// added to Agent.swift is an option of the command without anything changing here.
//
// The one exception is what to record, which is a nested object in a request and a handful of
// plain options on the command line.
import Foundation

public struct UsageError: Error, Equatable {
  public let message: String
  public var command: AgentMethod?
}

public enum AgentInvocation: Equatable {
  case call(AgentMethod, JSON)
  case help(AgentMethod?)
  case mcpHelp
  case mcp
  case version
}

public struct CommandOption: Sendable {
  public let flag: String
  /// What the value is, for the help. Without it the option is a switch (`--mute`, `--no-mute`).
  public let placeholder: String?
  public let description: String
  public var isRequired = false
  /// Where in the request the value goes: a parameter, or a part of the target
  let key: String
  let isTarget: Bool
  /// The value of the request this option stands for, given the working directory
  let value: @Sendable (_ text: String, _ cwd: String) throws -> JSON
}

public enum AgentCommand {
  private static func flag(_ property: String) -> String {
    property.reduce(into: "") { flag, letter in flag += letter.isUppercase ? "-\(letter.lowercased())" : String(letter) }
  }

  /// Relative to where the command runs, which reKap knows nothing about
  private static let pathProperties: Set<String> = ["input", "output", "path"]

  private static func number(_ flag: String, _ text: String) throws -> Double {
    guard !text.trimmingCharacters(in: .whitespaces).isEmpty, let number = Double(text.trimmingCharacters(in: .whitespaces)), number.isFinite else {
      throw UsageError(message: "--\(flag) takes a number, not “\(text)”")
    }

    return number
  }

  /// Keeps the `/` that says “a directory”
  static func absolute(_ value: String, cwd: String) -> String {
    let expanded = value.hasPrefix("~") ? value : Path.resolve(value.hasPrefix("/") ? value : Path.join(cwd, value))
    return expanded + (value.count > 1 && value.hasSuffix("/") && !expanded.hasSuffix("/") ? "/" : "")
  }

  private static func option(_ property: String, _ schema: Schema) -> CommandOption {
    let flag = flag(property)

    switch schema.kind {
    case .boolean:
      return CommandOption(flag: flag, placeholder: nil, description: schema.description, key: property, isTarget: false) { text, _ in
        .bool(text == "true")
      }
    case .integer, .number:
      return CommandOption(flag: flag, placeholder: "number", description: schema.description, key: property, isTarget: false) { text, _ in
        .number(try number(flag, text))
      }
    default:
      let isPath = pathProperties.contains(property)
      let placeholder = isPath ? "path" : schema.values.isEmpty ? "text" : schema.values.joined(separator: "|")
      return CommandOption(flag: flag, placeholder: placeholder, description: schema.description, key: property, isTarget: false) { text, cwd in
        .string(isPath ? absolute(text, cwd: cwd) : text)
      }
    }
  }

  private static func region(_ text: String) throws -> JSON {
    let parts = text.components(separatedBy: ",")
    let numbers = parts.compactMap { try? number("region", $0) }

    guard numbers.count == 4, parts.count == 4 else {
      throw UsageError(message: "--region takes four numbers, x,y,width,height, not “\(text)”")
    }

    return AgentRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3]).json
  }

  private static let targetOptions = [
    CommandOption(
      flag: "window", placeholder: "app", description: "Record the frontmost window of this application: its name or bundle identifier",
      key: "app", isTarget: true
    ) { text, _ in .string(text) },
    CommandOption(flag: "title", placeholder: "text", description: "Record the window whose title contains this", key: "title", isTarget: true) {
      text, _ in .string(text)
    },
    CommandOption(
      flag: "window-id", placeholder: "number", description: "Record the window with this `windowId` (see `rekap targets`)", key: "windowId",
      isTarget: true
    ) { text, _ in .number(try number("window-id", text)) },
    CommandOption(
      flag: "region", placeholder: "x,y,width,height", description: "Record this rectangle of the display, in points from its top-left corner",
      key: "region", isTarget: true
    ) { text, _ in try region(text) },
    CommandOption(
      flag: "display", placeholder: "number",
      description: "The display to record, by `displayId` (see `rekap targets`). The main display when left out", key: "displayId", isTarget: true
    ) { text, _ in .number(try number("display", text)) },
  ]

  /// The options of the command for `method`
  public static func options(of method: AgentMethod) -> [CommandOption] {
    let properties = method.params.properties

    return (properties.contains { $0.name == "target" } ? targetOptions : [])
      // The positional parameter is given as the argument of the command
      + properties.filter { $0.name != "target" && $0.name != method.positional }.map {
        var option = option($0.name, $0.schema)
        option.isRequired = method.params.required.contains($0.name)
        return option
      }
  }

  // MARK: - In the words of the command

  /// The descriptions, hints and errors of reKap are written for all three ways in and name the
  /// methods and their parameters. Here they name what is typed instead: `stop_recording` is
  /// `rekap stop`, `maxDuration` is `--max-duration`.
  public static func wording(_ text: String) -> String {
    let commands = AgentMethod.allCases.filter { $0.rawValue != $0.command }.reduce(text) { text, method in
      text.replacingOccurrences(of: "\\b\(method.rawValue)\\b", with: "`rekap \(method.command)`", options: .regularExpression)
    }

    // Only where a parameter is named as one: `id` or `path` are also what a result has
    let named = ["maxDuration", "maxWidth", "maxBytes", "previewFrames", "format", "output", "missing", "fps", "start", "end"]

    return named.reduce(commands.replacingOccurrences(of: "`microphone: false`", with: "`--no-microphone`")) { text, name in
      text.replacingOccurrences(of: "`\(name)`", with: "`--\(flag(name))`")
    }
  }

  public static func wording(_ error: AgentError) -> AgentError {
    AgentError(error.code, wording(error.message), hint: error.hint.map(wording))
  }

  /// What is wrong with the parameters the arguments came to, said about the arguments
  private static func problem(with params: JSONObject, of method: AgentMethod, _ options: [CommandOption]) -> String? {
    let schema = method.params

    if let missing = schema.required.first(where: { $0 != "target" && !params.has($0) }) {
      if missing == method.positional {
        return "rekap \(method.command) needs <\(missing)>: \(firstSentence(wording(schema.property(missing)?.description ?? "")))"
      }

      let option = options.first { $0.key == missing && !$0.isTarget }
      return "rekap \(method.command) needs --\(flag(missing))\(option?.placeholder.map { " <\($0)>" } ?? "")"
    }

    if method == .forgetRecordings, params.keys.isEmpty { return "rekap forget needs the [path] of a video, or --missing" }

    // A name that does not go with the format: a directory is told apart from a file here, where the path is
    if let output = params["output"]?.string, !output.hasSuffix("/"), Files.status(output)?.isDirectory != true {
      let format = AgentOutput.format(params["format"]?.string, output: output)

      if AgentMethod.formats.contains(format), !AgentOutput.hasExtension(output, of: format) {
        let fileExtension = Conversion.formatExtension(format)
        return
          "--output “\(Path.basename(output))” does not end in .\(fileExtension), the extension of the \(format) format: name the file after its format, or give a directory (ending in /) and let reKap name it"
      }
    }

    guard let first = schema.problems(in: .object(params)).first else { return nil }

    return options.sorted { $0.key.count > $1.key.count }.reduce(first) { text, option in
      text.replacingOccurrences(of: "params.\(option.isTarget ? "target." : "")\(option.key)", with: "--\(option.flag)")
    }
  }

  public static func method(ofCommand command: String) -> AgentMethod? {
    AgentMethod.allCases.first { $0.command == command } ?? AgentMethod(rawValue: command)
  }

  /// What is recorded follows from the options that were given: a window when one is described,
  /// a region when there is a rectangle, and otherwise the display
  private static func targetType(_ target: JSONObject) -> String {
    ["app", "title", "windowId"].contains(where: target.has) ? "window" : target.has("region") ? "region" : "display"
  }

  private static func parseCall(_ method: AgentMethod, _ arguments: [String], cwd: String) throws -> AgentInvocation {
    let options = options(of: method)
    var params = JSONObject()
    var target = JSONObject()
    var positionals: [String] = []
    var remaining = arguments[...]
    var onlyPositionals = false

    while let argument = remaining.popFirst() {
      if onlyPositionals || !argument.hasPrefix("-") || argument == "-" {
        positionals.append(argument)
        continue
      }

      if argument == "--" {
        onlyPositionals = true
        continue
      }

      if argument == "--help" || argument == "-h" { return .help(method) }

      guard argument.hasPrefix("--") else { throw UsageError(message: "Unknown option “\(argument)”", command: method) }

      let parts = argument.dropFirst(2).split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      let name = parts[0]
      let isNegated = name.hasPrefix("no-") && options.contains { $0.flag == String(name.dropFirst(3)) && $0.placeholder == nil }

      guard let option = options.first(where: { $0.flag == (isNegated ? String(name.dropFirst(3)) : name) }) else {
        throw UsageError(message: "Unknown option “--\(name)”", command: method)
      }

      let text: String

      if option.placeholder == nil {
        guard parts.count == 1 else { throw UsageError(message: "--\(name) does not take a value", command: method) }
        text = isNegated ? "false" : "true"
      } else if parts.count == 2 {
        text = parts[1]
      } else if let next = remaining.popFirst() {
        text = next
      } else {
        throw UsageError(message: "--\(name) needs a value: --\(name) <\(option.placeholder ?? "")>", command: method)
      }

      do {
        let value = try option.value(text, cwd)
        if option.isTarget { target[option.key] = value } else { params[option.key] = value }
      } catch let error as UsageError {
        throw UsageError(message: error.message, command: method)
      }
    }

    if let unexpected = positionals.dropFirst(method.positional == nil ? 0 : 1).first {
      throw UsageError(message: "Unexpected argument “\(unexpected)”", command: method)
    }

    if let positional = method.positional, positionals.first?.isEmpty == true {
      throw UsageError(message: "<\(positional)> is empty", command: method)
    }

    if let positional = method.positional, let first = positionals.first {
      params[positional] = .string(pathProperties.contains(positional) ? absolute(first, cwd: cwd) : first)
    }

    // One or the other: said, instead of quietly recording the whole window
    if target.has("region"), let window = ["app", "title", "windowId"].first(where: target.has) {
      let flag = targetOptions.first { $0.key == window }?.flag ?? window
      throw UsageError(message: "--region and --\(flag) do not go together: a window is recorded whole", command: method)
    }

    // A recording command without any of the target options records the main display
    if method.params.required.contains("target") {
      params["target"] = .object(JSONObject([("type", .string(targetType(target)))]).merging(target))
    }

    // reKap checks the request again; said here, it is about the options that were typed
    if let problem = problem(with: params, of: method, options) { throw UsageError(message: problem, command: method) }

    return .call(method, .object(params))
  }

  /// What `rekap <arguments>` asks for. Throws a `UsageError` when that cannot be told.
  public static func parse(_ arguments: [String], cwd: String) throws -> AgentInvocation {
    guard let command = arguments.first, !["help", "--help", "-h"].contains(command) else {
      return arguments.dropFirst().first == "mcp" ? .mcpHelp : .help(arguments.dropFirst().first.flatMap(method(ofCommand:)))
    }

    if ["--version", "-v", "version"].contains(command) { return .version }
    if command == "mcp" { return arguments.dropFirst().contains { ["--help", "-h"].contains($0) } ? .mcpHelp : .mcp }

    guard let method = method(ofCommand: command) else { throw UsageError(message: "Unknown command “\(command)”") }
    return try parseCall(method, Array(arguments.dropFirst()), cwd: cwd)
  }

  // MARK: - Help, written from the same table as everything else

  private static func firstSentence(_ text: String) -> String {
    Pattern(#"^(.*?)[.:](\s|$)"#).first(text)?[1] ?? text
  }

  private static func columns(_ rows: [(String, String)]) -> String {
    let width = (rows.map(\.0.count).max() ?? 0) + 2
    return rows.map { "  \($0.0.padding(toLength: width, withPad: " ", startingAt: 0))\($0.1)" }.joined(separator: "\n")
  }

  private static func help(for method: AgentMethod) -> String {
    let options = options(of: method)
    let isRequired = { (name: String) in method.params.required.contains(name) }
    let signature = { (option: CommandOption) in option.placeholder.map { "--\(option.flag) <\($0)>" } ?? "--\(option.flag)" }

    let usage =
      ["rekap", method.command, method.positional.map { isRequired($0) ? "<\($0)>" : "[\($0)]" }]
      + options.filter(\.isRequired).map(signature) + [options.contains { !$0.isRequired } ? "[options]" : nil]

    let rows = options.map { option in (signature(option), (option.isRequired ? "Required. " : "") + wording(option.description)) }

    // Nothing has to be said to record: that is worth saying
    let target =
      method.params.required.contains("target")
      ? ["", "What is recorded: a window with --window, --title or --window-id, a rectangle with --region, and without any of these the whole display."]
      : []

    return (["Usage: \(usage.compactMap { $0 }.joined(separator: " "))", "", wording(method.description)]
      + (rows.isEmpty ? [] : ["", "Options:", columns(rows)]) + target)
      .joined(separator: "\n")
  }

  public static let mcpHelp = [
    "Usage: rekap mcp",
    "",
    "Serve the commands of rekap as the tools of a Model Context Protocol server, for an",
    "agent that speaks MCP instead of running commands. It talks on stdin and stdout (the",
    "stdio transport): one JSON-RPC 2.0 message per line, protocol revision \(AgentMCP.protocolVersions[0])",
    "or an earlier one the client asks for. It runs until stdin ends. A tool call is",
    "answered when it is done, which can be after the answer to a later message.",
    "",
    "Tools:",
    columns(AgentMethod.allCases.map { ($0.rawValue, "rekap \($0.command)") }),
    "",
    "A tool takes what `rekap help <command>` lists, as JSON: --max-width is `maxWidth`, and",
    "what to record is one object, `target`: {\"type\": \"window\", \"app\": \"Safari\"}. The exact",
    "schema of each tool is in the answer to `tools/list`.",
    "",
    "To use it, register this as the command of a server in your MCP client:",
    "  /Applications/reKap.app/Contents/Resources/bin/rekap mcp",
  ].joined(separator: "\n")

  public static func help(_ method: AgentMethod? = nil) -> String {
    if let method { return help(for: method) }

    return [
      "Usage: rekap <command> [options]",
      "",
      "Record the screen with reKap. Results are printed as JSON; a failure is JSON on",
      "stderr, {\"error\": {\"code\", \"message\", \"hint\"}}, with the exit code 1. A mistake",
      "in the arguments is said in plain text on stderr, with the exit code 2.",
      "",
      "Commands:",
      columns(
        AgentMethod.allCases.map { ($0.command, firstSentence(wording($0.description))) }
          + [("mcp", "Serve these commands as MCP tools, on stdin and stdout")]),
      "",
      "Examples:",
      "  rekap record --window Safari --duration 10",
      "  rekap start --region 0,0,1280,720 && … && rekap stop --format mp4 --output ./demo.mp4",
      "",
      "`rekap help <command>` lists the options of a command, `rekap help mcp` describes the MCP server.",
    ].joined(separator: "\n")
  }
}
