import AVFoundation
import CoreMedia

enum AudioSource: Int, Sendable, CaseIterable {
    case system, microphone
}

struct PipelineConfiguration: Sendable {
    var url: URL
    var width: Int
    var height: Int
    var fps: Int
    var codec: VideoCodec
    var hdr = false
    var bitrate: Int?
    var quality: Double?
    var audioSources: [AudioSource] = []
    /// Fragmented MP4: after a crash the file is playable up to the last completed fragment.
    var fragmentInterval = 1.0
}

struct PipelineSummary: Sendable {
    var path: String?
    var duration: Double
    var frames: Int
    var dropped: Int
}

/// Timeline + AVAssetWriter. It only sees pixel buffers and timestamps, so ScreenCaptureKit and the
/// synthetic test source drive exactly the same code. Not thread-safe: confine it to one queue.
///
/// Zero-copy: the IOSurface-backed CVPixelBuffer from the capture source is handed to the
/// VideoToolbox encoder as is (4:2:0 in, 4:2:0 encoded), retimed by the adaptor without copying.
final class RecordingPipeline {
    private(set) var configuration: PipelineConfiguration
    private let writer: AVAssetWriter
    private let videoReceiver: AVAssetWriterInput.PixelBufferReceiver
    private var audioReceivers: [AudioSource: AVAssetWriterInput.SampleBufferReceiver] = [:]
    private var audioEnd: [AudioSource: CMTime] = [:]
    /// Sources that have not written a buffer since the last resume.
    private var audioAwaitingResume: Set<AudioSource> = []

    private var timeline = PauseTimeline()
    private var lastVideoTime = CMTime.invalid
    /// Latest frame seen while paused; written at the resume point so the picture is current
    /// even if the screen stays static after resuming.
    private var heldFrame: CVReadOnlyPixelBuffer?
    /// Most recent picture and when the source produced it, for `keepAlive`.
    private var lastFrame: CVReadOnlyPixelBuffer?
    private var lastSourceTime = CMTime.invalid
    private var finished = false

    private(set) var frames = 0
    private(set) var dropped = 0
    private(set) var failure: (any Error)?

    var hasStarted: Bool { timeline.hasStarted }
    var isPaused: Bool { timeline.isPaused }

    init(configuration: PipelineConfiguration) throws {
        self.configuration = configuration
        try? FileManager.default.removeItem(at: configuration.url)
        try FileManager.default.createDirectory(
            at: configuration.url.deletingLastPathComponent(), withIntermediateDirectories: true)

        writer = try AVAssetWriter(outputURL: configuration.url, fileType: .mp4)
        writer.movieFragmentInterval = CMTime(seconds: configuration.fragmentInterval, preferredTimescale: 600)
        writer.shouldOptimizeForNetworkUse = false

        func makeSettings(_ codec: VideoCodec) -> [String: Any] {
            VideoSettings.output(
                codec: codec, width: configuration.width, height: configuration.height,
                fps: configuration.fps, bitrate: configuration.bitrate, quality: configuration.quality,
                hdr: configuration.hdr, realTime: true)
        }
        var settings = makeSettings(configuration.codec)
        if !writer.canApply(outputSettings: settings, forMediaType: .video), configuration.codec == .h264 {
            // The H.264 encoder tops out around 4096 px wide (e.g. a full 5K display); HEVC does not.
            Output.log("h264 cannot encode \(configuration.width)x\(configuration.height), using hevc")
            self.configuration.codec = .hevc
            settings = makeSettings(.hevc)
        }
        guard writer.canApply(outputSettings: settings, forMediaType: .video) else {
            throw HelperError(
                "Encoder rejects \(configuration.codec.rawValue) \(configuration.width)x\(configuration.height)",
                code: "encoder")
        }
        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        videoInput.mediaTimeScale = 60_000
        Self.markRealTime(videoInput)
        // macOS 26+ receivers replace add(_:) / the pixel buffer adaptor; appendImmediately is the
        // real-time path (it reports "not ready" instead of blocking the capture queue).
        videoReceiver = writer.inputPixelBufferReceiver(for: videoInput, pixelBufferAttributes: nil)

        for source in configuration.audioSources {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: VideoSettings.aacOutput())
            Self.markRealTime(input)
            audioReceivers[source] = writer.inputReceiver(for: input)
        }

