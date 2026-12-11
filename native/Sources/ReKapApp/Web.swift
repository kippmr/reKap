// A reKap window: a page (renderer/out, built by Vite) in a WKWebView, whose `window.rekap`
// (renderer/preload) talks to Bridge.swift.
import AppKit
import WebKit

// MARK: - Serving the pages and local media

let rendererDirectory = Bundle.main.resourceURL!.appendingPathComponent("renderer", isDirectory: true)

// What a page may load
let contentSecurityPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: rekap-media:",
  "media-src rekap-media:", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].joined(separator: "; ")

let mimeTypes = [
  "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
  "json": "application/json", "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
  "gif": "image/gif", "apng": "image/apng", "webp": "image/webp", "woff2": "font/woff2",
  "mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "webm": "video/webm",
]

/// Pages can only load the local files the shell handed to them
@MainActor
enum Media {
  private static var allowed = Set<String>()

  static func allow(_ path: String?) {
    if let path { allowed.insert(URL(fileURLWithPath: path).standardizedFileURL.path) }
  }

  /// `path` as it was asked for: the core resolves it itself, and standardizing it here would turn
  /// `/private/tmp` into `/tmp`, which is not where the core knows the thumbnails to be
  static func isAllowed(_ path: String) -> Bool {
    allowed.contains(URL(fileURLWithPath: path).standardizedFileURL.path) || Core.bool("history.isThumbnail", ["filePath": path])
  }
}

