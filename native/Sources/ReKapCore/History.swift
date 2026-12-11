// The video history (`video-history.json`): what was saved, and where each file is now.
//
// Finding a file that was moved is the app's part: reading the history takes two steps, with the
// app's answer to the first handed in to the second.
import Foundation

extension Core {
  private static let maxEntries = 500

  private var historyPath: String { Path.join(environment.userData, "video-history.json") }
  var thumbnailsDirectory: String { Path.join(environment.userData, "video-history") }

  private func readVideos() -> [JSONObject] {
    guard let text = try? String(contentsOfFile: historyPath, encoding: .utf8), let parsed = try? JSON(parsing: text) else { return [] }
    // The file can be edited by hand
    return asList(parsed["videos"]).compactMap(\.object).filter { $0["filePath"]?.string != nil }
  }

  private func writeVideos(_ list: [JSONObject]) {
    writeStore("video-history", JSONObject([("videos", .array(list.map { .object($0) }))]))
  }

  private func removeThumbnails(_ list: [JSONObject]) {
    // Only ever our own files
    for video in list {
      if let thumbnailPath = video["thumbnailPath"]?.string, Path.dirname(thumbnailPath) == thumbnailsDirectory {
        Files.remove(thumbnailPath)
      }
    }
  }

  private static func isInTrash(_ filePath: String) -> Bool {
    filePath.split(separator: "/").contains { $0 == ".Trash" || $0 == ".Trashes" }
  }

  private func locate(_ stored: JSONObject, isPresent: Bool, located: [JSON]) -> JSON {
    if isPresent { return ["status": "available"] }

    // An inode number is reused once its file is deleted: the creation time tells the files apart
    if let identity = stored["identity"]?.object, let found = located.first(where: { $0["id"] == stored["id"] }),
      let movedTo = found["filePath"]?.string, let status = Files.status(movedTo), .number(status.birthtimeMs) == identity["birthtimeMs"]
    {
      return ["status": "moved", "filePath": .string(movedTo), "isInTrash": .bool(Core.isInTrash(movedTo))]
    }

    return ["status": "missing"]
  }

  /// Step two: the history with where each file is now, newest first. `located` is the app's
  /// answer to the candidates: `{id, filePath}` with `null` for a file it did not find.
  func historyState(_ located: [JSON]) -> [JSON] {
    videos.indices.map { index in
      let stored = videos[index]
      var video = JSONObject()

      // Without the file identity, which is of no use to the page
      for key in ["id", "filePath", "format", "width", "height", "fps", "duration", "fileSize", "savedAt", "thumbnailPath"] {
        video[key] = stored[key]
      }

      video["location"] = locate(stored, isPresent: present[index], located: located)
      return .object(video)
    }
  }

  /// Step one: reads the file and returns the entries whose file is no longer where it was
  /// saved, for the app to find by identity (`key` is `<device>:<inode>`).
  func historyCandidates() -> JSON {
    videos = readVideos()
    present = videos.map { Files.isFile(asString($0["filePath"])) }

    return .array(
      videos.indices.compactMap { index in
        guard !present[index], let identity = videos[index]["identity"]?.object else { return nil }
        return ["id": videos[index]["id"], "key": .string("\(jsDescription(identity["device"])):\(jsDescription(identity["inode"]))")]
      })
  }

  /// An action of the page on one video (`open`, `showInFolder`, `copyPath`, `remove`) or on all of
  /// them (`clear`), after the two steps above. Returns what the app has to carry out.
  func historyAction(_ action: String, videoId: String, located: [JSON]) -> JSON {
    if action == "clear" {
      removeThumbnails(videos)
      writeVideos([])
      return ["effect": "changed"]
    }

    if action == "remove" {
      removeThumbnails(videos.filter { $0["id"]?.string == videoId })
      writeVideos(videos.filter { $0["id"]?.string != videoId })
      return ["effect": "changed"]
    }

    guard let video = historyState(located).first(where: { $0["id"]?.string == videoId }) else { return ["effect": "none"] }
    let status = asString(video["location"]?["status"])
    let filePath = asString(video["filePath"])
    let current = status == "moved" ? asString(video["location"]?["filePath"]) : filePath

    // Only what the history itself lists is ever opened, and only while it is where it was saved
    if action == "open", status == "available" { return ["effect": "open", "filePath": .string(filePath)] }
    if action == "showInFolder", status != "missing" { return ["effect": "reveal", "filePath": .string(current)] }
    if action == "copyPath" { return ["effect": "copy", "text": .string(current)] }
    return ["effect": "none"]
  }

  /// Whether the page may load this file as a picture: only the thumbnails the history keeps
  func isThumbnailPath(_ filePath: String) -> Bool {
    Path.dirname(Path.resolve(filePath)) == thumbnailsDirectory && Path.extname(filePath) == ".jpg"
  }

  /// Remembers a video that was just saved (“Save to Disk”, “Save Original…”). `entry` is the
  /// video with its `id` and, when the app could make one, its `thumbnailPath`.
  func addSavedVideo(_ entry: JSON) -> Bool {
    let filePath = asString(entry["filePath"])
    guard let status = Files.status(filePath) else { return false }
    let thumbnailPath = asString(entry["thumbnailPath"])

    let stored = JSONObject([
      ("id", .string(asString(entry["id"]))),
      ("filePath", .string(filePath)),
      ("format", .string(asString(entry["format"]))),
      ("width", .number(asNumber(entry["width"]))),
      ("height", .number(asNumber(entry["height"]))),
      ("fps", .number(asNumber(entry["fps"]))),
      ("duration", .number(asNumber(entry["duration"]))),
      ("fileSize", .number(status.size)),
      ("savedAt", .string(isoDate(now()))),
      ("thumbnailPath", thumbnailPath.isEmpty ? nil : .string(thumbnailPath)),
      ("identity", ["device": .number(status.device), "inode": .number(status.inode), "birthtimeMs": .number(status.birthtimeMs)]),
    ])

    // Saving over a file replaces it: its previous entry describes a file that no longer exists
    let previous = readVideos()
    let replaced = previous.filter { $0["filePath"]?.string == filePath }
    let list = [stored] + previous.filter { $0["filePath"]?.string != filePath }

    removeThumbnails(replaced + list.dropFirst(Core.maxEntries))
    writeVideos(Array(list.prefix(Core.maxEntries)))
    return true
  }
}
