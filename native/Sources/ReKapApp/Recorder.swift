// Recording: the recording itself is made by rekap-helper; this keeps track of
// where one is, and what the menu bar item, the croppers and the shortcut do meanwhile.
import AVFoundation
import AppKit
import UserNotifications

@MainActor
enum Permissions {
  private static var isDialogShowing = false

  static func openSystemSettings(_ pane: String) {
    if let url = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(pane)") {
      NSWorkspace.shared.open(url)
    }
  }

  /// The permission is missing and the system will not ask (again): point to System Settings
  private static func promptSystemSettings(message: String, detail: String, pane: String, hasAsked: Bool) -> Bool {
    // The system's own prompt already pointed there
    if hasAsked || isDialogShowing { return false }
    isDialogShowing = true
    defer { isDialogShowing = false }

    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = message
    alert.informativeText = detail
    alert.addButton(withTitle: "Open System Settings")
    alert.addButton(withTitle: "Cancel")

    if alert.runModal() == .alertFirstButtonReturn {
      openSystemSettings(pane)
      // The permission only applies to a new launch
      NSApp.terminate(nil)
    }

    return false
  }

  static var hasMicrophoneAccess: Bool { AVCaptureDevice.authorizationStatus(for: .audio) == .authorized }

  static func ensureMicrophone(fallback: (@MainActor () -> Bool)? = nil) async -> Bool {
    let defaultFallback: @MainActor (Bool) -> Bool = { hasAsked in
      promptSystemSettings(
        message: "reKap cannot access the microphone.",
        detail:
          "reKap requires microphone access to be able to record audio. You can grant this in System Settings. Afterwards, launch reKap for the changes to take effect.",
        pane: "Privacy_Microphone", hasAsked: hasAsked)
    }

    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return true
    case .notDetermined:
      if await AVCaptureDevice.requestAccess(for: .audio) { return true }
      return fallback?() ?? defaultFallback(true)
    default:
      return fallback?() ?? defaultFallback(false)
    }
  }

  /// Whether reKap can record the screen. The helper answers, because it is the process that records.
  static func hasScreenCaptureAccess() async -> Bool {
    (try? await Helper.runJson(["permissions"]))?["screen"] as? Bool ?? false
  }

  private static var screenCaptureRequest: Task<Bool, Never>?

  /// The first time reKap cannot record the screen, the system's prompt is shown; our own dialog only on later attempts
  static func ensureScreenCapture() async -> Bool {
    if await hasScreenCaptureAccess() { return true }

    let fallback: (Bool) -> Bool = { hasAsked in
      promptSystemSettings(
        message: "reKap cannot record the screen.",
        detail:
          "reKap requires screen recording access to be able to record the screen. You can grant this in System Settings. Afterwards, launch reKap for the changes to take effect.",
        pane: "Privacy_ScreenCapture", hasAsked: hasAsked)
    }

    if let screenCaptureRequest {
      return await screenCaptureRequest.value ? true : fallback(false)
    }

    return await requestScreenCapture() ? true : fallback(true)
  }

  /// Whether reKap can record the screen, after the system's prompt the first time it cannot.
  /// Without a dialog of ours: for an agent, which is answered with an error instead.
  static func requestScreenCapture() async -> Bool {
    if await hasScreenCaptureAccess() { return true }
    if let screenCaptureRequest { return await screenCaptureRequest.value }

    let request = Task { @MainActor in
      (try? await Helper.runJson(["permissions", "--request", "screen"]))?["screen"] as? Bool ?? false
    }
    screenCaptureRequest = request
    return await request.value
  }
}

@MainActor
enum Devices {
  private static func list() async throws -> [[String: Any]] {
    try await Helper.runJson(["audio-devices"])["devices"] as? [[String: Any]] ?? []
  }

  private static func entry(_ device: [String: Any]) -> [String: Any] {
    ["id": device["id"] as? String ?? "", "name": device["name"] as? String ?? ""]
  }

