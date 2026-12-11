// The video history against real files: saving, moving, deleting, and what the page may do with
// an entry in each case.
import Foundation
import Testing

@testable import ReKapCore

private struct Profile {
  let directory: String
  let core = Core()

  init() throws {
    directory = try temporaryDirectory("rekap-history")
    _ = try core.call("configure", ["userData": .string("\(directory)/profile"), "home": .string(directory)])
  }

  func file(_ name: String, _ content: String = "video") throws -> String {
    let path = "\(directory)/\(name)"
    try FileManager.default.createDirectory(atPath: Path.dirname(path), withIntermediateDirectories: true)
    try content.write(toFile: path, atomically: false, encoding: .utf8)
    return path
  }

  func add(_ id: String, _ filePath: String, thumbnail: String? = nil) throws -> Bool {
    try core.call(
      "history.add",
      [
        "id": .string(id), "filePath": .string(filePath), "format": "mp4", "width": 640, "height": 480, "fps": 30, "duration": 2.5,
        "thumbnailPath": thumbnail.map(JSON.string),
      ]
    ).bool ?? false
  }

  /// Both steps, with the app's part (finding a file by its identity) played by `found`
  func state(found: [String: String] = [:]) throws -> [JSON] {
    let candidates = try core.call("history.candidates").array ?? []
    return try core.call("history.state", ["located": located(candidates, found)]).array ?? []
  }

  func located(_ candidates: [JSON], _ found: [String: String]) -> JSON {
    .array(candidates.map { ["id": $0["id"], "filePath": found[asString($0["id"])].map(JSON.string) ?? .null] })
  }

  func action(_ action: String, _ id: String, found: [String: String] = [:]) throws -> JSON {
    let candidates = try core.call("history.candidates").array ?? []
    return try core.call("history.action", ["action": .string(action), "videoId": .string(id), "located": located(candidates, found)])
  }

  func remove() { try? FileManager.default.removeItem(atPath: directory) }
}

@Test func remembersSavedVideosNewestFirst() throws {
  let profile = try Profile()
  defer { profile.remove() }

  #expect(try profile.add("a", profile.file("a.mp4", "12345")))
  #expect(try profile.add("b", profile.file("b.mp4")))
  #expect(try profile.add("gone", "\(profile.directory)/never-existed.mp4") == false)

  let state = try profile.state()
  #expect(state.map { $0["id"] } == ["b", "a"])
  #expect(state[1]["fileSize"] == 5)
  #expect(state[1]["location"] == ["status": "available"])
  // The identity is for finding the file again, not for the page
  #expect(state[1]["identity"] == nil)
  #expect(state[1]["thumbnailPath"] == nil)

  let stored = try JSON(parsing: String(contentsOfFile: "\(profile.directory)/profile/video-history.json", encoding: .utf8))
  #expect(stored["videos"]?.array?.first?["identity"]?["inode"]?.number != nil)
}

@Test func savingOverAFileReplacesItsEntry() throws {
  let profile = try Profile()
  defer { profile.remove() }

  let thumbnails = try #require(try profile.core.call("history.thumbnailsDirectory").string)
  let oldThumbnail = try profile.file("profile/video-history/old.jpg")
  #expect(Path.dirname(oldThumbnail) == thumbnails)

  let path = try profile.file("a.mp4")
  #expect(try profile.add("first", path, thumbnail: oldThumbnail))
  #expect(try profile.add("second", path))

  #expect(try profile.state().map { $0["id"] } == ["second"])
  #expect(!FileManager.default.fileExists(atPath: oldThumbnail))
}

@Test func tellsMovedFromMissing() throws {
  let profile = try Profile()
  defer { profile.remove() }

  let path = try profile.file("a.mp4")
  #expect(try profile.add("a", path))

  let moved = "\(profile.directory)/.Trash/a.mp4"
  try FileManager.default.createDirectory(atPath: Path.dirname(moved), withIntermediateDirectories: true)
  try FileManager.default.moveItem(atPath: path, toPath: moved)

  let candidates = try profile.core.call("history.candidates").array ?? []
  let status = try #require(Files.status(moved))
  #expect(candidates == [["id": "a", "key": .string("\(Int(status.device)):\(Int(status.inode))")]])

  // Not found by the app
  #expect(try profile.state()[0]["location"] == ["status": "missing"])
  // Found
  #expect(try profile.state(found: ["a": moved])[0]["location"] == ["status": "moved", "filePath": .string(moved), "isInTrash": true])

  // Another file at the path the app found: the inode was reused
  let other = try profile.file("other.mp4")
  #expect(try profile.state(found: ["a": other])[0]["location"] == ["status": "missing"])
}

