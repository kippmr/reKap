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

  @Test func saysWhatIsWrongWithAnExport() async {
    #expect(await code(.exportRecording, ["input": "relative.mp4"]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": "/no/such/video.mp4"]) == .notFound)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "start": 500]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "output": .string("\(output)/clip.mov")]) == .invalidParams)
    #expect(await code(.exportRecording, ["input": .string(Setup.input), "output": "videos/clip.mp4"]) == .invalidParams)
  }
}