  /// The built-in microphone first, then by name
  static func audioInputs() async -> [[String: Any]] {
    guard Permissions.hasMicrophoneAccess else { return [] }

    do {
      return try await list().sorted { a, b in
        let first = a["transportType"] as? String
        let second = b["transportType"] as? String
        if first == second {
          return (a["name"] as? String ?? "").localizedCompare(b["name"] as? String ?? "") == .orderedAscending
        }
        return first == "builtin"
      }.map(entry)
    } catch {
      Task { await Windows.showError(error) }
      return []
    }
  }

  static func defaultInput() async -> [String: Any]? {
    (try? await list())?.first { $0["isDefault"] as? Bool == true }.map(entry)
  }

  static func selectedInputId() async -> String? {
    let selected = Settings.string("audioInputDeviceId")
    return selected == "SYSTEM_DEFAULT" ? await defaultInput()?["id"] as? String : selected
  }

  /// A selected microphone that is no longer there goes back to the system's default
  static func initialize() async {
    let selected = Settings.string("audioInputDeviceId")
    guard selected != "SYSTEM_DEFAULT", Permissions.hasMicrophoneAccess else { return }
    let devices = await audioInputs()

    if !devices.isEmpty, !devices.contains(where: { $0["id"] as? String == selected }) {
      try? Settings.set("audioInputDeviceId", "SYSTEM_DEFAULT")
    }
  }
}

@MainActor
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notifications()
  private var clicks: [String: () -> Void] = [:]
  // Tests that must not leave a permission prompt behind
  private let isDisabled = ProcessInfo.processInfo.environment["REKAP_NO_NOTIFICATIONS"] != nil

  func show(title: String, body: String, click: (() -> Void)? = nil) {
    debugLog("notification: \(title): \(body)")
    if isDisabled { return }

    let center = UNUserNotificationCenter.current()
    center.delegate = self
    let identifier = UUID().uuidString
    clicks[identifier] = click

    center.requestAuthorization(options: [.alert, .sound]) { isGranted, _ in
      guard isGranted else { return }
      let content = UNMutableNotificationContent()
      content.title = title
      content.body = body
      center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil))
    }
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    let identifier = response.notification.request.identifier
    await MainActor.run { self.clicks.removeValue(forKey: identifier)?() }
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async
    -> UNNotificationPresentationOptions
  {
    [.banner]
  }
}

@MainActor
enum Recorder {
  enum State { case idle, starting, recording, paused }

  /// How a recording ended, for whoever started it without the interface
  struct Outcome {
    /// The finalized recording, when anything was recorded
    var filePath: String?
    var error: Error?
    var options: [String: Any]
  }

  /// A recording without the interface: nothing is asked or shown, and whoever started it gets the result
  struct Headless {
    /// What differs from the user's settings: `fps`, `showCursor`, `highlightClicks`, `systemAudio`, `microphone`
    var capture: [String: Any] = [:]
    /// Called exactly once when the recording is over, however it ended, in place of the editor and the error dialogs
    var onEnd: (Outcome) -> Void
  }

  struct Started {
    var filePath: String
    /// Pixels
    var width: Double
    var height: Double
    var options: [String: Any]
    var microphone: Bool
  }

  /// Set for the duration of a headless recording
  private static var onHeadlessEnd: ((Outcome) -> Void)?
  private static var helper: HelperProcess?
  private static var options: [String: Any] = [:]
  /// Set from the moment a recording is asked for until it is cleaned up
  private static var isActive = false
  private static var hasStarted = false
  private static var isPaused = false
  private static var isStopping = false
  private static var isCommandPending = false
  private static var startup: Task<Void, Never>?
  private static var overallDuration: Double = 0
  private static var currentDurationStart: Double = 0

  private static var now: Double { Date().timeIntervalSince1970 * 1000 }

  /// Whether a recording is starting, running or stopping
  static var isBusy: Bool { isActive }

  static var state: State { !isActive ? .idle : !hasStarted ? .starting : isPaused ? .paused : .recording }

