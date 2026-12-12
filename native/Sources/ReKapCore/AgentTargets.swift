// From what an agent asked to record to what the recorder is told to record. Everything here is
// a function of its arguments: the displays and windows are listed by the app.
import Foundation

public struct AgentRect: Equatable, Sendable {
  public var x: Double
  public var y: Double
  public var width: Double
  public var height: Double

  public init(x: Double, y: Double, width: Double, height: Double) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
  }

  public init(_ value: JSON?) {
    self.init(x: asNumber(value?["x"]), y: asNumber(value?["y"]), width: asNumber(value?["width"]), height: asNumber(value?["height"]))
  }

  public var json: JSON { ["x": .number(x), "y": .number(y), "width": .number(width), "height": .number(height)] }

  var area: Double { max(width, 0) * max(height, 0) }

  func intersection(_ other: AgentRect) -> AgentRect {
    let left = max(x, other.x)
    let top = max(y, other.y)
    return AgentRect(x: left, y: top, width: min(x + width, other.x + other.width) - left, height: min(y + height, other.y + other.height) - top)
  }

  func relative(to origin: AgentRect) -> AgentRect { AgentRect(x: x - origin.x, y: y - origin.y, width: width, height: height) }
}

public struct AgentDisplay: Equatable, Sendable {
  public var displayId: Double
  public var name: String
  public var isMain: Bool
  /// Global points with a top-left origin, the main display at 0,0
  public var bounds: AgentRect
  /// Pixels per point
  public var scale: Double

  public init(displayId: Double, name: String = "", isMain: Bool = false, bounds: AgentRect, scale: Double = 2) {
    self.displayId = displayId
    self.name = name
    self.isMain = isMain
    self.bounds = bounds
    self.scale = scale
  }

  public var json: JSON {
    ["displayId": .number(displayId), "name": .string(name), "isMain": .bool(isMain), "bounds": bounds.json, "scale": .number(scale)]
  }
}

public struct AgentWindow: Equatable, Sendable {
  public var windowId: Double
  public var app: String
  public var bundleId: String
  /// Empty when reKap is not allowed to record the screen
  public var title: String
  /// Global points, like the bounds of a display
  public var bounds: AgentRect
  /// The display most of the window is on
  public var displayId: Double

  public init(windowId: Double, app: String, bundleId: String = "", title: String = "", bounds: AgentRect, displayId: Double = 0) {
    self.windowId = windowId
    self.app = app
    self.bundleId = bundleId
    self.title = title
    self.bounds = bounds
    self.displayId = displayId
  }

  public var json: JSON {
    [
      "windowId": .number(windowId), "app": .string(app), "bundleId": .string(bundleId), "title": .string(title), "bounds": bounds.json,
      "displayId": .number(displayId),
    ]
  }
}

/// What a target turned out to be, once the display or the window was found
public enum ResolvedTarget: Equatable, Sendable {
  case display(displayId: Double, bounds: AgentRect)
  case region(displayId: Double, region: AgentRect)
  case window(AgentWindow)

  public var json: JSON {
    switch self {
    case .display(let displayId, let bounds): ["type": "display", "displayId": .number(displayId), "bounds": bounds.json]
    case .region(let displayId, let region): ["type": "region", "displayId": .number(displayId), "region": region.json]
    case .window(let window):
      [
        "type": "window", "windowId": .number(window.windowId), "app": .string(window.app), "title": .string(window.title),
        "displayId": .number(window.displayId), "bounds": window.bounds.json,
      ]
    }
  }
}

/// What the recorder is told: a rectangle of a display, or a window (the rectangle is then where it is on the display)
public struct RecordingSource: Equatable, Sendable {
  public var displayId: Double
  public var windowId: Double?
  public var bounds: AgentRect
}

public struct AgentTargets: Equatable, Sendable {
  public var displays: [AgentDisplay]
  /// Front to back
  public var windows: [AgentWindow]

  /// What the helper lists (`displays`, `windows`), without reKap's own windows
  public init(displays: [JSON], windows: [JSON], ownPid: Double) {
    let displays = displays.map {
      AgentDisplay(
        displayId: asNumber($0["id"]), name: asString($0["name"]), isMain: asBoolean($0["isMain"]), bounds: AgentRect($0["bounds"]),
        scale: asNumber($0["scale"], 1))
    }

    let windows = windows.filter { asNumber($0["pid"]) != ownPid && !Core.ownNames.contains(asString($0["ownerName"])) }.map { window in
      let bounds = AgentRect(window["bounds"])
      return AgentWindow(
        windowId: asNumber(window["windowId"]), app: asString(window["ownerName"]), bundleId: asString(window["bundleId"]),
        title: asString(window["title"]), bounds: bounds, displayId: AgentTargets.display(of: bounds, among: displays)?.displayId ?? 0)
    }

    self.init(displays: displays, windows: windows)
  }

