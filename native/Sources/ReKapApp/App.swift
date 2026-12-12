// reKap: an AppKit app around its pages (renderer/, in WKWebViews) and its logic (ReKapCore).
// This file: launch, links, quitting, and the channel tests drive the app through.
import AppKit
import Carbon.HIToolbox

@MainActor
enum Paths {
  /// `~/Library/Application Support/reKap` unless told otherwise
  static let userData: String = {
    let override = CommandLine.arguments.first { $0.hasPrefix("--user-data-dir=") }.map { String($0.dropFirst("--user-data-dir=".count)) }
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    // Anything but the released app (a development build, the tests) keeps its own data, next to an installed reKap
    let folder = Bundle.main.bundleIdentifier == "com.kippmr.rekap" ? "reKap" : "reKap Dev"
    return override ?? support.appendingPathComponent(folder).path
  }()
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
  private var hasLaunched = false
  private var pendingFiles: [String] = []
  private var pendingLinks: [URL] = []
  private var isCleanedUp = false
  private var isCleaningUp = false

  func applicationWillFinishLaunching(_ notification: Notification) {
    let system = ProcessInfo.processInfo.operatingSystemVersion
    Core.start([
      "userData": Paths.userData,
      "home": NSHomeDirectory(),
      "cpuCount": ProcessInfo.processInfo.activeProcessorCount,
      "totalMemory": ProcessInfo.processInfo.physicalMemory,
      "appName": App.name,
      "appVersion": App.version,
      "systemVersion": "\(system.majorVersion).\(system.minorVersion).\(system.patchVersion)",
    ])
    Settings.load()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    debugLog("launched")
    Theme.watch()
    Tray.start()
    Shortcuts.refresh()
    Menus.updateApplicationMenu(for: nil)
    Debug.start()
    Agent.start()
    hasLaunched = true

    // Nothing at launch waits for these
    Task { await Devices.initialize() }
    Task { await OpenWith.load() }

    Task { @MainActor in
      if !pendingFiles.isEmpty || !pendingLinks.isEmpty {
        await Videos.open(pendingFiles)
        pendingLinks.forEach(open(link:))
        _ = await Recorder.recoverInterruptedRecording()
      } else if CommandLine.arguments.contains("--no-cropper") || CommandLine.arguments.contains("--background") {
        // For measuring reKap as it sits in the menu bar, and how the `rekap` command starts the
        // app: to record for an agent, not to show the recording overlay
      } else if !(await Recorder.recoverInterruptedRecording()), await Permissions.ensureScreenCapture(),
        !Settings.bool("recordAudio") || Permissions.hasMicrophoneAccess
      {
        await Windows.openCropper()
      }
    }
  }

  /// `rekap://history`, `rekap://install-plugin/<name>`, ...
  private func open(link: URL) {
    guard let link = Core.value("links.parse", ["url": link.absoluteString]) as? [String: Any] else {
      logWarning("Route not recognized: \(link.absoluteString)")
      return
    }

    let name = link["path"] as? String ?? ""

    Task { @MainActor in
      switch link["route"] as? String {
      case "history": await Windows.openHistory()
      case "preferences": await Windows.openPreferences()
      case "install-plugin": await Windows.openPreferences(["target": ["name": name, "action": "install"]])
      case "configure-plugin": await Windows.openPreferences(["target": ["name": name, "action": "configure"]])
      // The answer to a plugin that sent the user to a web page: there are no plugins to wait for one
      default: logWarning("Received a link for the plugin “\(name)” but nothing was waiting for it")
      }
    }
  }

  func application(_ application: NSApplication, open urls: [URL]) {
    let files = urls.filter(\.isFileURL).map(\.path)
    let links = urls.filter { ["rekap", "kap"].contains($0.scheme) }

    guard hasLaunched else {
      pendingFiles += files
      pendingLinks += links
      return
    }

    Task { await Videos.open(files) }
    links.forEach(open(link:))
  }