  /// Milliseconds recorded so far, without the pauses
  static var duration: Double {
    currentDurationStart > 0 ? overallDuration + (now - currentDurationStart) : overallDuration
  }

  private static func cleanup() {
    Windows.closeRecordingCroppers()
    Tray.set(.idle)
    helper = nil
    isActive = false
    hasStarted = false
    isPaused = false
    isStopping = false
    isCommandPending = false
    overallDuration = 0
    currentDurationStart = 0
    onHeadlessEnd = nil
    Shortcuts.action = Shortcuts.openCropper
  }

  private static func showRecordingError(_ error: Error) {
    Task { @MainActor in
      // Without the permission the helper cannot record: ask for it instead of showing the error
      if let helperError = error as? HelperError, helperError.code == "screen-permission" {
        _ = await Permissions.ensureScreenCapture()
      } else if let helperError = error as? HelperError, helperError.code == "microphone-permission" {
        _ = await Permissions.ensureMicrophone()
      } else {
        await Windows.showError(error, title: "Recording error")
      }
    }
  }

  private static func end(filePath: String? = nil, error: Error? = nil, openEditor: Bool) async {
    let recordingOptions = options
    let wasRecording = hasStarted
    let onEnd = onHeadlessEnd
    cleanup()

    if let onEnd {
      onEnd(Outcome(filePath: filePath, error: error, options: recordingOptions))
    } else if let error {
      showRecordingError(error)
    }

    if let filePath, openEditor, onEnd == nil {
      let video = Videos.recording(filePath: filePath, options: recordingOptions)
      do {
        try await Windows.openEditor(video)
      } catch {
        await Windows.showError(error)
      }
    }

    // Only now: until the editor has the recording, a crash must leave it recoverable
    if wasRecording { Core.value("recordings.stopCurrent", ["name": ""]) }
  }

  private static func watch(_ recorder: HelperProcess) {
    let isCurrent = { recorder === helper && !isStopping }

    recorder.onEvent = { event in
      guard isCurrent() else { return }

      if event["event"] as? String == "stopped" {
        // Stopped from the system's own controls, or the stream broke
        let reason = event["reason"] as? String ?? ""
        let error = reason == "user-stopped" ? nil : ShellError(event["error"] as? String ?? "The recording was stopped (\(reason))")
        Task { await end(filePath: event["path"] as? String, error: error, openEditor: true) }
      } else if event["event"] as? String == "error" {
        let error = HelperError(event)
        Task { await end(filePath: error.path, error: error, openEditor: true) }
      }
    }

    recorder.onExit = {
      if isCurrent() { Task { await end(error: ShellError("The recorder quit unexpectedly"), openEditor: false) } }
    }
  }