@Test func onlyOffersWhatTheLocationAllows() throws {
  let profile = try Profile()
  defer { profile.remove() }

  let path = try profile.file("a.mp4")
  #expect(try profile.add("a", path))

  #expect(try profile.action("open", "a") == ["effect": "open", "filePath": .string(path)])
  #expect(try profile.action("showInFolder", "a") == ["effect": "reveal", "filePath": .string(path)])
  #expect(try profile.action("copyPath", "a") == ["effect": "copy", "text": .string(path)])
  #expect(try profile.action("open", "unknown") == ["effect": "none"])
  #expect(try profile.action("launch", "a") == ["effect": "none"])

  let moved = "\(profile.directory)/moved.mp4"
  try FileManager.default.moveItem(atPath: path, toPath: moved)

  // A moved file is shown, never opened; a missing one is neither
  #expect(try profile.action("open", "a", found: ["a": moved]) == ["effect": "none"])
  #expect(try profile.action("showInFolder", "a", found: ["a": moved]) == ["effect": "reveal", "filePath": .string(moved)])
  #expect(try profile.action("showInFolder", "a") == ["effect": "none"])
  #expect(try profile.action("copyPath", "a") == ["effect": "copy", "text": .string(path)])
}

@Test func removingDeletesOnlyItsOwnThumbnails() throws {
  let profile = try Profile()
  defer { profile.remove() }

  let ours = try profile.file("profile/video-history/a.jpg")
  let theirs = try profile.file("pictures/b.jpg")
  #expect(try profile.add("a", profile.file("a.mp4"), thumbnail: ours))
  #expect(try profile.add("b", profile.file("b.mp4"), thumbnail: theirs))
  #expect(try profile.add("c", profile.file("c.mp4")))

  #expect(try profile.action("remove", "a") == ["effect": "changed"])
  #expect(try profile.state().map { $0["id"] } == ["c", "b"])
  #expect(!FileManager.default.fileExists(atPath: ours))

  #expect(try profile.action("clear", "") == ["effect": "changed"])
  #expect(try profile.state().isEmpty)
  #expect(FileManager.default.fileExists(atPath: theirs))
  // The videos themselves are never touched
  #expect(FileManager.default.fileExists(atPath: "\(profile.directory)/b.mp4"))
}

@Test func onlyThumbnailsAreServedAsPictures() throws {
  let profile = try Profile()
  defer { profile.remove() }
  let thumbnails = "\(profile.directory)/profile/video-history"
  let isThumbnail = { (path: String) in try profile.core.call("history.isThumbnail", ["filePath": .string(path)]) == true }

  #expect(try isThumbnail("\(thumbnails)/a.jpg"))
  #expect(try !isThumbnail("\(thumbnails)/a.png"))
  #expect(try !isThumbnail("\(thumbnails)/nested/a.jpg"))
  #expect(try !isThumbnail("\(thumbnails)/../config.jpg"))
  #expect(try isThumbnail("\(thumbnails)/nested/../a.jpg"))
  #expect(try !isThumbnail("/etc/passwd"))
}

@Test func keepsFiveHundredEntries() throws {
  let profile = try Profile()
  defer { profile.remove() }

  let videos = (0..<500).map { index -> JSON in ["id": .string("old-\(index)"), "filePath": .string("/nowhere/\(index).mp4")] }
  try FileManager.default.createDirectory(atPath: "\(profile.directory)/profile", withIntermediateDirectories: true)
  try (["videos": .array(videos)] as JSON).stringified().write(
    toFile: "\(profile.directory)/profile/video-history.json", atomically: false, encoding: .utf8)

  #expect(try profile.add("new", profile.file("new.mp4")))
  let state = try profile.state()
  #expect(state.count == 500)
  #expect(state.first?["id"] == "new")
  #expect(state.last?["id"] == "old-498")
}

@Test func survivesAFileEditedByHand() throws {
  let profile = try Profile()
  defer { profile.remove() }
  try FileManager.default.createDirectory(atPath: "\(profile.directory)/profile", withIntermediateDirectories: true)
  let path = "\(profile.directory)/profile/video-history.json"

  for content in ["", "not json", "[]", #"{"videos": 3}"#, #"{"videos": [null, 1, {"id": "x"}, {"filePath": 4}]}"#] {
    try content.write(toFile: path, atomically: false, encoding: .utf8)
    #expect(try profile.state().isEmpty)
  }
}
