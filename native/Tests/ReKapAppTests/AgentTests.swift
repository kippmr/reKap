// Recording for agents, as far as it goes without recording the screen: requests answered by the
// app, and exports without the editor with the real helper, ffmpeg and gifsicle.
import Foundation
import ReKapCore
import Testing

@testable import ReKapApp

/// The helper is built next to the tests
private let helper = Bundle.module.bundleURL.deletingLastPathComponent().appendingPathComponent("rekap-helper").path
private let hasHelper = FileManager.default.isExecutableFile(atPath: helper)
private let hasTools = FileManager.default.isExecutableFile(atPath: "\(Binaries.directory)/ffmpeg") || {
  let repository = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().path
  return FileManager.default.isExecutableFile(atPath: "\(repository)/vendor/bin/ffmpeg")
}()

@MainActor
@Suite(.serialized, .enabled(if: hasHelper && hasTools, "needs the helper and vendor/bin: run `pnpm build:vendor`"))
struct AgentTests {
  private let output: String

  init() {
    setenv("REKAP_HELPER_PATH", helper, 1)
    output = "\(Setup.scratch)/agent-\(UUID().uuidString.prefix(6))"
    Settings.load()
    try? Settings.set("allowAgents", true)
  }

  private func ask(_ method: AgentMethod, _ params: JSON = [:]) async throws -> JSON {
    try AgentWire.result(of: await Agent.answer(AgentWire.request(method, params)))
  }

  private func code(_ method: AgentMethod, _ params: JSON = [:]) async -> AgentError.Code? {
    do {
      _ = try await ask(method, params)
      return nil
    } catch {
      return (error as? AgentError)?.code
    }
  }

  @Test func answersWithoutARecording() async throws {
    let status = try await ask(.recordingStatus)
    #expect(status["state"] == "idle")
    #expect(status["recording"] == nil)
    #expect(await code(.stopRecording) == .notRecording)
    #expect(await code(.pauseRecording) == .notRecording)
    #expect(await code(.record, ["duration": 1]) == .invalidParams)
    #expect(try AgentWire.result(of: await Agent.answer(#"{"id": 9, "method": "recording_status"}"#))["state"] == "idle")
    #expect(await Agent.answer("nonsense").hasPrefix(#"{"id":null,"error":{"code":"invalid-request""#))
  }

  @Test func refusesWhenTheUserTurnedAgentsOff() async throws {
    try Settings.set("allowAgents", false)
    defer { try? Settings.set("allowAgents", true) }
    #expect(await code(.recordingStatus) == .agentsDisabled)
    #expect(await code(.exportRecording, ["input": .string(Setup.input)]) == .agentsDisabled)
  }