  private static func run(_ request: [String: Any], _ headless: Headless?) async -> Started? {
    let startedAt = now
    onHeadlessEnd = headless?.onEnd

    if headless != nil {
      // An open cropper would be the user's to record with, while the recorder is taken
      Windows.closeCropper()
    } else {
      Windows.closePreferences()
      Windows.disableCroppers()
    }

    Tray.set(.disabled)

    // The settings are the user's, unless the caller says otherwise
    let capture = headless?.capture ?? [:]
    let microphone = capture["microphone"] as? Bool ?? Settings.bool("recordAudio")

    options = [
      "fps": capture["fps"] ?? (Settings.bool("record60fps") ? 60 : 30),
      "cropArea": request["cropperBounds"] ?? NSNull(),
      "showCursor": capture["showCursor"] ?? Settings.bool("showCursor"),
      "highlightClicks": capture["highlightClicks"] ?? Settings.bool("highlightClicks"),
      "screenId": request["displayId"] ?? 0,
      "recordSystemAudio": capture["systemAudio"] ?? Settings.bool("recordSystemAudio"),
      "videoCodec": Settings.bool("recordHevc") ? "hevc" : "h264",
    ]

    // Set when one window is recorded: `cropArea` is then where that window was on the display
    if let windowId = request["windowId"] { options["windowId"] = windowId }

    if microphone {
      let device = Settings.string("audioInputDeviceId")
      options["audioDeviceId"] = device == "SYSTEM_DEFAULT" || device.isEmpty ? "default" : device
    }

    let outputPath = Temporary.file(extension: "mp4")
    var helperOptions: [String: Any] = [
      "outputPath": outputPath,
      "displayId": options["screenId"] ?? 0,
      "cropRect": options["cropArea"] ?? NSNull(),
      "fps": options["fps"] ?? 30,
      "showCursor": options["showCursor"] ?? true,
      "highlightClicks": options["highlightClicks"] ?? false,
      "systemAudio": options["recordSystemAudio"] ?? false,
      "codec": options["videoCodec"] ?? "h264",
      // reKap's own windows (the frame around the recorded area) are not part of the recording
      "excludePids": [ProcessInfo.processInfo.processIdentifier],
    ]
    if let device = options["audioDeviceId"] { helperOptions["microphoneDeviceId"] = device }
    // With a window, the helper ignores the display, the rectangle and the exclusions
    if let windowId = options["windowId"] { helperOptions["windowId"] = windowId }

    let recorder = HelperProcess(["record", "--options", json(helperOptions)])
    helper = recorder

    var started: [String: Any]?
    var startError: Error?

    do {
      started = try await recorder.waitFor("started", timeout: 30)
    } catch {
      startError = error
    }

    // It did not start, or was stopped while it was starting
    guard let started, !isStopping else {
      let wasCanceled = isStopping
      await recorder.terminate()
      try? FileManager.default.removeItem(atPath: outputPath)
      await end(error: wasCanceled ? nil : startError, openEditor: false)
      return nil
    }

    // What is really being recorded: the helper may have had to settle for less
    options["videoCodec"] = started["codec"] as? String == "hevc" ? "hevc" : "h264"
    options["fps"] = started["fps"] ?? options["fps"]

    hasStarted = true
    overallDuration = 0
    currentDurationStart = now

    Core.value("recordings.setCurrent", ["filePath": started["path"] as? String ?? outputPath, "name": "", "recordingOptions": options])
    watch(recorder)
    debugLog("started recording after \((now - startedAt) / 1000)s")

    Windows.setCroppersRecording()
    Tray.set(.recording)
    Shortcuts.action = { Task { await Recorder.stop() } }

    return Started(
      filePath: started["path"] as? String ?? outputPath, width: number(started["width"]) ?? 0, height: number(started["height"]) ?? 0,
      options: options, microphone: microphone)
  }

  /// Starts a recording, unless one is already running or starting up (`state`).
  ///
  /// Returns what is being recorded, or `nil` when nothing is: the reason was shown to the user or,
  /// for a headless recording, handed to its `onEnd`.
  @discardableResult
  static func start(_ request: [String: Any], headless: Headless? = nil) async -> Started? {
    if isActive { return nil }
    isActive = true
    let starting = Task { @MainActor in await run(request, headless) }
    startup = Task { @MainActor in _ = await starting.value }
    let started = await starting.value
    startup = nil
    return started
  }

  private static func finish(openEditor: Bool) async {
    guard isActive, !isStopping else { return }

    guard let recorder = helper, hasStarted else {
      // Still starting: only quitting interrupts that
      if !openEditor {
        isStopping = true
        await helper?.terminate()
        await startup?.value
      }
      return
    }

    isStopping = true
    var filePath: String?
    var error: Error?

    do {
      async let stopped = recorder.waitFor("stopped")
      recorder.send("stop")
      let event = try await stopped
      filePath = event["path"] as? String
      if filePath == nil { error = ShellError(event["error"] as? String ?? "Nothing was recorded") }
    } catch let caught {
      error = caught
      filePath = (caught as? HelperError)?.path
    }

    await end(filePath: filePath, error: error, openEditor: openEditor)
  }

  static func stop() async { await finish(openEditor: true) }
  /// When reKap quits: the recording is dropped
  static func stopWithoutEditing() async { await finish(openEditor: false) }

