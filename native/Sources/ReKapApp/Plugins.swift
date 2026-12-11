// Plugins: packages from npm that add destinations to the export menu.
//
// reKap installs them itself. There is no npm and no Node: a plugin is the one script its
// package.json names, downloaded from the registry, checked against the registry's hash and
// unpacked. Nothing of the package is run at install time and its dependencies are not
// installed (a plugin is bundled into one file before it is published).
//
// The script runs in JavaScriptCore, with nothing of the system in reach but what `PluginRun`
// hands it: the exported file as the body of a request to a host the plugin declared, its own
// settings, and (when declared) the clipboard and notifications.
import AppKit
import CryptoKit
import JavaScriptCore
import ReKapCore

@MainActor
enum Plugins {
  /// Where plugins come from. Another registry (a mirror, a test) can stand in for npm.
  static var registry: String {
    let custom = ProcessInfo.processInfo.environment["REKAP_PLUGIN_REGISTRY"] ?? ""
    return custom.isEmpty ? "https://registry.npmjs.org" : custom.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
  }

  private static let maximumPackageSize = 20 * 1024 * 1024
  private static let pathCharacters = CharacterSet.alphanumerics.union(.init(charactersIn: "-._~@"))

  private static func fetch(_ url: String) async throws -> [String: Any] {
    guard let url = URL(string: url) else { throw ShellError("npm did not answer") }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "accept")
    let (data, response) = try await URLSession.shared.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ShellError("npm did not answer") }
    return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
  }

  /// The latest package.json of a package, as the registry has it
  private static func latest(_ name: String) async throws -> [String: Any] {
    // A scoped name is one path component: `@scope%2Fname`
    guard let encoded = name.addingPercentEncoding(withAllowedCharacters: pathCharacters) else { throw ShellError("“\(name)” is not the name of a package") }
    return try await fetch("\(registry)/\(encoded)/latest")
  }

  /// The plugins that can be installed: the packages with the keyword `rekap-plugin`
  static func fromNpm() async throws -> Any {
    let search = try await fetch("\(registry)/-/v1/search?text=keywords:rekap-plugin&size=250")
    let packages = (search["objects"] as? [[String: Any]] ?? []).compactMap { $0["package"] as? [String: Any] }
    var details: [String: Any] = [:]

    await withTaskGroup(of: (String, [String: Any]?).self) { group in
      for case let name as String in packages.map({ $0["name"] }) {
        group.addTask { (name, try? await latest(name)) }
      }

      for await (name, manifest) in group {
        if let manifest { details[name] = manifest }
      }
    }

    Core.value("plugins.refresh")
    return Core.value("plugins.fromRegistry", ["packages": packages, "details": details])
  }

  /// Downloads and installs the latest version. Returns the plugin as the Preferences list it.
  static func install(_ name: String) async throws -> Any? {
    let manifest = try await latest(name)
    guard manifest["name"] as? String == name else { throw ShellError("npm has no package “\(name)”") }
    // Before anything is downloaded
    try Core.call("plugins.validate", ["package": manifest, "directory": ""])

    let dist = manifest["dist"] as? [String: Any] ?? [:]
    guard let tarball = (dist["tarball"] as? String).flatMap(URL.init(string:)), let origin = URL(string: registry), tarball.scheme == origin.scheme,
      tarball.host == origin.host, tarball.port == origin.port
    else { throw ShellError("“\(name)” is not kept at the registry it is listed in") }

    // `sha512-<base64>`: what the registry says the package is
    let integrity = (dist["integrity"] as? String ?? "").split(separator: " ").first { $0.hasPrefix("sha512-") }
    guard let integrity, let expected = Data(base64Encoded: String(integrity.dropFirst(7))) else {
      throw ShellError("npm has no checksum for “\(name)”")
    }

    let (data, response) = try await URLSession.shared.data(from: tarball)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ShellError("“\(name)” could not be downloaded") }
    guard data.count <= maximumPackageSize else { throw ShellError("“\(name)” is too large to be a plugin") }
    guard Data(SHA512.hash(data: data)) == expected else { throw ShellError("The download of “\(name)” is not the package npm lists") }

    let archive = Temporary.file(extension: "tgz")
    defer { try? FileManager.default.removeItem(atPath: archive) }
    try data.write(to: URL(fileURLWithPath: archive))
    return try await install(archive: archive, expecting: name)
  }

  /// Unpacks the tarball of a package (`npm pack`) into the plugins directory
  static func install(archive: String, expecting name: String) async throws -> Any? {
    let files = FileManager.default
    let directory = Core.string("plugins.directory")
    // Next to where it ends up, to be moved in place in one step. Not a plugin until then.
    let staging = "\(directory)/.installing-\(UUID().uuidString.prefix(8).lowercased())"
    try files.createDirectory(atPath: staging, withIntermediateDirectories: true)
    defer { try? files.removeItem(atPath: staging) }

    // tar does not write outside of the directory (no absolute paths, no `..`, nothing through a link).
    // The files of a package are in a folder of the tarball.
    let output = try await ChildProcess().run("/usr/bin/tar", ["-xzf", archive, "-C", staging, "--strip-components", "1", "--no-same-owner"])
    guard output.status == 0 else { throw ShellError("“\(name)” could not be unpacked") }

    let packagePath = "\(staging)/package.json"
    guard isRegularFile(packagePath), let data = files.contents(atPath: packagePath), let package = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      package["name"] as? String == name
    else { throw ShellError("The download of “\(name)” is not that package") }

    let folder = Core.string("plugins.folder", ["name": name])
    let target = "\(directory)/\(folder)"
    let plugin = try Core.call("plugins.validate", ["package": package, "directory": staging]) as? [String: Any] ?? [:]
    // The script is a file of the package, not a link to something else
    guard let main = plugin["main"] as? String, isRegularFile(main) else { throw ShellError("“\(name)” has no script") }

    // Replaces the version that was installed (or the link to a plugin that was being written)
    try? files.removeItem(atPath: target)
    try files.moveItem(atPath: staging, toPath: target)
    didChange()
    return (Core.list("plugins.installed") as? [[String: Any]])?.first { $0["name"] as? String == name }
  }

  private static func isRegularFile(_ path: String) -> Bool {
    (try? FileManager.default.attributesOfItem(atPath: path))?[.type] as? FileAttributeType == .typeRegular
  }

  static func uninstall(_ name: String) -> Any? {
    let removed = Core.value("plugins.remove", ["name": name])
    didChange()
    return removed is NSNull ? nil : removed
  }

  /// After the plugins directory or the settings of a plugin changed: the export menus list the share services
  static func didChange() {
    Core.value("plugins.refresh")
    RemoteStates.push("editor-options", Core.value("editorOptions.state"))
  }

  /// The page of a plugin: its homepage, or the package on npm
  static func openLink(_ name: String) {
    let installed = (Core.list("plugins.installed") as? [[String: Any]])?.first { $0["name"] as? String == name }
    let link = installed?["link"] as? String ?? "https://www.npmjs.com/package/\(name)"
    if let url = URL(string: link), url.scheme == "https" || url.scheme == "http" { NSWorkspace.shared.open(url) }
  }
}

