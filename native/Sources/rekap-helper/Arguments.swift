import Foundation

/// Minimal `--key value` / `--key=value` / `--flag` / positional parser.
struct Arguments {
    private(set) var positionals: [String] = []
    private var options: [String: String] = [:]
    private var flags: Set<String> = []

    init(_ argv: [String], flags knownFlags: Set<String> = []) throws {
        var index = 0
        while index < argv.count {
            let arg = argv[index]
            index += 1
            guard arg.hasPrefix("--"), arg.count > 2 else {
                positionals.append(arg)
                continue
            }
            let body = String(arg.dropFirst(2))
            if let eq = body.firstIndex(of: "=") {
                options[String(body[..<eq])] = String(body[body.index(after: eq)...])
            } else if knownFlags.contains(body) {
                flags.insert(body)
            } else {
                guard index < argv.count else {
                    throw HelperError("Missing value for --\(body)", code: "usage")
                }
                options[body] = argv[index]
                index += 1
            }
        }
    }

    func flag(_ name: String) -> Bool { flags.contains(name) }
    func string(_ name: String) -> String? { options[name] }

    func int(_ name: String) throws -> Int? {
        guard let raw = options[name] else { return nil }
        guard let value = Int(raw) else { throw HelperError("--\(name) expects an integer", code: "usage") }
        return value
    }

    func double(_ name: String) throws -> Double? {
        guard let raw = options[name] else { return nil }
        guard let value = Double(raw), value.isFinite else {
            throw HelperError("--\(name) expects a number", code: "usage")
        }
        return value
    }

    func positional(_ index: Int, _ name: String) throws -> String {
        guard index < positionals.count else { throw HelperError("Missing <\(name)>", code: "usage") }
        return positionals[index]
    }
}

func fileURL(_ path: String) -> URL {
    URL(fileURLWithPath: (path as NSString).expandingTildeInPath).standardizedFileURL
}

func existingFileURL(_ path: String) throws -> URL {
    let url = fileURL(path)
    guard FileManager.default.fileExists(atPath: url.path) else {
        throw HelperError("No such file: \(url.path)", code: "not-found")
    }
    return url
}