  private static func send(_ command: String, expecting answer: String) async -> Bool {
    guard let recorder = helper else { return false }
    isCommandPending = true
    defer { if helper === recorder { isCommandPending = false } }

    do {
      async let answered = recorder.waitFor(answer, timeout: 5)
      recorder.send(command)
      _ = try await answered
    } catch {
      if helper === recorder, !isStopping {
        if (error as? HelperError)?.code == "timeout" {
          logWarning("The recorder did not answer “\(command)”")
        } else {
          await end(error: error, openEditor: false)
        }
      }
      return false
    }

    return helper === recorder && !isStopping
  }

  static func pause() async {
    guard isActive, hasStarted, !isPaused, !isStopping, !isCommandPending, await send("pause", expecting: "paused") else { return }
    isPaused = true
    overallDuration += now - currentDurationStart
    currentDurationStart = 0
    Tray.set(.paused)
  }

  static func resume() async {
    guard isActive, hasStarted, isPaused, !isStopping, !isCommandPending, await send("resume", expecting: "resumed") else { return }
    isPaused = false
    currentDurationStart = now
    Tray.set(.recording)
  }

  // MARK: A recording that a crash left behind

  /// Returns whether there was one
  static func recoverInterruptedRecording() async -> Bool {
    guard let recording = Core.value("recordings.active") as? [String: Any], let filePath = recording["filePath"] as? String else { return false }
    defer { Core.value("recordings.clearActive", ["filePath": filePath]) }

    let name = recording["name"] as? String
    let title = "reKap didn't shut down correctly."
    let showInFinder = DialogButton("Show in Finder") { _ in NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: filePath)]) }
    let showInEditor: (String) -> DialogButton = { path in
      DialogButton("Show in Editor") { _ in
        let video = Videos.getOrCreate(filePath: path, title: name?.isEmpty == false ? name : nil, isNewRecording: true)
        try? await Windows.openEditor(video)
      }
    }

    var problem: String?

    do {
      let info = try await Helper.runJson(["probe", filePath])
      if info["hasVideo"] as? Bool != true || (number(info["duration"]) ?? 0) <= 0 { problem = "The file does not contain any video" }
    } catch {
      problem = error.localizedDescription
    }

    guard let problem else {
      await Windows.showDialog(
        title: title, detail: "Looks like reKap crashed during a recording. reKap was able to locate the file and it appears to be playable.",
        buttons: [DialogButton("Close"), showInFinder, showInEditor(filePath)])
      return true
    }

    guard recording["exists"] as? Bool == true else {
      await Windows.showDialog(
        title: title, detail: "Looks like reKap crashed during a recording. Unfortunately, the recording could not be found.",
        buttons: [DialogButton("Close")])
      return true
    }

    let failedButtons = [
      DialogButton("Close"),
      DialogButton("Copy Error") { _ in
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(problem, forType: .string)
      },
      showInFinder,
    ]

    await Windows.showDialog(
      title: title, message: "We can attempt to repair the recording.",
      detail: "Looks like reKap crashed during a recording. We were able to locate the file. Unfortunately, it appears to be corrupt.\n\n\(problem)",
      buttons: failedButtons + [
        DialogButton("Attempt to Fix", activeLabel: "Attempting to Fix…") { dialog in
          // Remuxing through the helper rewrites what AVFoundation can still read
          let repaired = Temporary.file(extension: "mp4")
          let helper = HelperProcess(["export", filePath, repaired])

          if (try? await helper.waitFor("done")) != nil {
            await dialog.update(
              "The recording was successfully repaired.", 2,
              [
                DialogButton("Close"),
                DialogButton("Show in Finder") { _ in NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: repaired)]) },
                showInEditor(repaired),
              ])
          } else {
            await dialog.update("reKap was unable to repair the recording.", 2, failedButtons)
          }
        }
      ], defaultId: 3, cancelId: 0)
    return true
  }
}