  @Test func exportsAPartOfAVideoSmaller() async throws {
    let saved = try await ask(
      .exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/"), "start": 1, "end": 3, "maxWidth": 320, "previewFrames": 2])

    let path = asString(saved["path"])
    let info = await Setup.info(path)
    #expect(path.hasPrefix("\(output)/reKapture ") && path.hasSuffix(".webm"))
    #expect(saved["format"] == "webm")
    #expect(saved["width"] == 320)
    #expect(saved["height"] == 180)
    #expect(saved["duration"] == 2)
    #expect(saved["sourcePath"] == .string(Setup.input))
    #expect(saved["warnings"] == [])
    #expect(number(info["width"]) == 320)
    #expect(abs((number(info["duration"]) ?? 0) - 2) < 0.15)
    #expect(asNumber(saved["fileSize"]) == number((try FileManager.default.attributesOfItem(atPath: path))[.size]))

    // Pictures of the part that was kept, to check it by
    let frames = asList(saved["previewFrames"])
    #expect(frames.count == 2)
    #expect(frames.allSatisfy { FileManager.default.fileExists(atPath: asString($0["path"])) })
    #expect(asNumber(frames[0]["time"]) < asNumber(frames[1]["time"]) && asNumber(frames[1]["time"]) <= 2)

    // It is in the video history
    let listed = try await ask(.listRecordings, ["limit": 1])
    let newest = asList(listed["recordings"]).first
    #expect(newest?["path"] == .string(path))
    #expect(newest?["isAvailable"] == true)
  }

  @Test func takesTheFormatFromTheNameAndReplacesThatFile() async throws {
    let target = "\(output)/named/clip.gif"
    let first = try await ask(.exportRecording, ["input": .string(Setup.input), "output": .string(target), "end": 1, "maxWidth": 200, "previewFrames": 0])
    let second = try await ask(.exportRecording, ["input": .string(Setup.input), "output": .string(target), "end": 1, "maxWidth": 200, "previewFrames": 0])
    #expect(first["path"] == .string(target))
    #expect(second["path"] == .string(target))
    #expect(first["format"] == "gif")
    #expect(first["fps"] == 15)
    #expect(first["hasAudio"] == false)
    #expect(first["previewFrames"] == [])
    #expect(try FileManager.default.contentsOfDirectory(atPath: "\(output)/named") == ["clip.gif"])
  }

  @Test func scalesDownUntilTheFileFits() async throws {
    let whole = try await ask(.exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/"), "end": 2, "maxWidth": 1280, "previewFrames": 0])
    let limit = (asNumber(whole["fileSize"]) / 2).rounded()

    let fitted = try await ask(
      .exportRecording,
      ["input": .string(Setup.input), "output": .string("\(output)/"), "end": 2, "maxWidth": 1280, "maxBytes": .number(limit), "previewFrames": 0])

    #expect(asNumber(fitted["width"]) < 1280)
    let fits = asNumber(fitted["fileSize"]) <= limit || !asList(fitted["warnings"]).isEmpty
    #expect(fits)

    // A size nothing fits in: the smallest it gets, with a warning
    let hopeless = try await ask(
      .exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/"), "end": 2, "maxBytes": 100, "previewFrames": 0])
    #expect(hopeless["width"] == 320)
    let warning = asString(asList(hopeless["warnings"]).first)
    #expect(warning.contains("over the 100 asked for"))
  }

  @Test func forgetsVideosWithoutTouchingTheirFiles() async throws {
    let export = { (name: String) in
      try await self.ask(
        .exportRecording, ["input": .string(Setup.input), "output": .string("\(self.output)/forget/\(name)"), "end": 1, "maxWidth": 200, "previewFrames": 0])
    }

    let kept = asString(try await export("kept.webm")["path"])
    let deleted = asString(try await export("deleted.webm")["path"])
    let alsoDeleted = asString(try await export("also-deleted.webm")["path"])
    let untouched = asString(try await export("untouched.webm")["path"])
    let listed = { asList(try await self.ask(.listRecordings, ["limit": 500])["recordings"]).map { asString($0["path"]) } }
    #expect(try await listed().contains(kept))

    // By its path: the entry goes, the file stays
    let forgotten = try await ask(.forgetRecordings, ["path": .string(kept)])
    #expect(forgotten["removed"] == 1)
    #expect(forgotten["paths"] == [.string(kept)])
    #expect(FileManager.default.fileExists(atPath: kept))
    #expect(try await !listed().contains(kept))
    #expect(await code(.forgetRecordings, ["path": .string(kept)]) == .notFound)
    #expect(await code(.forgetRecordings) == .invalidParams)

    // Every one whose file is gone, and no other
    try FileManager.default.removeItem(atPath: deleted)
    try FileManager.default.removeItem(atPath: alsoDeleted)
    let cleaned = asList(try await ask(.forgetRecordings, ["missing": true])["paths"])
    #expect(cleaned.contains(.string(deleted)) && cleaned.contains(.string(alsoDeleted)) && !cleaned.contains(.string(untouched)))
    let left = try await listed()
    #expect(!left.contains(deleted) && !left.contains(alsoDeleted) && left.contains(untouched))
    #expect(try await ask(.forgetRecordings, ["missing": true])["removed"] == 0)
  }

  @Test func anExportOfAnExportKeepsItsRateAndSaysHowLongTheFileIs() async throws {
    let mp4 = try await ask(
      .exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/rate.mp4"), "end": 1.5, "maxWidth": 200, "previewFrames": 0])
    let written = await Setup.info(asString(mp4["path"]))
    #expect(mp4["duration"] == .number(((number(written["duration"]) ?? 0) * 1000).rounded() / 1000))

    let gif = try await ask(
      .exportRecording, ["input": mp4["path"] ?? "", "output": .string("\(output)/rate.gif"), "maxWidth": 100, "previewFrames": 0])
    #expect(gif["fps"] == 15)
    #expect(gif["duration"] == mp4["duration"])
  }

  @Test func theSameExportAskedForAtOnceIsMadeForEachOne() async throws {
    // They share one conversion: the first to finish must not clear it away under the others
    async let first = ask(.exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/twice/"), "end": 1, "maxWidth": 200, "previewFrames": 0])
    async let second = ask(.exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/twice/"), "end": 1, "maxWidth": 200, "previewFrames": 0])
    let paths = [asString(try await first["path"]), asString(try await second["path"])]
    #expect(Set(paths).count == 2)
    #expect(paths.allSatisfy { FileManager.default.fileExists(atPath: $0) })
  }

  @Test func saysWhatIsWrongWithAnExport() async {
    #expect(await code(.exportRecording, ["input": "relative.mp4"]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": "/no/such/video.mp4"]) == .notFound)
    // There, but not a video
    #expect(await code(.exportRecording, ["input": .string(Setup.scratch)]) == .exportFailed)
    #expect(await code(.exportRecording, ["input": .string(#filePath)]) == .exportFailed)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "start": 1, "end": 1.01]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "start": 500]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/clip.mov")]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "output": "videos/clip.mp4"]) == .invalidParams)
  }
}
