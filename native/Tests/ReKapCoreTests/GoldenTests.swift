// Replays a recorded session against the core: every call with the answer it has to give, and the
// files it has to leave in the profile directory. The recording is the specification the core was
// written against (Fixtures/core-golden.json: one step per line).
import Foundation
import Testing

@testable import ReKapCore

func temporaryDirectory(_ name: String) throws -> String {
  let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)-\(UUID().uuidString)")
  try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
  // Without the symbolic link `/var` is: the core reports paths as it was given them
  return try #require(realpath(url.path, nil).map { pointer in
    defer { free(pointer) }
    return String(cString: pointer)
  })
}

@Test func answersTheRecordedSession() throws {
  let fixture = try #require(Bundle.module.url(forResource: "core-golden", withExtension: "json", subdirectory: "Fixtures"))
  let profile = try temporaryDirectory("rekap-golden")
  defer { try? FileManager.default.removeItem(atPath: profile) }

  // Paths differ between runs, and so do times
  let date = try NSRegularExpression(pattern: #"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z"#)
  let stable = { (value: JSON) throws -> JSON in
    let text = value.stringified().replacingOccurrences(of: profile, with: "<profile>")
    return try JSON(parsing: date.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: "<date>"))
  }

  let text = try String(contentsOf: fixture, encoding: .utf8).replacingOccurrences(of: "<profile>", with: profile)
  let steps = try #require(try JSON(parsing: text)["steps"]?.array)
  let core = Core()
  var failures = 0

  for (index, step) in steps.enumerated() {
    let expected: JSON
    let actual: JSON
    let label: String

    if let file = step["file"]?.string {
      label = file
      expected = try stable(#require(step["content"]))
      actual = try stable(JSON(parsing: String(contentsOfFile: "\(profile)/\(file)", encoding: .utf8)))
    } else {
      let method = try #require(step["method"]?.string)
      label = "\(method) \(step["args"]?.stringified() ?? "")"
      expected = try stable(#require(step["answer"]))

      do {
        actual = try stable(["ok": core.call(method, step["args"] ?? [:])])
      } catch let error as CoreError {
        actual = ["error": .string(error.message)]
      }
    }

    if actual != expected {
      failures += 1
      // The first few say enough
      if failures <= 5 {
        Issue.record("step \(index + 1): \(label.prefix(400))\n  expected \(expected.stringified())\n  actual   \(actual.stringified())")
      }
    }
  }

  #expect(failures == 0)
  #expect(steps.count > 400)
}
