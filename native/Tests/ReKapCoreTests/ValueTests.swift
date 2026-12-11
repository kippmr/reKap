// The small rules the rest leans on: how values are written, compared and named.
import Foundation
import Testing

@testable import ReKapCore

@Test func writesNumbersLikeThePagesDo() {
  #expect(jsString(5) == "5")
  #expect(jsString(-0.0) == "0")
  #expect(jsString(0.25) == "0.25")
  #expect(jsString(13.5) == "13.5")
  #expect(jsString(1e21) == "1e+21")
  #expect(jsString(123456789012345680000) == "123456789012345680000")
  #expect(jsString(0.000001) == "0.000001")
  #expect(jsString(0.0000001) == "1e-7")
  #expect(jsString(1.5e-10) == "1.5e-10")
  #expect(jsString(17_179_869_184) == "17179869184")
  #expect(jsString(0.1 + 0.2) == "0.30000000000000004")
}

@Test func roundTripsJSON() throws {
  let text = #"{"b":[1,2.5,-3e2,true,null],"a":{"é":"\"\\\n\té😀"},"empty":[{},[]]}"#
  let value = try JSON(parsing: text)
  #expect(value["b"]?.array?[2] == -300)
  #expect(value["a"]?["é"] == "\"\\\n\té😀")
  #expect(try JSON(parsing: value.stringified()) == value)
  #expect(try JSON(parsing: value.stringified(indent: "\t")) == value)
  // Keys stay in the order they were written
  #expect(value.stringified().hasPrefix(#"{"b":"#))
  #expect(value.stringified(sortKeys: true).hasPrefix(#"{"a":"#))
  #expect((["a": [1, ["b": nil]]] as JSON).stringified(indent: "\t") == "{\n\t\"a\": [\n\t\t1,\n\t\t{}\n\t]\n}")

  for broken in ["", "{", "[1,]", #"{"a" 1}"#, "tru", "1 2", #""open"#] {
    #expect(throws: JSONParseError.self) { try JSON(parsing: broken) }
  }
}

@Test func joinsPathsLikeTheFilesWereWritten() {
  #expect(Path.join("/a/b", "c.mp4") == "/a/b/c.mp4")
  #expect(Path.join("/a/b/", "../c") == "/a/c")
  #expect(Path.join("", "c.mp4") == "c.mp4")
  #expect(Path.normalize("/../a//b/./c/..") == "/a/b")
  #expect(Path.dirname("/a/b.jpg") == "/a")
  #expect(Path.dirname("/a") == "/")
  #expect(Path.extname("/a/b.tar.gz") == ".gz")
  #expect(Path.extname("/a/.hidden") == "")
}

@Test func checksShortcuts() {
  for valid in ["Command+Shift+5", "Alt+R", "Control+Alt+F12", "Cmd+Plus", "Command+num5", "Ctrl+[", "Command+\""] {
    #expect(Accelerator.isValid(valid), "\(valid)")
  }

  // A key alone, Shift alone as the modifier, an unknown modifier or key, a lowercase letter
  for invalid in ["R", "Shift+6", "Hyper+R", "Command+F25", "Command+r", "Command+", "Command+Shift", "Command+٣"] {
    #expect(!Accelerator.isValid(invalid), "\(invalid)")
  }
}

@Test func namesRecordingsByLocalTime() throws {
  let core = Core()
  var parts = DateComponents()
  (parts.year, parts.month, parts.day, parts.hour, parts.minute, parts.second) = (2020, 7, 21, 11, 27, 6)
  let date = try #require(Calendar.current.date(from: parts))
  core.now = { date }

  #expect(try core.call("names.timestamped") == "reKapture 2020-07-21 at 11.27.06")
  #expect(try core.call("names.timestamped", ["title": "Clip", "extension": ".mp4"]) == "Clip 2020-07-21 at 11.27.06.mp4")
}

@Test func formatsSizesAndTimes() {
  #expect(Core.prettyBytes(0) == "0 B")
  #expect(Core.prettyBytes(999) == "999 B")
  #expect(Core.prettyBytes(1000) == "1 kB")
  #expect(Core.prettyBytes(1_337_000) == "1.34 MB")
  #expect(Core.prettyBytes(999_999) == "1 MB")
  #expect(formatTime(0) == "0:00")
  #expect(formatTime(75.9) == "1:15")
  #expect(formatTime(3725) == "01:02:05")
  #expect(Conversion.prettyMilliseconds(999) == "999ms")
  #expect(Conversion.prettyMilliseconds(181_000) == "3m")
}

@Test func writesStoresThroughATemporaryFile() throws {
  let directory = try temporaryDirectory("rekap-store")
  defer { try? FileManager.default.removeItem(atPath: directory) }
  let core = Core()
  _ = try core.call("configure", ["userData": .string("\(directory)/new/profile"), "home": "/Users/someone"])

  // The profile directory is made on first use, and nothing temporary stays behind
  #expect(try FileManager.default.contentsOfDirectory(atPath: "\(directory)/new/profile") == ["config.json"])
  let text = try String(contentsOfFile: "\(directory)/new/profile/config.json", encoding: .utf8)
  #expect(text.hasPrefix("{\n\t\"rekapturesDir\": \"/Users/someone/Movies/reKaptures\",\n\t\"showCursor\": true,"))

  // Settings another build wrote are kept, and what is unknown is left alone
  try #"{"showCursor": false, "somethingNewer": [1]}"#.write(toFile: "\(directory)/new/profile/config.json", atomically: false, encoding: .utf8)
  let settings = try core.call("configure", ["userData": .string("\(directory)/new/profile")])["settings"]
  #expect(settings?["showCursor"] == false)
  #expect(settings?["somethingNewer"] == [1])
  #expect(settings?["loopExports"] == true)
}