/// `rekap://app/<window>/` is the renderer, `rekap-media://local/<absolute path>` a video or a picture
@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
  static let shared = SchemeHandler()

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else {
      task.didFailWithError(URLError(.badURL))
      return
    }

    if url.scheme == "rekap-media" {
      serveMedia(url, task)
    } else {
      serveRenderer(url, task)
    }
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

  private func respond(_ task: WKURLSchemeTask, _ url: URL, _ status: Int, _ headers: [String: String], _ data: Data = Data()) {
    task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
    task.didReceive(data)
    task.didFinish()
  }

  private func serveRenderer(_ url: URL, _ task: WKURLSchemeTask) {
    // `path` drops the trailing slash of a directory
    let relative = url.hasDirectoryPath || url.pathExtension.isEmpty ? url.path + "/index.html" : url.path
    let file = rendererDirectory.appendingPathComponent(relative).standardizedFileURL

    // Never outside the renderer
    guard url.scheme == "rekap", url.host == "app", file.path.hasPrefix(rendererDirectory.standardizedFileURL.path + "/"),
      let data = try? Data(contentsOf: file)
    else {
      debugLog("not served: \(url.absoluteString)")
      respond(task, url, 404, [:])
      return
    }

    var headers = [
      "Content-Type": mimeTypes[file.pathExtension.lowercased()] ?? "application/octet-stream",
      "Content-Length": String(data.count),
    ]

    if file.pathExtension == "html" {
      headers["Content-Security-Policy"] = contentSecurityPolicy
      headers["Cache-Control"] = "no-store"
    }

    respond(task, url, 200, headers, data)
  }

  private func serveMedia(_ url: URL, _ task: WKURLSchemeTask) {
    let path = url.path

    guard url.host == "local", !path.contains("/../"), Media.isAllowed(path) else {
      respond(task, url, 403, [:])
      return
    }

    guard let attributes = try? FileManager.default.attributesOfItem(atPath: path), let size = (attributes[.size] as? NSNumber)?.intValue,
      let handle = FileHandle(forReadingAtPath: path)
    else {
      respond(task, url, 404, [:])
      return
    }

    defer { try? handle.close() }

    var headers = [
      "Content-Type": mimeTypes[(path as NSString).pathExtension.lowercased()] ?? "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    ]

    // A video is asked for in ranges
    var start = 0
    var end = size - 1
    var isPartial = false

    if let range = task.request.value(forHTTPHeaderField: "Range"),
      let match = range.wholeMatch(of: #/bytes=(\d*)-(\d*)/#), !(match.1.isEmpty && match.2.isEmpty)
    {
      isPartial = true

      if match.1.isEmpty {
        start = max(0, size - (Int(match.2) ?? 0))
      } else {
        start = Int(match.1) ?? 0
        if let last = Int(match.2) { end = min(last, size - 1) }
      }

      if start > end || start >= size {
        respond(task, url, 416, headers.merging(["Content-Range": "bytes */\(size)"]) { $1 })
        return
      }
    }

    let length = max(0, end - start + 1)
    headers["Content-Length"] = String(length)
    if isPartial { headers["Content-Range"] = "bytes \(start)-\(end)/\(size)" }

    try? handle.seek(toOffset: UInt64(start))
    let data = length > 0 ? (try? handle.read(upToCount: length)) ?? Data() : Data()
    respond(task, url, isPartial ? 206 : 200, headers, task.request.httpMethod == "HEAD" ? Data() : data)
  }
}

// MARK: - Theme

private let systemColors: [String: NSColor] = [
  "control-background": .controlBackgroundColor, "control": .controlColor, "control-text": .controlTextColor,
  "disabled-control-text": .disabledControlTextColor, "find-highlight": .findHighlightColor, "grid": .gridColor,
  "header-text": .headerTextColor, "highlight": .highlightColor, "keyboard-focus-indicator": .keyboardFocusIndicatorColor,
  "label": .labelColor, "link": .linkColor, "placeholder-text": .placeholderTextColor, "quaternary-label": .quaternaryLabelColor,
  "scrubber-textured-background": .scrubberTexturedBackground, "secondary-label": .secondaryLabelColor,
  "selected-content-background": .selectedContentBackgroundColor, "selected-control": .selectedControlColor,
  "selected-control-text": .selectedControlTextColor, "selected-menu-item-text": .selectedMenuItemTextColor,
  "selected-text-background": .selectedTextBackgroundColor, "selected-text": .selectedTextColor, "separator": .separatorColor,
  "shadow": .shadowColor, "tertiary-label": .tertiaryLabelColor, "text-background": .textBackgroundColor, "text": .textColor,
  "under-page-background": .underPageBackgroundColor,
  "unemphasized-selected-content-background": .unemphasizedSelectedContentBackgroundColor,
  "unemphasized-selected-text-background": .unemphasizedSelectedTextBackgroundColor,
  "unemphasized-selected-text": .unemphasizedSelectedTextColor, "window-background": .windowBackgroundColor,
  "window-frame-text": .windowFrameTextColor,
]

@MainActor
enum Theme {
  static var isDark: Bool { NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }

  private static func hex(_ color: NSColor) -> String {
    var result = "00000000"
    // Dynamic colours resolve against the current appearance
    NSApp.effectiveAppearance.performAsCurrentDrawingAppearance {
      // A colour that is a pattern has no components (asking for them raises)
      guard let rgb = color.usingColorSpace(.sRGB) ?? color.cgColor.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil).flatMap(NSColor.init(cgColor:))?.usingColorSpace(.sRGB) else { return }
      result = String(
        format: "%02X%02X%02X%02X", Int((rgb.redComponent * 255).rounded()), Int((rgb.greenComponent * 255).rounded()),
        Int((rgb.blueComponent * 255).rounded()), Int((rgb.alphaComponent * 255).rounded()))
    }
    return result
  }

  static func state() -> [String: Any] {
    [
      "isDarkMode": isDark,
      "accentColor": hex(.controlAccentColor).lowercased(),
      "tint": UserDefaults.standard.string(forKey: "AppleAquaColorVariant") == "6" ? "graphite" : "blue",
      "systemColors": systemColors.mapValues { "#" + hex($0) },
    ]
  }

  private static var observation: NSKeyValueObservation?

  static func watch() {
    observation = NSApp.observe(\.effectiveAppearance) { _, _ in
      DispatchQueue.main.async { MainActor.assumeIsolated { Page.broadcast("theme.changed", state()) } }
    }

    for name in ["AppleColorPreferencesChangedNotification", "AppleAquaColorVariantChanged"] {
      DistributedNotificationCenter.default().addObserver(forName: Notification.Name(name), object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { Page.broadcast("theme.changed", state()) }
      }
    }
  }
}