        try writer.start()
    }

    /// `expectsMediaDataInRealTime` is deprecated for Swift in the macOS 27 SDK in favour of
    /// `appendImmediately`, but on 27.2 the writer still needs it: without it, a video input stops
    /// accepting frames for about a second at every fragment boundary while it waits to interleave
    /// audio (measured with `_synth --audio`: 110 of 180 frames refused without it, 0 with it).
    /// Set through KVC so the build stays warning-free; drop this once the receivers imply it.
    private static func markRealTime(_ input: AVAssetWriterInput) {
        input.setValue(true, forKey: "expectsMediaDataInRealTime")
    }

    // MARK: Input

    /// Returns true when this frame started the recording (the first frame written).
    @discardableResult
    func appendVideo(_ pixelBuffer: CVReadOnlyPixelBuffer, at time: CMTime) -> Bool {
        guard !finished else { return false }
        if !timeline.hasStarted {
            if timeline.isPaused {
                heldFrame = pixelBuffer
                return false
            }
            timeline.start(at: time)
            writer.startSession(atSourceTime: .zero)
            lastFrame = pixelBuffer
            lastSourceTime = time
            write(pixelBuffer, at: .zero)
            return true
        }
        switch timeline.map(time) {
        case .time(let mapped):
            lastFrame = pixelBuffer
            lastSourceTime = time
            write(pixelBuffer, at: mapped)
        case .paused: heldFrame = pixelBuffer
        case .discard: break
        }
        return false
    }

    /// Screen capture only delivers frames when something changes. Re-submitting the current picture
    /// while the screen is static keeps movie fragments flowing (crash safety needs samples to cut a
    /// fragment) and bounds the longest frame duration. It encodes to a few bytes.
    func keepAlive(at time: CMTime, ifIdleFor interval: CMTime) {
        guard !finished, timeline.hasStarted, !timeline.isPaused, let lastFrame,
            time - lastSourceTime >= interval
        else { return }
        appendVideo(lastFrame, at: time)
    }

    func appendAudio(_ sampleBuffer: CMSampleBuffer, from source: AudioSource) {
        guard !finished, failure == nil, let receiver = audioReceivers[source],
            sampleBuffer.numSamples > 0, sampleBuffer.dataReadiness == .ready,
            case .time(var mapped) = timeline.map(sampleBuffer.presentationTimeStamp)
        else { return }
        // Never start before the previous buffer ended. The buffer that straddles a pause runs past
        // the pause point, so the first ones after the resume overlap it: those are dropped rather
        // than pushed back, which would leave all later audio that much behind the picture.
        if let end = audioEnd[source], mapped < end {
            if audioAwaitingResume.contains(source) { return }
            mapped = end
        }
        audioAwaitingResume.remove(source)

        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: mapped, decodeTimeStamp: .invalid)
        if let existing = try? sampleBuffer.sampleTimingInfo(at: 0) { timing.duration = existing.duration }
        var retimed: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(
            allocator: kCFAllocatorDefault, sampleBuffer: sampleBuffer, sampleTimingEntryCount: 1,
            sampleTimingArray: &timing, sampleBufferOut: &retimed)
        // The copy is ours alone, so handing it to the writer is a real ownership transfer.
        guard let copy = retimed else { return }
        nonisolated(unsafe) let owned = copy
        let duration = CMSampleBufferGetDuration(sampleBuffer)
        do {
            if try receiver.appendImmediately(CMReadySampleBuffer(unsafeBuffer: owned)) {
                audioEnd[source] = mapped + duration
            }
        } catch {
            noteFailure(error)
        }
    }

    private func write(_ pixelBuffer: CVReadOnlyPixelBuffer, at time: CMTime) {
        guard failure == nil else { return }
        guard !lastVideoTime.isValid || time > lastVideoTime else {
            dropped += 1
            return
        }
        do {
            if try videoReceiver.appendImmediately(pixelBuffer, with: time) {
                lastVideoTime = time
                frames += 1
            } else {
                dropped += 1  // encoder is behind; never block the capture queue
            }
        } catch {
            noteFailure(error)
        }
    }

    private func noteFailure(_ error: any Error) {
        if failure == nil { failure = writer.error ?? error }
    }

    // MARK: Pause / resume

    func pause(at time: CMTime) {
        timeline.pause(at: time)
    }

    func resume(at time: CMTime) {
        guard timeline.isPaused else { return }
        timeline.resume(at: time)
        audioAwaitingResume = Set(audioReceivers.keys)
        guard let frame = heldFrame else { return }
        heldFrame = nil
        appendVideo(frame, at: time)
    }

    // MARK: Finish

    /// Finalizes the file. `completion` runs on an arbitrary queue.
    func finish(at time: CMTime, completion: @escaping @Sendable (PipelineSummary, (any Error)?) -> Void) {
        guard !finished else { return }
        finished = true
        heldFrame = nil
        let closingFrame = lastFrame
        lastFrame = nil
        let url = configuration.url

        guard timeline.hasStarted else {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
            completion(PipelineSummary(path: nil, duration: 0, frames: 0, dropped: dropped), failure)
            return
        }

        // The last frame stays on screen until the stop (or pause) instant.
        let frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(1, configuration.fps)))
        let end = max(timeline.mapEnd(time), lastVideoTime.isValid ? lastVideoTime + frameDuration : .zero)

        // Written twice more, in the last two frames before the end. How long the last frame lasts
        // is otherwise only in the end of the session, which AVFoundation reads and ffmpeg does
        // not: a recording of a screen that stood still at the end was converted without that end.
        // Twice, because a converter gives the last frame the duration of the one before it.
        if writer.status == .writing, let closingFrame, lastVideoTime.isValid {
            for framesBeforeEnd in [2, 1] {
                let closing = end - CMTimeMultiply(frameDuration, multiplier: Int32(framesBeforeEnd))
                if closing > lastVideoTime { write(closingFrame, at: closing) }
            }
        }

        let summary = PipelineSummary(path: url.path, duration: end.seconds, frames: frames, dropped: dropped)
        let earlierFailure = failure

        if writer.status == .writing {
            videoReceiver.finish()
            audioReceivers.values.forEach { $0.finish() }
            writer.endSession(atSourceTime: end)
        }
        nonisolated(unsafe) let writer = writer
        writer.finishWriting {
            // On failure the fragments already on disk remain playable, so the path is still reported.
            completion(summary, earlierFailure ?? (writer.status == .failed ? writer.error : nil))
        }
    }
}
