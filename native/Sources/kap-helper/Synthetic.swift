import AVFoundation
import CoreVideo

/// Hidden test commands. `_synth` drives the real RecordingPipeline with generated IOSurface frames
/// in real time (so pause/resume and kill -9 can be exercised without Screen Recording permission);
/// `_frames` reads a movie back and reports its frame timeline.
enum Synthetic {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv, flags: ["audio"])
        guard let out = args.string("out") else { throw HelperError("_synth needs --out", code: "usage") }
        let width = try args.int("width") ?? 1280
        let height = try args.int("height") ?? 720
        let fps = try args.int("fps") ?? 30
        let seconds = try args.double("seconds") ?? 3
        let pauseAt = try args.double("pause-at")
        let resumeAt = try args.double("resume-at")
        let withAudio = args.flag("audio")

        let pipeline = try RecordingPipeline(
            configuration: PipelineConfiguration(
                url: fileURL(out), width: width, height: height, fps: fps,
                codec: try VideoCodec(option: args.string("codec")),
                bitrate: try args.int("bitrate"), quality: try args.double("quality"),
                audioSources: withAudio ? [.system] : []))

        let begin = hostTimeNow()
        var paused = false
        var resumed = false
        var audioCursor = 0
        let total = Int(seconds * Double(fps))
        for index in 0..<total {
            let due = begin + CMTime(value: CMTimeValue(index), timescale: CMTimeScale(fps))
            let wait = (due - hostTimeNow()).seconds
            if wait > 0 { try await Task.sleep(for: .seconds(wait)) }
            let now = hostTimeNow()
            let elapsed = (now - begin).seconds
            if let pauseAt, !paused, elapsed >= pauseAt {
                paused = true
                pipeline.pause(at: now)
                Output.emit(["event": "paused"])
            }
            if let resumeAt, paused, !resumed, elapsed >= resumeAt {
                resumed = true
                pipeline.resume(at: now)
                Output.emit(["event": "resumed"])
            }
            if pipeline.appendVideo(try makeFrame(width: width, height: height, index: index), at: now) {
                Output.emit([
                    "event": "started", "path": fileURL(out).path, "width": width, "height": height, "fps": fps,
                    "codec": pipeline.configuration.codec.rawValue,
                ])
            }
            if withAudio {
                let count = 48_000 / fps
                let pts = begin + CMTime(value: CMTimeValue(audioCursor), timescale: 48_000)
                pipeline.appendAudio(try makeTone(start: audioCursor, count: count, at: pts), from: .system)
                audioCursor += count
            }
            if let failure = pipeline.failure { throw failure }
        }

        let (summary, error) = await withCheckedContinuation { continuation in
            pipeline.finish(at: begin + CMTime(seconds: seconds, preferredTimescale: 600)) {
                continuation.resume(returning: ($0, $1))
            }
        }
        if let error { throw error }
        Output.emit([
            "event": "stopped", "reason": "command", "path": summary.path ?? NSNull(),
            "duration": json(summary.duration), "frames": summary.frames, "dropped": summary.dropped,
        ])
    }

    private static func makeFrame(width: Int, height: Int, index: Int) throws -> CVReadOnlyPixelBuffer {
        var created: CVPixelBuffer?
        CVPixelBufferCreate(
            kCFAllocatorDefault, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as CFDictionary, &created)
        guard let created else { throw HelperError("CVPixelBufferCreate failed", code: "test") }
        nonisolated(unsafe) let buffer = created
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        if let luma = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) {
            let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
            memset(luma, 60, stride * height)
            let barWidth = max(8, width / 16)
            let barX = (index * 12) % max(1, width - barWidth)  // a bar sweeping left to right
            for row in 0..<height { memset(luma + row * stride + barX, 220, barWidth) }
        }
        if let chroma = CVPixelBufferGetBaseAddressOfPlane(buffer, 1) {
            memset(chroma, 128, CVPixelBufferGetBytesPerRowOfPlane(buffer, 1) * (height / 2))
        }
        return CVReadOnlyPixelBuffer(unsafeBuffer: buffer)
    }

    private static func makeTone(start: Int, count: Int, at time: CMTime) throws -> CMSampleBuffer {
        var description = AudioStreamBasicDescription(
            mSampleRate: 48_000, mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 8, mFramesPerPacket: 1, mBytesPerFrame: 8, mChannelsPerFrame: 2,
            mBitsPerChannel: 32, mReserved: 0)
        var format: CMAudioFormatDescription?
        CMAudioFormatDescriptionCreate(
            allocator: kCFAllocatorDefault, asbd: &description, layoutSize: 0, layout: nil, magicCookieSize: 0,
            magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
        var samples = [Float32](repeating: 0, count: count * 2)
        for frame in 0..<count {
            let value = Float32(sin(Double(start + frame) * 2 * .pi * 440 / 48_000) * 0.2)
            samples[frame * 2] = value
            samples[frame * 2 + 1] = value
        }
        let byteCount = samples.count * MemoryLayout<Float32>.size
        var block: CMBlockBuffer?
        CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: byteCount,
            blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0, dataLength: byteCount,
            flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
        guard let block, let format else { throw HelperError("audio buffer setup failed", code: "test") }
        CMBlockBufferReplaceDataBytes(with: samples, blockBuffer: block, offsetIntoDestination: 0, dataLength: byteCount)
        var sampleBuffer: CMSampleBuffer?
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(
            allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format, sampleCount: count,
            presentationTimeStamp: time, packetDescriptions: nil, sampleBufferOut: &sampleBuffer)
        guard let sampleBuffer else { throw HelperError("audio buffer setup failed", code: "test") }
        return sampleBuffer
    }

    /// `_frames <file>`: frame count, first/last pts and the largest gap between consecutive frames.
    static func frames(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        let asset = AVURLAsset(url: try existingFileURL(try args.positional(0, "file")))
        guard let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw HelperError("No video track", code: "unsupported")
        }
        let reader = try AVAssetReader(asset: asset)
        let provider = reader.outputProvider(for: AVAssetReaderTrackOutput(track: track, outputSettings: nil))
        try reader.start()
        var times: [Double] = []
        while let sample = try await provider.next() {
            if sample.sampleCount > 0 { times.append(sample.presentationTimeStamp.seconds) }
        }
        times.sort()
        let gaps = zip(times.dropFirst(), times).map { $0 - $1 }
        Output.emit([
            "frames": times.count, "first": json(times.first ?? .nan), "last": json(times.last ?? .nan),
            "maxGap": json(gaps.max() ?? .nan), "minGap": json(gaps.min() ?? .nan),
        ])
    }
}