// MARK: - The page

/// A borderless window can only take the keyboard if it says so
final class KeyWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}

@MainActor
final class Page: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, NSWindowDelegate {
  private(set) static var all: [Page] = []
  private static var nextId = 1

  // The preload and the selectors of the drag regions (see ../build.mjs)
  private static let preload = (try? String(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("preload.js"), encoding: .utf8)) ?? ""
  private static let dragRegions = (try? String(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("drag-regions.txt"), encoding: .utf8)) ?? ""

  let id: Int
  let kind: String
  let window: NSWindow
  let webView: WKWebView

  /// Per-kind arguments, and the state of an editor (`rekap.window.getState()`)
  var args: Any?
  private(set) var state: [String: Any]?

  private(set) var isReady = false
  private(set) var isClosed = false
  private var readyWaiters: [() -> Void] = []
  private var nextRequest = 0
  private var requests: [Int: (Result<Any?, Error>) -> Void] = [:]

  /// Remote states this page shows: "name\nid" → how many times it subscribed
  var subscriptions: [String: Int] = [:]

  var onClosed: [() -> Void] = []
  var onFocus: (() -> Void)?
  var onBlur: (() -> Void)?
  /// Asked before the window closes; closes it itself when the answer is yes
  var confirmClose: ((Page) -> Void)?
  /// The video of an editor, and whether its menu has “Save Original…”
  var video: Video?

  init(kind: String, window: NSWindow, args: Any? = nil, state: [String: Any]? = nil, hiddenUntilReady: Bool = true) {
    id = Page.nextId
    Page.nextId += 1
    self.kind = kind
    self.window = window
    self.args = args
    self.state = state

    let configuration = WKWebViewConfiguration()
    configuration.setURLSchemeHandler(SchemeHandler.shared, forURLScheme: "rekap")
    configuration.setURLSchemeHandler(SchemeHandler.shared, forURLScheme: "rekap-media")
    // The editor plays the recording as soon as it opens
    configuration.mediaTypesRequiringUserActionForPlayback = []

    webView = WKWebView(frame: window.contentLayoutRect, configuration: configuration)
    webView.setValue(false, forKey: "drawsBackground")
    webView.autoresizingMask = [.width, .height]
    webView.isInspectable = isDebugging

    super.init()

    let mask = window.styleMask
    let bootstrap: [String: Any] = [
      "app": ["name": App.name, "version": App.version, "isDevelopment": false],
      "settings": Settings.values,
      "flags": Settings.flags,
      "shortcuts": Settings.shortcutDefinitions,
      "theme": Theme.state(),
      "window": [
        "id": id, "kind": kind, "closable": mask.contains(.closable), "minimizable": mask.contains(.miniaturizable),
        "maximizable": mask.contains(.resizable), "isFocused": false, "args": args ?? NSNull(), "state": state ?? NSNull(),
      ],
    ]
    let source = "window.__rekapBootstrap = \(json(bootstrap)); window.__rekapDragRegions = \(json(Page.dragRegions));\n\(Page.preload)\n;window.webkit.messageHandlers.rekap.postMessage(JSON.stringify({type: 'up'}));"
    configuration.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "rekap")

    window.isReleasedWhenClosed = false
    window.delegate = self
    webView.navigationDelegate = self
    webView.uiDelegate = self
    Page.all.append(self)

    if hiddenUntilReady {
      // WebKit does not run a page's animation frames in a window that is not on screen, and the
      // pages wait for one before they say they are ready: the window is there, but cannot be
      // seen or clicked until then
      window.alphaValue = 0
      window.ignoresMouseEvents = true
      window.orderFrontRegardless()
    }