// MARK: - Running a share service

/// One run of a share service: the script of the plugin in a JavaScript context of its own, on a
/// thread of its own. The script reaches the outside only through `context`:
///
///   context.format, context.prettyFormat, context.fileName
///   context.config.get(key), context.config.set(key, value)
///   await context.request({url, method, headers, body})       body: text, an object (sent as JSON) or `context.file`
///   await context.request({url, method, headers, form})       form: {field: text or `context.file`}, sent as multipart/form-data
///       -> {status, ok, headers, body, json()}
///   context.setProgress(text, fraction)
///   context.copyToClipboard(text), context.notify(text)       when the plugin declared them
///
/// and `setTimeout`, `clearTimeout`, `console.log`. No file system, no processes, no modules.
final class PluginRun: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  /// What the script may have of the app. Called on the main thread.
  struct Host {
    var setProgress: @MainActor (String, Double?) -> Void
    var copyToClipboard: @MainActor (String) -> Void
    var notify: @MainActor (String) -> Void
    var setConfig: @MainActor (String, Any) -> Void
  }

  private struct Pending {
    let resolve: JSValue
    let reject: JSValue
    var body = Data()
    var uploadsFile = false
    var temporaryFile: String?
  }

  private static let maximumResponseSize = 10 * 1024 * 1024
  /// The name of the error of a share service whose settings are not filled in
  static let setupNeeded = "PluginSetupNeeded"
  /// For the tests, which have no https server: an origin (`http://127.0.0.1:<port>`) that is allowed as well
  nonisolated(unsafe) static var testOrigin: String?

  private let service: [String: Any]
  private let filePath: String
  private let format: String
  private let prettyFormat: String
  private let host: Host
  private let pluginName: String
  private let hosts: [String]

  /// Everything below is used on this queue only
  private let queue = DispatchQueue(label: "com.kippmr.rekap.plugin")
  private var context: JSContext?
  private var session: URLSession?
  private var pending: [Int: Pending] = [:]
  private var timers: [Int: DispatchWorkItem] = [:]
  private var nextTimer = 1
  private var continuation: CheckedContinuation<Void, Error>?

  init(service: [String: Any], filePath: String, format: String, prettyFormat: String, host: Host) {
    self.service = service
    self.filePath = filePath
    self.format = format
    self.prettyFormat = prettyFormat
    self.host = host
    pluginName = service["name"] as? String ?? ""
    hosts = (service["permissions"] as? [String: Any])?["network"] as? [String] ?? []
  }

  /// Returns when the share service is done with the file; throws what it threw, or `CancelError`
  func start() async throws {
    try await withCheckedThrowingContinuation { continuation in
      queue.async {
        self.continuation = continuation
        do {
          try self.boot()
        } catch {
          self.finish(.failure(error))
        }
      }
    }
  }

  func cancel() {
    queue.async { self.finish(.failure(CancelError())) }
  }

  private func finish(_ result: Result<Void, Error>) {
    guard let continuation else { return }
    self.continuation = nil
    timers.values.forEach { $0.cancel() }
    timers = [:]
    pending.values.compactMap(\.temporaryFile).forEach { try? FileManager.default.removeItem(atPath: $0) }
    pending = [:]
    session?.invalidateAndCancel()
    session = nil
    context = nil
    continuation.resume(with: result)
  }

  private var permissions: [String: Any] { service["permissions"] as? [String: Any] ?? [:] }

  private func onMain(_ work: @escaping @MainActor (Host) -> Void) {
    let host = host
    DispatchQueue.main.async { MainActor.assumeIsolated { work(host) } }
  }

  /// Makes the call a host function was reached from throw
  private func raise(_ message: String) {
    guard let current = JSContext.current() else { return }
    current.exception = JSValue(newErrorFromMessage: message, in: current)
  }

  private static func describe(_ exception: JSValue?) -> String {
    guard let exception, !exception.isUndefined, !exception.isNull else { return "The plugin failed" }
    let line = exception.isObject ? exception.forProperty("line") : nil
    let text = exception.toString() ?? "The plugin failed"
    return line?.isNumber == true ? "\(text) (line \(line!.toInt32()))" : text
  }

  // MARK: The script

  /// Builds `context` out of the host functions. The exported file never leaves the app as a path:
  /// `file` only says where in a request it goes.
  private static let prelude = """
    (function (host, info, values) {
      'use strict';
      const file = Object.freeze({toString: () => '[the exported file]'});
      const text = value => (value === undefined || value === null ? '' : String(value));

      globalThis.setTimeout = (callback, delay, ...rest) => host.setTimeout(() => callback(...rest), Number(delay) || 0);
      globalThis.clearTimeout = id => host.clearTimeout(Number(id) || 0);
      const log = (...parts) => host.log(parts.map(text).join(' '));
      globalThis.console = Object.freeze({log, info: log, warn: log, error: log, debug: log});

      const request = options => new Promise((resolve, reject) => {
        if (!options || typeof options.url !== 'string') {
          throw new TypeError('request({url, ...}) needs a url');
        }

        const sent = {url: options.url, method: text(options.method || 'GET').toUpperCase(), headers: {}, kind: 'none'};
        for (const [name, value] of Object.entries(options.headers || {})) {
          sent.headers[name.toLowerCase()] = text(value);
        }

        if (options.form) {
          sent.kind = 'form';
          sent.fileName = text(options.fileName || info.fileName);
          sent.fields = Object.entries(options.form).map(([name, value]) => ({name, file: value === file, value: value === file ? '' : text(value)}));
        } else if (options.body === file) {
          sent.kind = 'file';
        } else if (typeof options.body === 'string') {
          sent.kind = 'text';
          sent.body = options.body;
        } else if (options.body !== undefined && options.body !== null) {
          sent.kind = 'text';
          sent.body = JSON.stringify(options.body);
          sent.headers['content-type'] = sent.headers['content-type'] || 'application/json';
        }

        host.request(
          sent,
          response => resolve(Object.freeze({
            status: response.status,
            ok: response.status >= 200 && response.status < 300,
            headers: Object.freeze(response.headers),
            body: response.body,
            json: () => JSON.parse(response.body),
          })),
          message => reject(new Error(message)),
        );
      });

      return Object.freeze({
        format: info.format,
        prettyFormat: info.prettyFormat,
        fileName: info.fileName,
        file,
        config: Object.freeze({
          get: key => values[key],
          has: key => values[key] !== undefined && values[key] !== null && values[key] !== '',
          set(key, value) {
            host.setConfig(text(key), value);
            values[key] = value;
          },
        }),
        request,
        setProgress: (label, fraction) => host.setProgress(text(label), typeof fraction === 'number' ? fraction : -1),
        copyToClipboard: value => host.copyToClipboard(text(value)),
        notify: value => host.notify(text(value)),
      });
    })
    """

  private static let runner = """
    (function (action, context, done, failed) {
      Promise.resolve()
        .then(() => action(context))
        .then(() => done(), error => failed(error && error.message ? String(error.message) : String(error)));
    })
    """

  private func boot() throws {
    guard let main = service["main"] as? String, let source = try? String(contentsOfFile: main, encoding: .utf8) else {
      throw ShellError("The script of “\(pluginName)” could not be read")
    }
    guard let context = JSContext(virtualMachine: JSVirtualMachine()) else { throw ShellError("The plugin could not be started") }
    self.context = context
    context.name = pluginName
    var thrown: JSValue?
    context.exceptionHandler = { _, exception in thrown = exception }

    let title = service["title"] as? String ?? pluginName
    let serviceTitle = service["serviceTitle"] as? String ?? ""
    let fileName = "\(title) export.\(Self.fileExtension(format))"
    let info: [String: Any] = ["format": format, "prettyFormat": prettyFormat, "fileName": fileName]

    // module.exports = {shareServices: [{title, action: async context => {…}}]}
    let module = JSValue(newObjectIn: context)!
    module.setValue(JSValue(newObjectIn: context), forProperty: "exports")
    let wrapper = context.evaluateScript("(function (module, exports) {\n\(source)\n})", withSourceURL: URL(fileURLWithPath: main))
    if thrown == nil { wrapper?.call(withArguments: [module, module.forProperty("exports") as Any]) }
    if let thrown { throw ShellError("“\(pluginName)” could not be loaded: \(Self.describe(thrown))") }

    let services = module.forProperty("exports")?.forProperty("shareServices")
    let count = services?.isArray == true ? Int(services!.forProperty("length").toInt32()) : 0
    let action = (0..<count).lazy.compactMap { services?.atIndex($0) }.first { $0.forProperty("title")?.toString() == serviceTitle }?.forProperty("action")
    guard let action, !action.isUndefined, !action.isNull else { throw ShellError("“\(pluginName)” has no share service “\(serviceTitle)”") }

    let api = context.evaluateScript(Self.prelude)?.call(withArguments: [hostObject(in: context), info, service["config"] as? [String: Any] ?? [:]])
    if let thrown { throw ShellError("The plugin could not be started: \(Self.describe(thrown))") }

    let done: @convention(block) () -> Void = { [weak self] in self?.finish(.success(())) }
    let failed: @convention(block) (String) -> Void = { [weak self] message in self?.finish(.failure(ShellError(message))) }
    context.evaluateScript(Self.runner)?.call(withArguments: [action, api as Any, unsafeBitCast(done, to: AnyObject.self), unsafeBitCast(failed, to: AnyObject.self)])
  }

  private static func fileExtension(_ format: String) -> String {
    switch format {
    case "av1", "hevc": return "mp4"
    default: return format
    }
  }

  private func hostObject(in context: JSContext) -> JSValue {
    let object = JSValue(newObjectIn: context)!
    let add = { (name: String, block: Any) in object.setObject(unsafeBitCast(block as AnyObject, to: AnyObject.self), forKeyedSubscript: name as NSString) }
    let name = pluginName

    let log: @convention(block) (String) -> Void = { text in logWarning("plugin \(name): \(text)") }
    add("log", log)

    let setProgress: @convention(block) (String, Double) -> Void = { [weak self] text, fraction in
      self?.onMain { $0.setProgress(text, fraction < 0 ? nil : min(1, fraction)) }
    }
    add("setProgress", setProgress)

    let copyToClipboard: @convention(block) (String) -> Void = { [weak self] text in
      guard let self else { return }
      guard self.permissions["clipboard"] as? Bool == true else { return self.raise("“\(name)” did not declare that it uses the clipboard") }
      self.onMain { $0.copyToClipboard(text) }
    }
    add("copyToClipboard", copyToClipboard)

    let notify: @convention(block) (String) -> Void = { [weak self] text in
      guard let self else { return }
      guard self.permissions["notifications"] as? Bool == true else { return self.raise("“\(name)” did not declare that it shows notifications") }
      self.onMain { $0.notify(text) }
    }
    add("notify", notify)

    let setConfig: @convention(block) (String, JSValue) -> Void = { [weak self] key, value in
      let plain: Any = value.isUndefined || value.isNull ? NSNull() : (value.toObject() ?? NSNull())
      guard JSONSerialization.isValidJSONObject([plain]) else { return }
      self?.onMain { $0.setConfig(key, plain) }
    }
    add("setConfig", setConfig)

    let setTimeout: @convention(block) (JSValue, Double) -> Int = { [weak self] callback, delay in
      guard let self else { return 0 }
      let id = self.nextTimer
      self.nextTimer += 1
      let item = DispatchWorkItem { [weak self] in
        guard let self, self.timers.removeValue(forKey: id) != nil else { return }
        callback.call(withArguments: [])
      }
      self.timers[id] = item
      self.queue.asyncAfter(deadline: .now() + .milliseconds(Int(max(0, min(delay, 600_000)))), execute: item)
      return id
    }
    add("setTimeout", setTimeout)

    let clearTimeout: @convention(block) (Int) -> Void = { [weak self] id in self?.timers.removeValue(forKey: id)?.cancel() }
    add("clearTimeout", clearTimeout)

    let request: @convention(block) (JSValue, JSValue, JSValue) -> Void = { [weak self] options, resolve, reject in
      guard let self else { return }
      do {
        try self.send(options.toDictionary() as? [String: Any] ?? [:], resolve, reject)
      } catch {
        reject.call(withArguments: [error.localizedDescription])
      }
    }
    add("request", request)
    return object
  }

  // MARK: Requests

  private func refusal(_ url: String) -> ShellError {
    let host = URLComponents(string: url)?.host ?? url
    return ShellError("“\(pluginName)” may not send requests to \(host): only to the https hosts it declares (\(hosts.isEmpty ? "none" : hosts.joined(separator: ", ")))")
  }

  private func allows(_ url: String) -> Bool {
    if let origin = Self.testOrigin, url.hasPrefix(origin + "/") { return true }
    return PluginRules.allowsRequest(to: url, hosts: hosts)
  }

  private func send(_ options: [String: Any], _ resolve: JSValue, _ reject: JSValue) throws {
    let address = options["url"] as? String ?? ""
    guard allows(address), let url = URL(string: address) else { throw refusal(address) }

    var request = URLRequest(url: url)
    request.httpMethod = options["method"] as? String ?? "GET"
    request.timeoutInterval = 60
    for (name, value) in options["headers"] as? [String: String] ?? [:] where !["host", "content-length", "cookie"].contains(name) {
      request.setValue(value, forHTTPHeaderField: name)
    }

    if session == nil {
      let operations = OperationQueue()
      operations.underlyingQueue = queue
      operations.maxConcurrentOperationCount = 1
      // Nothing is shared with the app or kept between runs: no cookies, no cache, no credentials
      session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: operations)
    }

    var entry = Pending(resolve: resolve, reject: reject)
    let task: URLSessionTask

    switch options["kind"] as? String {
    case "file":
      if request.value(forHTTPHeaderField: "content-type") == nil { request.setValue(Self.contentType(format), forHTTPHeaderField: "content-type") }
      entry.uploadsFile = true
      task = session!.uploadTask(with: request, fromFile: URL(fileURLWithPath: filePath))
    case "form":
      let boundary = "rekap-\(UUID().uuidString)"
      let body = try multipart(options["fields"] as? [[String: Any]] ?? [], fileName: options["fileName"] as? String ?? "export", boundary: boundary)
      request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "content-type")
      entry.uploadsFile = true
      entry.temporaryFile = body
      task = session!.uploadTask(with: request, fromFile: URL(fileURLWithPath: body))
    case "text":
      request.httpBody = Data((options["body"] as? String ?? "").utf8)
      task = session!.dataTask(with: request)
    default:
      task = session!.dataTask(with: request)
    }

    pending[task.taskIdentifier] = entry
    task.resume()
  }

  private static func contentType(_ format: String) -> String {
    switch format {
    case "gif": return "image/gif"
    case "apng": return "image/apng"
    case "webm": return "video/webm"
    default: return "video/mp4"
    }
  }

  /// The body of a multipart/form-data request, as a file: the export is not read into memory
  private func multipart(_ fields: [[String: Any]], fileName: String, boundary: String) throws -> String {
    let path = Temporary.file(extension: "form")
    FileManager.default.createFile(atPath: path, contents: nil)
    guard let output = FileHandle(forWritingAtPath: path) else { throw ShellError("The upload could not be prepared") }
    defer { try? output.close() }
    let quoted = { (text: String) in text.replacingOccurrences(of: "\"", with: "%22").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "") }

    for field in fields {
      let name = quoted(field["name"] as? String ?? "")
      try output.write(contentsOf: Data("--\(boundary)\r\n".utf8))

      if field["file"] as? Bool == true {
        try output.write(
          contentsOf: Data("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(quoted(fileName))\"\r\nContent-Type: \(Self.contentType(format))\r\n\r\n".utf8))
        guard let input = FileHandle(forReadingAtPath: filePath) else { throw ShellError("The export is gone") }
        defer { try? input.close() }
        while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty { try output.write(contentsOf: chunk) }
      } else {
        try output.write(contentsOf: Data("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(field["value"] as? String ?? "")".utf8))
      }

      try output.write(contentsOf: Data("\r\n".utf8))
    }

    try output.write(contentsOf: Data("--\(boundary)--\r\n".utf8))
    return path
  }

  // The session calls these on `queue`

  func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
    guard pending[task.taskIdentifier]?.uploadsFile == true, totalBytesExpectedToSend > 0 else { return }
    let fraction = Double(totalBytesSent) / Double(totalBytesExpectedToSend)
    onMain { $0.setProgress("Uploading", fraction) }
  }

  /// A redirect is followed only to where the plugin may go itself
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(allows(request.url?.absoluteString ?? "") ? request : nil)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard pending[dataTask.taskIdentifier] != nil else { return }
    pending[dataTask.taskIdentifier]!.body.append(data)
    if pending[dataTask.taskIdentifier]!.body.count > Self.maximumResponseSize { dataTask.cancel() }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let entry = pending.removeValue(forKey: task.taskIdentifier) else { return }
    if let file = entry.temporaryFile { try? FileManager.default.removeItem(atPath: file) }

    guard error == nil, let response = task.response as? HTTPURLResponse else {
      let tooLarge = entry.body.count > Self.maximumResponseSize
      entry.reject.call(withArguments: [tooLarge ? "The answer is too large" : (error?.localizedDescription ?? "The request failed")])
      return
    }

    var headers: [String: String] = [:]
    for (name, value) in response.allHeaderFields { headers["\(name)".lowercased()] = "\(value)" }
    entry.resolve.call(withArguments: [["status": response.statusCode, "headers": headers, "body": String(decoding: entry.body, as: UTF8.self)] as [String: Any]])
  }
}
