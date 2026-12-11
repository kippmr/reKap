// What the core needs from the system (files, paths, patterns), with the meaning the logic was
// written against: POSIX paths as Node joins them and regular expressions as JavaScript runs them.
import Foundation

public struct CoreError: LocalizedError, Equatable {
  public let message: String
  public init(_ message: String) { self.message = message }
  public var errorDescription: String? { message }
}

// MARK: - Paths

enum Path {
  /// Removes `.` and empty segments, and resolves `..`
  static func normalize(_ path: String) -> String {
    let isAbsolute = path.hasPrefix("/")
    var segments: [Substring] = []

    for segment in path.split(separator: "/", omittingEmptySubsequences: true) where segment != "." {
      if segment == ".." {
        if let last = segments.last, last != ".." {
          segments.removeLast()
        } else if !isAbsolute {
          segments.append(segment)
        }
      } else {
        segments.append(segment)
      }
    }

    let joined = segments.joined(separator: "/")
    return isAbsolute ? "/" + joined : (joined.isEmpty ? "." : joined)
  }

  static func join(_ parts: String...) -> String {
    normalize(parts.filter { !$0.isEmpty }.joined(separator: "/"))
  }

  static func resolve(_ path: String) -> String {
    normalize(path.hasPrefix("/") ? path : FileManager.default.currentDirectoryPath + "/" + path)
  }

  static func dirname(_ path: String) -> String {
    guard let slash = path.lastIndex(of: "/") else { return "." }
    return slash == path.startIndex ? "/" : String(path[..<slash])
  }

  static func basename(_ path: String) -> String {
    path.lastIndex(of: "/").map { String(path[path.index(after: $0)...]) } ?? path
  }

  /// `.jpg`, or nothing for a name without an extension (a leading dot is not one)
  static func extname(_ path: String) -> String {
    let name = basename(path)
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return "" }
    return String(name[dot...])
  }
}

// MARK: - Files

struct FileStatus {
  let isFile: Bool
  let isDirectory: Bool
  let size: Double
  let device: Double
  let inode: Double
  /// Milliseconds, with the fraction Node reports (`birthtimeMs`)
  let birthtimeMs: Double
}

enum Files {
  static func status(_ path: String) -> FileStatus? {
    var info = stat()
    guard stat(path, &info) == 0 else { return nil }
    let kind = info.st_mode & S_IFMT

    return FileStatus(
      isFile: kind == S_IFREG, isDirectory: kind == S_IFDIR, size: Double(info.st_size), device: Double(info.st_dev),
      inode: Double(info.st_ino), birthtimeMs: Double(info.st_birthtimespec.tv_sec) * 1e3 + Double(info.st_birthtimespec.tv_nsec) / 1e6)
  }

  static func exists(_ path: String) -> Bool { FileManager.default.fileExists(atPath: path) }
  static func isFile(_ path: String) -> Bool { status(path)?.isFile ?? false }
  static func remove(_ path: String) { try? FileManager.default.removeItem(atPath: path) }
}

/// `new Date().toISOString()`
func isoDate(_ date: Date = Date()) -> String {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter.string(from: date)
}

// MARK: - Patterns

struct Pattern {
  private let regex: NSRegularExpression

  init(_ pattern: String) {
    // The patterns are literals of this module
    // swiftlint:disable:next force_try
    regex = try! NSRegularExpression(pattern: pattern)
  }

  private func groups(_ match: NSTextCheckingResult, _ text: String) -> [String?] {
    (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } }
  }

  /// The whole match and its groups (`nil` for a group that took no part), like `RegExp#exec`
  func first(_ text: String) -> [String?]? {
    regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)).map { groups($0, text) }
  }

  func all(_ text: String) -> [[String?]] {
    regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).map { groups($0, text) }
  }

  func matches(_ text: String) -> Bool { first(text) != nil }

  func replacing(_ text: String, with template: String) -> String {
    regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
  }
}

/// `encodeURIComponent`
func encodeURIComponent(_ text: String) -> String {
  var allowed = CharacterSet.alphanumerics
  allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
  return text.addingPercentEncoding(withAllowedCharacters: allowed) ?? text
}

/// `Math.round`: halves go up
func jsRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }

/// A sorted copy; items that compare equal keep their order. The comparison is not always a
/// consistent ordering (see `sortWindows`), so this is the insertion sort the results were defined with.
func stableSorted<Item>(_ list: [Item], _ compare: (Item, Item) -> Double) -> [Item] {
  var result = list

  for index in result.indices.dropFirst() {
    let item = result[index]
    var position = index - 1

    while position >= 0, compare(result[position], item) > 0 {
      result[position + 1] = result[position]
      position -= 1
    }

    result[position + 1] = item
  }

  return result
}
