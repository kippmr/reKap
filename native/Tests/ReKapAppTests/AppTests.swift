// The parts of the app that work without a window: conversions with the real ffmpeg and gifsicle,
// child processes, menus built from templates, shortcuts, and finding a file that was moved.
import AppKit
import Foundation
import Testing

@testable import ReKapApp

private let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  .deletingLastPathComponent().path
private let hasTools = FileManager.default.isExecutableFile(atPath: "\(repository)/vendor/bin/ffmpeg")
  && FileManager.default.isExecutableFile(atPath: "\(repository)/vendor/bin/gifsicle")

@MainActor
enum Setup {
  static let scratch: String = {
    let path = Temporary.directory()
    Binaries.directory = "\(repository)/vendor/bin"
    Core.start(["userData": "\(path)/profile", "home": path, "cpuCount": 8, "totalMemory": 16 * 1024 * 1024 * 1024, "appName": "reKap"])
    return path
  }()

  static let input = Bundle.module.url(forResource: "input", withExtension: "mp4", subdirectory: "Fixtures")!.path

  /// What ffmpeg says about a file
  static func info(_ path: String) async -> [String: Any] {
    let output = try? await ChildProcess().run(Binaries.ffmpeg, ["-hide_banner", "-i", path], keepStdout: false)
    return Core.object("conversion.parseInfo", ["output": output?.stderr ?? ""])
  }

  static func options(_ changes: [String: Any] = [:]) -> [String: Any] {
    var options: [String: Any] = [
      "startTime": 1, "endTime": 3, "width": 640, "height": 360, "fps": 30, "shouldCrop": true, "shouldMute": true,
    ]
    options.merge(changes) { $1 }
    return options
  }
}

// One at a time: the conversions share the machine, and the core is one object
@MainActor
@Suite(.serialized, .enabled(if: hasTools, "vendor/bin has no ffmpeg and gifsicle: run `pnpm build:vendor`"))
struct ConversionTests {
  init() { _ = Setup.scratch }

  private func convert(_ format: String, _ options: [String: Any], input: String = Setup.input) async throws -> (path: String, updates: [String]) {
    var updates: [String] = []
    let conversion = Conversion.getOrCreate(Videos.getOrCreate(filePath: input), format, options)
    let path = try await conversion.filePath(waiter: UUID().uuidString) { text, _ in updates.append(text) }
    return (path, updates)
  }

  @Test func trimsAndScalesToMp4() async throws {
    let (path, _) = try await convert("mp4", Setup.options())
    let info = await Setup.info(path)
    #expect(path.hasSuffix("/input.mp4"))
    #expect(info["videoCodec"] as? String == "h264")
    #expect(number(info["width"]) == 640)
    #expect(number(info["height"]) == 360)
    #expect(abs((number(info["duration"]) ?? 0) - 2) < 0.15)
    #expect(Media.isAllowed(path))
  }

  @Test func oddSizesBecomeEvenForVideo() async throws {
    let (path, _) = try await convert("mp4", Setup.options(["width": 641, "height": 361]))
    let info = await Setup.info(path)
    #expect(number(info["width"]) == 642)
    #expect(number(info["height"]) == 362)
  }

  @Test func copiesTheStreamWhenNothingChanges() async throws {
    let started = Date()
    let (path, _) = try await convert(
      "mp4", ["startTime": 0, "endTime": 106.78, "width": 2560, "height": 1440, "fps": 60, "shouldCrop": false, "shouldMute": false])
    let info = await Setup.info(path)
    #expect(number(info["width"]) == 2560)
    #expect(abs((number(info["duration"]) ?? 0) - 106.78) < 0.2)
    // Re-encoding 107 seconds of 1440p takes far longer
    #expect(Date().timeIntervalSince(started) < 10)
  }

  @Test func makesGifsThatLoopOrNot() async throws {
    let options = Setup.options(["width": 320, "height": 180, "fps": 10])
    let (looping, updates) = try await convert("gif", options)
    let bytes = try Data(contentsOf: URL(fileURLWithPath: looping))
    #expect(bytes.prefix(6) == Data("GIF89a".utf8))
    // The application extension that makes a GIF repeat
    #expect(bytes.range(of: Data("NETSCAPE2.0".utf8)) != nil)
    #expect(updates.allSatisfy { $0.hasPrefix("Converting") || $0.hasPrefix("Compressing") })

    // The setting is part of what identifies a conversion: this is another file
    try Settings.set("loopExports", false)
    defer { try? Settings.set("loopExports", true) }
    let (once, _) = try await convert("gif", options)
    #expect(once != looping)
    #expect(try Data(contentsOf: URL(fileURLWithPath: once)).range(of: Data("NETSCAPE2.0".utf8)) == nil)
  }