  /// Launched again while running: comes to the front, or starts a recording when there is nothing to show
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if Page.all.contains(where: \.isVisible) {
      NSApp.activate(ignoringOtherApps: true)
    } else {
      Task { await Windows.openCropper() }
    }
    return false
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  /// Quit, from the menus. The system does not quit an app that has a sheet up: the settings of a
  /// plugin are not worth staying for, so the sheet goes first.
  @objc func quit(_ sender: Any?) {
    Windows.closeConfig()
    DispatchQueue.main.async { NSApp.terminate(nil) }
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if isCleanedUp { return .terminateNow }
    if isCleaningUp { return .terminateCancel }
    guard Exports.confirmQuit() else { return .terminateCancel }
    Exports.cancelAll()
    Agent.stop()

    // Nothing to wait for: the recordings of this session are dropped and reKap quits
    guard Recorder.isBusy else {
      Core.value("recordings.clean")
      isCleanedUp = true
      return .terminateNow
    }

    // A recording has to be stopped first, which takes a moment. Not `.terminateLater`: Quit is
    // often chosen from a menu that was opened from a task, and the task that would answer could
    // then never run, leaving reKap unable to quit. So this quit is called off, and asked for
    // again once the recorder has stopped.
    isCleaningUp = true
    Task { @MainActor in
      await Recorder.stopWithoutEditing()
      Core.value("recordings.clean")
      isCleanedUp = true
      NSApp.terminate(nil)
    }

    return .terminateCancel
  }
}

/// With REKAP_DEBUG_FIFO set to a named pipe, the app takes commands from it, to drive it from a
/// test without a person clicking: `eval <window kind> <JavaScript>`, `windows`, `open <what>`,
/// `menu <which>`, `action <id>`, `click tray [right] [option]`, `hotkey`, `quit`.
/// Answers go to standard error, prefixed with `[debug]`.
@MainActor
enum Debug {
  private static var isActive = false

  private static func answer(_ text: String) {
    FileHandle.standardError.write(Data("[debug] \(text)\n".utf8))
  }

  private static func titles(_ menu: NSMenu) -> [Any] {
    menu.items.map { item -> Any in
      item.isSeparatorItem
        ? "---"
        : ["title": item.title, "enabled": item.isEnabled, "checked": item.state == .on, "key": item.keyEquivalent, "submenu": item.submenu.map(titles) ?? NSNull()]
          as [String: Any]
    }
  }

  /// A menu that pops up takes over the event loop until it is closed, and a test has nobody to
  /// close it: it is reported and closed again
  static func willPopUp(_ menu: NSMenu) {
    guard isActive else { return }
    let timer = Timer(timeInterval: 0.4, repeats: false) { _ in
      MainActor.assumeIsolated {
        answer("popped up \(json(titles(menu)))")
        menu.cancelTracking()
      }
    }
    RunLoop.main.add(timer, forMode: .common)
  }

