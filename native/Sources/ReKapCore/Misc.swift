// The smaller pieces: the recordings of this session, which applications were recorded most, what
// an error dialog says, links and names.
import Foundation

extension Core {
  static let repositoryUrl = "https://github.com/kippmr/reKap"
  static let supportedVideoExtensions = ["mp4", "mov", "m4v"]

  // MARK: - The recordings of this session (`recording-history.json`)

  private func readRecordings(_ store: JSONObject) -> [JSON] {
    asList(store["recordings"])
      .filter { $0.object != nil }
      .map { ["filePath": .string(asString($0["filePath"])), "name": .string(asString($0["name"])), "date": .string(asString($0["date"]))] }
      .filter { Files.exists(asString($0["filePath"])) }
  }

  /// A recording has started: remembered until it is stopped, so it can be recovered after a crash
  func setCurrentRecording(_ args: JSON) {
    var store = readStore("recording-history")
    store["activeRecording"] = [
      "filePath": .string(asString(args["filePath"])),
      "name": .string(asString(args["name"])),
      "date": .string(isoDate(now())),
      "recordingOptions": .object(asObject(args["recordingOptions"])),
      "plugins": [:],
    ]
    writeStore("recording-history", store)
  }

  /// The recording is over: it moves to the recordings that are deleted when reKap quits
  func stopCurrentRecording(_ name: String) {
    var store = readStore("recording-history")
    guard let active = store["activeRecording"], active.object != nil else { return }

    let stopped: JSON = [
      "filePath": .string(asString(active["filePath"])),
      "name": .string(name.isEmpty ? asString(active["name"]) : name),
      "date": .string(isoDate(now())),
    ]

    let recordings = ([stopped] + readRecordings(store)).filter { Files.exists(asString($0["filePath"])) }
    store["activeRecording"] = nil
    store["recordings"] = .array(recordings)
    writeStore("recording-history", store)
  }

  /// The recording a crash left behind, with whether its file is still there, or `null`
  func activeRecording() -> JSON {
    guard var active = readStore("recording-history")["activeRecording"]?.object else { return .null }
    active["exists"] = .bool(Files.exists(asString(active["filePath"])))
    return .object(active)
  }

  /// Not the entry of a recording that was started in the meantime
  func clearActiveRecording(_ filePath: String) {
    var store = readStore("recording-history")

    if let active = store["activeRecording"]?.object, active["filePath"]?.string == filePath {
      store["activeRecording"] = nil
      writeStore("recording-history", store)
    }
  }

  /// Deletes the recordings of this session. One file that cannot be deleted does not keep the others around.
  func cleanPastRecordings() {
    var store = readStore("recording-history")

    for recording in readRecordings(store) {
      Files.remove(asString(recording["filePath"]))
    }

    store["recordings"] = []
    writeStore("recording-history", store)
  }

  // MARK: - The applications of “record this window” (`usage-history.json`)

  private static let ownNames = ["reKap", "reKap Beta"]

  /// The helper reports an empty bundle identifier for applications without one
  private static func usageKey(_ window: JSON) -> String {
    let bundleId = asString(window["bundleId"])
    return bundleId.isEmpty ? asString(window["ownerName"]) : bundleId
  }

  /// One entry per application of `windows` (ordered front to back): the one used last first,
  /// then by how often it was recorded.
  func sortWindows(_ windows: [JSON], ownPid: Double) -> [JSON] {
    let usageHistory = asObject(readStore("usage-history")["appUsage"])
    var seenApps = Set<Double>()
    var maxLastUsed = 0.0
    var entries: [(window: JSON, count: Double, lastUsed: Double)] = []

    for window in windows where window.object != nil {
      let pid = asNumber(window["pid"])
      if pid == ownPid || Core.ownNames.contains(asString(window["ownerName"])) || seenApps.contains(pid) { continue }
      seenApps.insert(pid)

      let usage = usageHistory[Core.usageKey(window)]
      let lastUsed = asNumber(usage?["lastUsed"])
      maxLastUsed = max(maxLastUsed, lastUsed)
      entries.append((window, asNumber(usage?["count"]), lastUsed))
    }

    return stableSorted(entries) { a, b in
      if a.lastUsed == maxLastUsed { return -1 }
      if b.lastUsed == maxLastUsed { return 1 }
      return b.count - a.count
    }.map(\.window)
  }