  @Test func lossyGifsAreSmaller() async throws {
    let options = Setup.options(["width": 480, "height": 270, "fps": 15])
    let (plain, _) = try await convert("gif", options)
    try Settings.set("lossyCompression", true)
    defer { try? Settings.set("lossyCompression", false) }
    let (lossy, _) = try await convert("gif", options)

    let size = { (path: String) in (try FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0 }
    #expect(try size(lossy) < size(plain))
  }

  @Test func makesTheOtherFormats() async throws {
    for (format, codec, fileExtension) in [("webm", "vp9", "webm"), ("hevc", "hevc", "mp4"), ("av1", "av1", "mp4"), ("apng", "apng", "apng")] {
      let (path, _) = try await convert(format, Setup.options(["endTime": 2, "width": 320, "height": 180]))
      let info = await Setup.info(path)
      #expect(path.hasSuffix(".\(fileExtension)"), "\(format)")
      #expect(info["videoCodec"] as? String == codec, "\(format)")
      #expect(number(info["width"]) == 320, "\(format)")
    }
  }

  @Test func exportsThatWouldGetTheSameFileShareIt() async throws {
    let video = Videos.getOrCreate(filePath: Setup.input)
    let options = Setup.options(["width": 200, "height": 112])
    let conversion = Conversion.getOrCreate(video, "mp4", options)
    #expect(Conversion.getOrCreate(video, "mp4", options) === conversion)
    #expect(Conversion.getOrCreate(video, "mp4", Setup.options(["width": 202, "height": 112])) !== conversion)
    #expect(Conversion.getOrCreate(video, "webm", options) !== conversion)

    async let first = conversion.filePath(waiter: "a") { _, _ in }
    async let second = conversion.filePath(waiter: "b") { _, _ in }
    let paths = try await [first, second]
    #expect(paths[0] == paths[1])

    // Converted again when the system has cleaned up its temporary folder
    try FileManager.default.removeItem(atPath: paths[0])
    #expect(!conversion.fileExists)
    let again = try await conversion.filePath(waiter: "c") { _, _ in }
    #expect(FileManager.default.fileExists(atPath: again))
  }

  @Test func reportsWhyAConversionFailed() async throws {
    let broken = "\(Setup.scratch)/broken.mp4"
    try Data((0..<4096).map { UInt8(truncatingIfNeeded: $0 &* 31) }).write(to: URL(fileURLWithPath: broken))

    do {
      _ = try await convert("mp4", Setup.options(), input: broken)
      Issue.record("converted a file that is not a video")
    } catch let error as ShellError {
      #expect(error.message.hasPrefix("ffmpeg exited with code: "))
      #expect(error.message.contains("broken.mp4"))
    }
  }

  @Test func stopsOnceNobodyWaits() async throws {
    // Slow enough to still be running: 107 seconds of AV1
    let conversion = Conversion.getOrCreate(
      Videos.getOrCreate(filePath: Setup.input), "av1",
      ["startTime": 0, "endTime": 106, "width": 1280, "height": 720, "fps": 30, "shouldCrop": true, "shouldMute": true])

    let first = Task { @MainActor in try await conversion.filePath(waiter: "a") { _, _ in } }
    let second = Task { @MainActor in try await conversion.filePath(waiter: "b") { _, _ in } }
    try await Task.sleep(for: .milliseconds(700))

    let started = Date()
    conversion.abandon("a")
    await #expect(throws: CancelError.self) { try await first.value }
    conversion.abandon("b")
    await #expect(throws: CancelError.self) { try await second.value }
    #expect(Date().timeIntervalSince(started) < 5)
    #expect(!conversion.fileExists)
  }
}

@MainActor
struct ProcessTests {
  @Test func collectsOutputAndStatus() async throws {
    let output = try await ChildProcess().run("/bin/sh", ["-c", "echo out; echo err >&2; exit 3"])
    #expect(output.status == 3)
    #expect(output.stdout == "out\n")
    #expect(output.stderr == "err\n")
  }

  @Test func handsOverStandardErrorAsItComes() async throws {
    var chunks = ""
    let output = try await ChildProcess().run("/bin/sh", ["-c", "printf a >&2; sleep 0.2; printf b >&2"], keepStdout: false) { chunks += $0 }
    #expect(chunks == "ab")
    #expect(output.stdout.isEmpty)
  }

  @Test func cancels() async throws {
    let child = ChildProcess()
    let started = Date()
    Task { @MainActor in
      try await Task.sleep(for: .milliseconds(200))
      child.cancel()
    }
    _ = try await child.run("/bin/sleep", ["30"])
    #expect(child.wasCanceled)
    #expect(Date().timeIntervalSince(started) < 5)
  }