  /// Like a menu, the share sheet waits for a person: it is reported and closed again
  static func didShowShareSheet(_ picker: NSSharingServicePicker, for filePath: String) {
    guard isActive else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
      answer("share sheet for \(filePath)")
      picker.close()
    }
  }

  /// `cropper`: the state of the croppers. `cropper drag x y x y …`: the pointer goes down at the
  /// first point of the active display, through the others, and up. `cropper press <control> [value]`.
  private static func cropper(_ arguments: [String]) {
    guard let active = Windows.activeCropper else { return answer(json(Windows.cropperStates)) }

    switch arguments.first {
    case "drag":
      let numbers = arguments.dropFirst().compactMap { Double($0) }
      active.debugDrag(stride(from: 0, to: numbers.count - 1, by: 2).map { NSPoint(x: numbers[$0], y: numbers[$0 + 1]) })
    case "rightclick":
      let numbers = arguments.dropFirst().compactMap { Double($0) }
      if numbers.count == 2 { active.debugRightClick(at: NSPoint(x: numbers[0], y: numbers[1])) }
    case "press":
      if !active.debugPress(arguments.count > 1 ? arguments[1] : "", arguments.count > 2 ? arguments[2] : nil) { return answer("no such control") }
    default: break
    }

    answer(json(Windows.cropperStates))
  }

  /// A click on the menu bar item as the system delivers one: a mouse down and a mouse up on its button
  private static func clickTray(_ options: [String]) {
    guard let button = Tray.button, let window = button.window else { return answer("no menu bar item") }
    let isRight = options.contains("right")
    let location = button.convert(NSPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil)
    let flags: NSEvent.ModifierFlags = options.contains("option") ? .option : []

    let event = { (type: NSEvent.EventType) in
      NSEvent.mouseEvent(
        with: type, location: location, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
    }

    // The button waits for the mouse to come up inside its own event loop: that event is queued first
    guard let down = event(isRight ? .rightMouseDown : .leftMouseDown), let up = event(isRight ? .rightMouseUp : .leftMouseUp) else { return }
    NSApp.postEvent(up, atStart: false)
    NSApp.sendEvent(down)
    answer("clicked")
  }

  /// The event the system sends when the registered shortcut is pressed
  private static func pressHotKey() {
    var event: EventRef?
    var id = EventHotKeyID(signature: 0x724B_6170, id: 1)
    CreateEvent(nil, OSType(kEventClassKeyboard), UInt32(kEventHotKeyPressed), 0, 0, &event)
    SetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), MemoryLayout<EventHotKeyID>.size, &id)
    let status = SendEventToEventTarget(event, GetApplicationEventTarget())
    answer("hotkey registered: \(Shortcuts.isRegistered), delivered: \(status == noErr)")
  }

  static func start() {
    guard let path = ProcessInfo.processInfo.environment["REKAP_DEBUG_FIFO"] else { return }
    isActive = true
    // Opened for writing as well: the pipe then never reports its end when a writer closes it
    let descriptor = open(path, O_RDWR)
    guard descriptor >= 0 else { return logWarning("Could not open \(path)") }

    Thread.detachNewThread {
      var pending = ""
      var buffer = [UInt8](repeating: 0, count: 65536)

      while true {
        let count = read(descriptor, &buffer, buffer.count)
        guard count > 0 else { return }
        pending += String(decoding: buffer[..<count], as: UTF8.self)

        while let end = pending.firstIndex(of: "\n") {
          let line = String(pending[..<end])
          pending = String(pending[pending.index(after: end)...])
          // Not the main queue: quitting waits in a run loop of its own, which a block of that queue would hold up
          CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue) { MainActor.assumeIsolated { run(line) } }
          CFRunLoopWakeUp(CFRunLoopGetMain())
        }
      }
    }
  }

  private static func run(_ line: String) {
    let parts = line.split(separator: " ", maxSplits: 2).map(String.init)

    switch parts.first {
    case "windows":
      answer(json(Page.all.map { ["kind": $0.kind, "id": $0.id, "number": $0.window.windowNumber, "visible": $0.isVisible, "ready": $0.isReady, "frame": Screens.topLeftRect($0.window.frame)] as [String: Any] }))
    case "eval":
      guard parts.count == 3, let page = Page.all.last(where: { $0.kind == parts[1] }) else {
        answer("no such window")
        return
      }
      // The script is the body of an async function: what it returns is the answer
      page.webView.callAsyncJavaScript(parts[2], arguments: [:], in: nil, in: .page) { result in
        switch result {
        case .success(let value): answer(json(value))
        case .failure(let error): answer("error: \(error)")
        }
      }
    case "open":
      Task { @MainActor in
        switch parts.dropFirst().first {
        case "cropper": await Windows.openCropper()
        case "history": await Windows.openHistory()
        case "preferences": await Windows.openPreferences()
        case "exports": await Windows.openExports()
        case "video": await Videos.open(Array(parts.dropFirst(2)))
        default: answer("open what?")
        }
        answer("opened")
      }
    case "menu":
      Task { @MainActor in
        switch parts.dropFirst().first {
        case "cog": answer(json(titles(await Menus.cog())))
        case "record": answer(json(titles(Menus.record(isPaused: false))))
        default: answer(json(NSApp.mainMenu.map(titles) ?? []))
        }
      }
    case "action":
      Menus.perform(parts.count > 1 ? parts[1] : "", parts.count > 2 ? parts[2] : nil)
      answer("done")
    case "cropper":
      cropper(line.split(separator: " ").dropFirst().map(String.init))
    case "click":
      clickTray(line.split(separator: " ").dropFirst(2).map(String.init))
    case "hotkey":
      pressHotKey()
    case "recorder":
      answer(json(["busy": Recorder.isBusy, "duration": Recorder.duration, "icon": Tray.imageName]))
    case "quit":
      (NSApp.delegate as? AppDelegate)?.quit(nil)
    default:
      answer("unknown command")
    }
  }
}

/// Runs the app. Never returns.
@MainActor
public func runApp() -> Never {
  _ = startedAt
  let application = NSApplication.shared
  let delegate = AppDelegate()
  application.delegate = delegate
  application.setActivationPolicy(.accessory)
  application.run()
  exit(0)
}