    webView.load(URLRequest(url: URL(string: "rekap://app/\(kind)/")!))
  }

  /// Puts the web view in the window, over the system's window material when `vibrant`
  func install(vibrant: Bool) {
    guard vibrant else {
      window.contentView = webView
      return
    }

    let effect = NSVisualEffectView(frame: window.contentLayoutRect)
    effect.material = .windowBackground
    effect.blendingMode = .behindWindow
    effect.state = .followsWindowActiveState
    effect.autoresizingMask = [.width, .height]
    webView.frame = effect.bounds
    effect.addSubview(webView)
    window.contentView = effect
  }

  static func broadcast(_ event: String, _ arguments: Any...) {
    for page in all {
      page.dispatch("rekap:event", [event] + arguments)
    }
  }

  static func find(kind: String) -> Page? { all.first { $0.kind == kind } }

  /// Whether the preload has run in the page: what is sent before that would be lost
  private var isBridgeUp = false
  private var queuedDispatches: [String] = []

  private func bridgeIsUp() {
    isBridgeUp = true
    queuedDispatches.forEach { webView.evaluateJavaScript($0, completionHandler: nil) }
    queuedDispatches = []
  }

  private func dispatch(_ channel: String, _ arguments: [Any]) {
    guard !isClosed else { return }
    let list = ([channel] + arguments).map { json($0) }.joined(separator: ", ")
    let script = "window.__rekapDispatch?.(\(list))"

    if isBridgeUp {
      webView.evaluateJavaScript(script, completionHandler: nil)
    } else {
      queuedDispatches.append(script)
    }
  }

  /// An event of `MainEvents` (renderer/common/bridge.ts)
  func send(_ event: String, _ arguments: Any...) {
    dispatch("rekap:event", [event] + arguments)
  }

  /// Asks the page for something and waits for its answer. The preload keeps the request until
  /// the page has a handler for it.
  func request(_ name: String, _ arguments: Any...) async throws -> Any? {
    if isClosed { throw ShellError("Cannot call “\(name)”: the window is gone") }
    let requestId = nextRequest
    nextRequest += 1

    return try await withCheckedThrowingContinuation { continuation in
      requests[requestId] = { continuation.resume(with: $0) }
      dispatch("rekap:request", [requestId, name] + arguments)
    }
  }

  func setState(_ partial: [String: Any]) {
    state = (state ?? [:]).merging(partial) { $1 }
    send("window.state", state ?? [:])
  }

  // MARK: Ready

  func markReady() {
    guard !isReady else { return }
    isReady = true
    readyWaiters.forEach { $0() }
    readyWaiters = []
  }

  /// Returns when the page has called `rekap.window.ready()`, or when it is clear that it never will
  func whenReady() async {
    if isReady || isClosed { return }

    // A page that neither finishes nor fails loading
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in self?.markReady() }
    await withCheckedContinuation { continuation in readyWaiters.append { continuation.resume() } }
  }

  /// Shows the window once the page has rendered
  func showWhenReady(activate: Bool = true) async {
    await whenReady()
    if !isClosed { show(activate: activate) }
  }

  func show(activate: Bool = true) {
    window.alphaValue = 1
    window.ignoresMouseEvents = false
    Dock.update()

    if window.isMiniaturized { window.deminiaturize(nil) }

    if activate {
      window.makeKeyAndOrderFront(nil)
      window.makeFirstResponder(webView)
      NSApp.activate(ignoringOtherApps: true)
      // The system may decline to activate an app that was not started by the user: the window comes forward all the same
      window.orderFrontRegardless()
    } else {
      window.orderFront(nil)
    }
  }

  var isVisible: Bool { !isClosed && window.isVisible && window.alphaValue > 0 }

  func close() {
    guard !isClosed else { return }
    // A sheet lets go of its window first
    if let parent = window.sheetParent { parent.endSheet(window) }
    window.close()
  }

  // MARK: What the page sends

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping @MainActor (Any?, String?) -> Void
  ) {
    // Only our own pages may talk to the bridge
    guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, url.scheme == "rekap", url.host == "app",
      let text = message.body as? String, let body = parse(text) as? [String: Any], let type = body["type"] as? String
    else {
      replyHandler(nil, "Request from an unknown sender")
      return
    }

    let arguments = body["args"] as? [Any] ?? []

    switch type {
    case "up":
      bridgeIsUp()
      replyHandler(nil, nil)
    case "invoke":
      let method = body["method"] as? String ?? ""
      Task { @MainActor in
        do {
          let result = try await Bridge.handle(self, method, arguments)
          replyHandler(json(result), nil)
        } catch {
          debugLog("\(method) failed: \(error.localizedDescription)")
          replyHandler(nil, error.localizedDescription)
        }
      }
    case "send":
      // The answer to `request`: (id, result, error message)
      if body["channel"] as? String == "rekap:response", let requestId = (arguments.first as? NSNumber)?.intValue,
        let finish = requests.removeValue(forKey: requestId)
      {
        if arguments.count > 2, let message = arguments[2] as? String {
          finish(.failure(ShellError(message)))
        } else {
          finish(.success(arguments.count > 1 ? arguments[1] : nil))
        }
      }
      replyHandler(nil, nil)
    case "drag":
      // A double click on the toolbar zooms, as the system does
      if (arguments.first as? NSNumber)?.intValue == 2 {
        if window.styleMask.contains(.resizable) { window.zoom(nil) }
      } else if let event = NSApp.currentEvent, window.isMovable {
        window.performDrag(with: event)
      }
      replyHandler(nil, nil)
    case "log":
      logWarning("page (\(kind)): " + json(arguments))
      replyHandler(nil, nil)
    default:
      replyHandler(nil, "Unknown message")
    }
  }

  // MARK: WKNavigationDelegate, WKUIDelegate

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    guard let url = action.request.url else { return .cancel }
    // Pages never leave the renderer
    return url.scheme == "rekap" && url.host == "app" ? .allow : .cancel
  }

  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    // `target="_blank"` links go to the browser
    if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme) {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  // If the page never says it is ready (it crashed while rendering), the window is shown anyway
  private func giveUpSoon() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.markReady() }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    debugLog("\(kind): loaded")
    giveUpSoon()
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    debugLog("\(kind): navigation failed: \(error)")
    giveUpSoon()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    debugLog("\(kind): navigation failed: \(error)")
    giveUpSoon()
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    markReady()
  }

  // MARK: NSWindowDelegate

  func windowDidBecomeKey(_ notification: Notification) {
    send("window.focus")
    onFocus?()
    Menus.updateApplicationMenu(for: self)
  }

  func windowDidResignKey(_ notification: Notification) {
    send("window.blur")
    onBlur?()
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    guard let confirmClose else { return true }
    confirmClose(self)
    return false
  }

  func windowWillClose(_ notification: Notification) {
    guard !isClosed else { return }
    isClosed = true
    Page.all.removeAll { $0 === self }
    webView.configuration.userContentController.removeScriptMessageHandler(forName: "rekap", contentWorld: .page)

    markReady()

    for finish in requests.values {
      finish(.failure(ShellError("The window was closed before it answered")))
    }
    requests = [:]

    let callbacks = onClosed
    onClosed = []
    callbacks.forEach { $0() }

    // After the window is really gone
    DispatchQueue.main.async {
      Dock.update()
      Menus.updateApplicationMenu(for: nil)
    }
  }
}

/// reKap lives in the menu bar, and gets a Dock icon while one of its windows is open
@MainActor
enum Dock {
  static func update() {
    let hasWindow = Page.all.contains { $0.kind != "cropper" && $0.isVisible }
    let policy: NSApplication.ActivationPolicy = hasWindow ? .regular : .accessory
    if NSApp.activationPolicy() != policy { NSApp.setActivationPolicy(policy) }
  }
}