  func recordWindowUsage(_ window: JSONObject, _ now: Double) {
    var store = readStore("usage-history")
    var usageHistory = asObject(store["appUsage"])
    let key = Core.usageKey(.object(window))

    usageHistory[key] = ["count": .number(asNumber(usageHistory[key]?["count"]) + 1), "lastUsed": .number(now)]
    store["appUsage"] = .object(usageHistory)
    writeStore("usage-history", store)
  }

  // MARK: - Errors and feedback

  private static let errorsToIgnore = [
    Pattern("net::ERR_CONNECTION_TIMED_OUT"), Pattern("net::ERR_NETWORK_IO_SUSPENDED"), Pattern("net::ERR_CONNECTION_CLOSED"),
  ]

  private static let trailingSlashes = Pattern("/+$")

  private static func issueUrl(title: String, body: String) -> String {
    let parameters = (title.isEmpty ? [] : ["title=\(encodeURIComponent(title))"]) + (body.isEmpty ? [] : ["body=\(encodeURIComponent(body))"])
    return "\(trailingSlashes.replacing(repositoryUrl, with: ""))/issues/new\(parameters.isEmpty ? "" : "?" + parameters.joined(separator: "&"))"
  }

  private var versions: String {
    """
    **macOS version:**    \(environment.systemVersion)
    **reKap version:**      \(environment.appVersion)
    """
  }

  /// What reKap's error dialog shows for an error (`name`, `message`, `stack`, and optionally
  /// `title`), or `null` for the errors that are not worth one.
  func errorDialog(_ args: JSON) -> JSON {
    let name = asString(args["name"], "Error")
    let message = asString(args["message"], "Unknown error")
    let title = asString(args["title"], name)
    let detail = asString(args["stack"], "\(name): \(message)")

    if Core.errorsToIgnore.contains(where: { $0.matches("\(title)\n\(detail)") }) { return .null }

    let body = """

      <!--
      Thank you for helping us test reKap. Your feedback helps us make reKap better for everyone!
      -->

      \(versions)

      ```
      \(title)

      \(detail)
      ```

      <!-- If you have additional information, enter it below. -->

      """

    return [
      "title": .string(title),
      "detail": .string(detail),
      "copyText": .string("\(title)\n\(detail)"),
      "issueUrl": .string(Core.issueUrl(title: title, body: body)),
    ]
  }

  func feedbackUrl() -> String {
    Core.issueUrl(
      title: "",
      body: """

        <!--
        Thank you for helping us test reKap. Your feedback helps us make reKap better for everyone!

        Before you continue; please make sure you've searched our existing issues to avoid duplicates. When you're ready to open a new issue, include as much information as possible. You can use the handy template below for bug reports.

        Step to reproduce:    If applicable, provide steps to reproduce the issue you're having.
        Current behavior:     A description of how reKap is currently behaving.
        Expected behavior:    How you expected reKap to behave.
        Workaround:           A workaround for the issue if you've found on. (this will help others experiencing the same issue!)
        -->

        \(versions)

        #### Steps to reproduce

        #### Current behavior

        #### Expected behavior

        #### Workaround

        <!-- If you have additional information, enter it below. -->

        """)
  }

  // MARK: - Links and names

  private static let deepLink = Pattern(#"^(?:rekap|kap)://([^/?#]*)/?([^?#]*)(.*)$"#)
  private static let routes = ["plugins", "history", "preferences", "install-plugin", "configure-plugin"]

  /// `rekap://history`, `rekap://install-plugin/<name>`, ...: the route and what follows it, or `null` for anything else
  static func parseDeepLink(_ url: String) -> JSON {
    guard let match = deepLink.first(url), let route = match[1], routes.contains(route) else { return .null }
    return ["route": .string(route), "path": .string(match[2] ?? ""), "suffix": .string(match[3] ?? "")]
  }

  /// `reKapture 2020-07-21 at 11.27.26`, in local time
  func timestampedName(_ title: String, _ fileExtension: String) -> String {
    let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: now())
    let pad = { (value: Int?) in String(format: "%02d", value ?? 0) }
    return
      "\(title) \(parts.year ?? 0)-\(pad(parts.month))-\(pad(parts.day)) at \(pad(parts.hour)).\(pad(parts.minute)).\(pad(parts.second))\(fileExtension)"
  }
}