  @Test func aProgramThatDoesNotExistIsAnError() async {
    await #expect(throws: (any Error).self) { try await ChildProcess().run("/nowhere/tool", []) }
  }
}

@MainActor
struct MenuTests {
  @Test func readsShortcuts() throws {
    let shortcut = try #require(Accelerator("Command+Shift+5"))
    #expect(shortcut.modifiers == [.command, .shift])
    #expect(shortcut.keyEquivalent == "5")
    #expect(shortcut.keyCode == 23)

    #expect(Accelerator("Command+,")?.keyEquivalent == ",")
    #expect(Accelerator("Command+Alt+H")?.modifiers == [.command, .option])
    #expect(Accelerator("Control+Space")?.keyEquivalent == " ")
    #expect(Accelerator("Cmd+Plus")?.keyEquivalent == "+")
    #expect(Accelerator("Command+Y")?.keyEquivalent == "y")
    #expect(Accelerator("Command+Shift") == nil)
    #expect(Accelerator("") == nil)
  }

  @Test func buildsMenusFromTemplates() throws {
    var picked: [String] = []
    let menu = Menus.build([
      ["label": "About reKap", "action": "about"],
      ["type": "separator"],
      ["label": "Hidden", "visible": false, "action": "hidden"],
      ["label": "Preferences…", "accelerator": "Command+,", "action": "preferences"],
      ["label": "Export History", "enabled": false, "action": "exportHistory"],
      [
        "label": "Microphone",
        "submenu": [
          ["label": "None", "type": "checkbox", "checked": true, "action": "microphone.none"],
          ["label": "Built-in", "type": "checkbox", "checked": false, "action": "microphone.select", "value": "device-1"],
        ],
      ],
      ["role": "quit", "label": "Quit reKap", "accelerator": "Command+Q"],
    ]) { action, value in picked.append("\(action) \(value ?? "-")") }

    #expect(menu.items.map(\.title) == ["About reKap", "", "Preferences…", "Export History", "Microphone", "Quit reKap"])
    #expect(menu.items[1].isSeparatorItem)
    #expect(menu.items[2].keyEquivalent == ",")
    #expect(menu.items[2].keyEquivalentModifierMask == .command)
    #expect(!menu.items[3].isEnabled)
    #expect(menu.items[5].action == #selector(AppDelegate.quit(_:)))

    let microphones = try #require(menu.items[4].submenu)
    #expect(microphones.items.map(\.state) == [.on, .off])

    // Picking an item reports its action, with its value when it has one
    for item in [menu.items[0], microphones.items[1]] {
      _ = item.target?.perform(item.action, with: item)
    }
    #expect(picked == ["about -", "microphone.select device-1"])
  }

  @Test func theCoreMenusBecomeMenus() async {
    _ = Setup.scratch
    let record = Menus.record(isPaused: false)
    #expect(record.items.map(\.title) == ["0:00", "", "Pause", "Stop", "", "Quit reKap"])
    #expect(Menus.record(isPaused: true).items[2].title == "Resume")
  }
}

struct FileTests {
  @Test func findsAFileThatWasMoved() throws {
    // As the kernel names it: `/private/var`, not the `/var` link
    let directory = try #require(realpath(Temporary.directory(), nil).map { pointer in
      defer { free(pointer) }
      return String(cString: pointer)
    })
    defer { try? FileManager.default.removeItem(atPath: directory) }
    let original = "\(directory)/a.mp4"
    try Data("video".utf8).write(to: URL(fileURLWithPath: original))

    var status = stat()
    #expect(stat(original, &status) == 0)
    let key = "\(status.st_dev):\(status.st_ino)"
    #expect(currentPath(ofFileWithKey: key) == original)

    try FileManager.default.createDirectory(atPath: "\(directory)/elsewhere", withIntermediateDirectories: true)
    try FileManager.default.moveItem(atPath: original, toPath: "\(directory)/elsewhere/b.mp4")
    #expect(currentPath(ofFileWithKey: key) == "\(directory)/elsewhere/b.mp4")

    try FileManager.default.removeItem(atPath: "\(directory)/elsewhere/b.mp4")
    #expect(currentPath(ofFileWithKey: key) == nil)
    #expect(currentPath(ofFileWithKey: "not a key") == nil)
    #expect(currentPath(ofFileWithKey: "1:2:3") == nil)
  }

  @MainActor @Test func onlyServesFilesItWasToldAbout() {
    _ = Setup.scratch
    let directory = Temporary.directory()
    Media.allow("\(directory)/video.mp4")
    #expect(Media.isAllowed("\(directory)/video.mp4"))
    #expect(Media.isAllowed("\(directory)/nested/../video.mp4"))
    #expect(!Media.isAllowed("\(directory)/other.mp4"))
    #expect(!Media.isAllowed("/etc/passwd"))
    // The thumbnails of the video history, and nothing else of the profile
    #expect(Media.isAllowed("\(Setup.scratch)/profile/video-history/a.jpg"))
    #expect(!Media.isAllowed("\(Setup.scratch)/profile/config.json"))
  }
}