  public init(displays: [AgentDisplay], windows: [AgentWindow]) {
    self.displays = displays
    self.windows = windows
  }

  public var json: JSON { ["displays": .array(displays.map(\.json)), "windows": .array(windows.map(\.json))] }

  private static func main(_ displays: [AgentDisplay]) -> AgentDisplay? { displays.first(where: \.isMain) ?? displays.first }

  /// The display most of `bounds` is on
  public static func display(of bounds: AgentRect, among displays: [AgentDisplay]) -> AgentDisplay? {
    displays.reduce(nil as AgentDisplay?) { best, display in
      display.bounds.intersection(bounds).area > (best?.bounds.intersection(bounds).area ?? 0) ? display : best
    } ?? main(displays)
  }

  private func display(_ displayId: Double?) throws -> AgentDisplay {
    guard let display = displayId.map({ id in displays.first { $0.displayId == id } }) ?? AgentTargets.main(displays) else {
      throw AgentError(
        .notFound, displayId.map { "There is no display with the id \(jsString($0))" } ?? "There is no display to record")
    }

    return display
  }

  private static func normalize(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

  /// The frontmost window the query describes. An application whose name is exactly `app` wins
  /// over one that only contains it (“Code” is not “Xcode”).
  public func window(windowId: Double? = nil, app: String? = nil, title: String? = nil) -> AgentWindow? {
    if let windowId { return windows.first { $0.windowId == windowId } }

    let normalize = AgentTargets.normalize
    let names = { (window: AgentWindow) in [window.app, window.bundleId].map(normalize) }
    let hasTitle = { (window: AgentWindow) in title.map { normalize(window.title).contains(normalize($0)) } ?? true }
    let isApp = { (window: AgentWindow) in app.map { names(window).contains(normalize($0)) } ?? true }
    let isLikeApp = { (window: AgentWindow) in app.map { app in names(window).contains { $0.contains(normalize(app)) } } ?? false }

    return windows.first { isApp($0) && hasTitle($0) } ?? windows.first { isLikeApp($0) && hasTitle($0) }
  }

  private func resolveWindow(_ target: JSON) throws -> (ResolvedTarget, RecordingSource) {
    let windowId = target["windowId"]?.number
    let app = target["app"]?.string
    let title = target["title"]?.string

    guard windowId != nil || app != nil || title != nil else {
      throw AgentError(.invalidParams, "A window target needs `app`, `title` or `windowId`")
    }

    guard var window = window(windowId: windowId, app: app, title: title) else {
      let query = [
        windowId.map { "the id \(jsString($0))" }, app.map { "the application “\($0)”" }, title.map { "“\($0)” in its title" },
      ].compactMap { $0 }.joined(separator: " and ")

      let open = windows.map(\.app).reduce(into: [String]()) { names, name in if !names.contains(name) { names.append(name) } }

      throw AgentError(
        .notFound, "No open window has \(query)",
        hint:
          "These applications have a window on screen: \(open.isEmpty ? "none" : open.joined(separator: ", ")). A minimized or hidden window cannot be recorded. Call list_targets for the windows and their titles."
      )
    }

    let display = try display(window.displayId)
    window.displayId = display.displayId
    return (.window(window), RecordingSource(displayId: display.displayId, windowId: window.windowId, bounds: window.bounds.relative(to: display.bounds)))
  }

  /// Finds what `target` describes among the displays and windows there are.
  ///
  /// Throws an `AgentError`: `invalid-params` for a target that says too little, `not-found` when there is nothing like it.
  public func resolve(_ target: JSON) throws -> (target: ResolvedTarget, source: RecordingSource) {
    let type = asString(target["type"])
    if type == "window" { return try resolveWindow(target) }

    if type == "region", target["region"] == nil {
      throw AgentError(.invalidParams, "A region target needs `region`: {x, y, width, height}")
    }

    let display = try display(target["displayId"]?.number)
    let whole = AgentRect(x: 0, y: 0, width: display.bounds.width, height: display.bounds.height)

    // A whole display is recorded whole, whatever else was sent along
    guard type == "region" else {
      return (.display(displayId: display.displayId, bounds: display.bounds), RecordingSource(displayId: display.displayId, bounds: whole))
    }

    let region = whole.intersection(AgentRect(target["region"]))

    guard region.area > 0 else {
      throw AgentError(
        .invalidParams, "The region is outside of the display, which is \(jsString(whole.width)) by \(jsString(whole.height)) points",
        hint: "A region is in points from the top-left corner of its display. Call list_targets for the size of the displays.")
    }

    return (.region(displayId: display.displayId, region: region), RecordingSource(displayId: display.displayId, bounds: region))
  }
}
