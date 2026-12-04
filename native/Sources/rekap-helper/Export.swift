import AVFoundation

/// Trim / scale / frame-rate / codec conversion to MP4. Hardware decode -> hardware encode with
/// IOSurface-backed 4:2:0 buffers in between; falls back to a stream copy when nothing changes.
enum Export {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv, flags: ["mute"])
        let input = try existingFileURL(try args.positional(0, "in"))
        let output = fileURL(try args.positional(1, "out"))
        guard input != output else { throw HelperError("<in> and <out> must differ", code: "usage") }

        let asset = AVURLAsset(url: input, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let assetDuration = try await asset.load(.duration)
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else {
            throw HelperError("No video track in \(input.path)", code: "unsupported")
        }
        let mute = args.flag("mute")
        let audioTrack = mute ? nil : try await asset.loadTracks(withMediaType: .audio).first
        let (naturalSize, transform, formats) = try await videoTrack.load(
            .naturalSize, .preferredTransform, .formatDescriptions)
        // Not the nominal (average) rate: for a variable frame rate recording that is far too low
        let effectiveFps = try await FrameRate.effective(of: videoTrack)
        let sourceCodec = formats.first.flatMap { VideoCodec(fourcc: fourCharCode($0.mediaSubType.rawValue)) }
        let sourceWidth = Int(naturalSize.width.rounded())
        let sourceHeight = Int(naturalSize.height.rounded())
        let sourceFps = effectiveFps > 0 ? effectiveFps : 30

        // Time range
        let start = max(0, try args.double("start") ?? 0)
        let end = min(try args.double("end") ?? assetDuration.seconds, assetDuration.seconds)
        guard end > start else { throw HelperError("--end must be greater than --start", code: "usage") }
        let range = CMTimeRange(
            start: CMTime(seconds: start, preferredTimescale: 60_000),
            end: CMTime(seconds: end, preferredTimescale: 60_000))

        // Target format
        let codec = try args.string("codec").map { try VideoCodec(option: $0) } ?? sourceCodec ?? .h264
        var width = try args.int("width")
        var height = try args.int("height")
        let aspect = Double(sourceWidth) / Double(max(1, sourceHeight))
        if let w = width, height == nil { height = VideoSettings.even(Double(w) / aspect) }
        if let h = height, width == nil { width = VideoSettings.even(Double(h) * aspect) }
        let targetWidth = VideoSettings.even(Double(width ?? sourceWidth))
        let targetHeight = VideoSettings.even(Double(height ?? sourceHeight))
        let requestedFps = try args.double("fps")
        if let requestedFps, requestedFps <= 0 { throw HelperError("--fps must be positive", code: "usage") }
        let reducesFps = requestedFps.map { $0 < sourceFps - 0.5 } ?? false
        let targetFps = reducesFps ? requestedFps! : sourceFps
        let bitrate = try args.int("bitrate")
        let quality = try args.double("quality")

        try? FileManager.default.removeItem(at: output)
        try FileManager.default.createDirectory(
            at: output.deletingLastPathComponent(), withIntermediateDirectories: true)

        let passthrough =
            sourceCodec == codec && targetWidth == sourceWidth && targetHeight == sourceHeight
            && !reducesFps && bitrate == nil && quality == nil
        if passthrough {
            try await copy(asset: asset, videoTrack: videoTrack, audioTrack: audioTrack, range: range, to: output)
        } else {
            let job = TranscodeJob(
                asset: asset, videoTrack: videoTrack, audioTrack: audioTrack, range: range, output: output,
                videoSettings: VideoSettings.output(
                    codec: codec, width: targetWidth, height: targetHeight,
                    fps: Int(targetFps.rounded()), bitrate: bitrate, quality: quality, hdr: false,
                    realTime: false, scalingMode: AVVideoScalingModeResizeAspectFill),
                transform: transform, dropToFps: reducesFps ? targetFps : nil)
            try await job.run()
        }

        let size = (try? output.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        Output.emit([
            "event": "done", "path": output.path, "mode": passthrough ? "passthrough" : "transcode",
            "codec": codec.rawValue, "width": targetWidth, "height": targetHeight,
            "fps": json(targetFps), "duration": json(end - start), "fileSize": size,
        ])
    }

    /// No re-encode: the compressed samples are copied, the trim is expressed in the edit list.
    private static func copy(
        asset: AVURLAsset, videoTrack: AVAssetTrack, audioTrack: AVAssetTrack?, range: CMTimeRange, to output: URL
    ) async throws {
        let composition = AVMutableComposition()
        for track in [videoTrack, audioTrack].compactMap({ $0 }) {
            guard
                let target = composition.addMutableTrack(
                    withMediaType: track.mediaType, preferredTrackID: kCMPersistentTrackID_Invalid)
            else { continue }
            try target.insertTimeRange(range, of: track, at: .zero)
            if track.mediaType == .video { target.preferredTransform = try await track.load(.preferredTransform) }
        }
        guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetPassthrough)
        else { throw HelperError("Passthrough export is not available for this file", code: "unsupported") }

        nonisolated(unsafe) let unsafeSession = session
        let progress = Task {
            for await state in unsafeSession.states(updateInterval: 0.1) {
                if case .exporting(let progress) = state {
                    Output.emit(["event": "progress", "fraction": json(progress.fractionCompleted)])
                }
            }
        }
        defer { progress.cancel() }
        try await session.export(to: output, as: .mp4)
        Output.emit(["event": "progress", "fraction": 1])
    }
}

/// AVAssetReader -> AVAssetWriter using the async provider/receiver API (macOS 26+): each track is
/// a task that pulls a decoded sample and awaits the writer's back-pressure. Nothing is copied.
private struct TranscodeJob {
    var asset: AVURLAsset
    var videoTrack: AVAssetTrack
    var audioTrack: AVAssetTrack?
    var range: CMTimeRange
    var output: URL
    var videoSettings: [String: Any]
    var transform: CGAffineTransform
    var dropToFps: Double?

    /// Audio formats that can be copied into an MP4 file without re-encoding.
    private static let mp4AudioFormats: Set<AudioFormatID> = [
        kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2, kAudioFormatMPEG4AAC_LD,
        kAudioFormatMPEG4AAC_ELD, kAudioFormatAC3, kAudioFormatEnhancedAC3, kAudioFormatMPEGLayer3,
    ]

    func run() async throws {
        let reader = try AVAssetReader(asset: asset)
        reader.timeRange = range
        let writer = try AVAssetWriter(outputURL: output, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true  // moov up front: instant open, streamable

        guard writer.canApply(outputSettings: videoSettings, forMediaType: .video) else {
            throw HelperError("Encoder rejects the requested output settings", code: "encoder")
        }
        let videoOutput = AVAssetReaderTrackOutput(
            track: videoTrack,
            outputSettings: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
            ])
        let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        videoInput.transform = transform
        // Each provider/receiver is used by exactly one child task below.
        nonisolated(unsafe) let videoProvider = reader.outputProvider(for: videoOutput)
        nonisolated(unsafe) let videoReceiver = writer.inputReceiver(for: videoInput)

        // Audio is copied as is when MP4 can hold it; otherwise (LPCM in a ProRes movie) it is
        // decoded and encoded to AAC.
        nonisolated(unsafe) var audioProvider:
            AVAssetReaderOutput.Provider<CMReadySampleBuffer<CMSampleBuffer.DynamicContent>>?
        nonisolated(unsafe) var audioReceiver: AVAssetWriterInput.SampleBufferReceiver?
        if let audioTrack {
            let format = try await audioTrack.load(.formatDescriptions).first
            let audioInput: AVAssetWriterInput
            let audioOutput: AVAssetReaderTrackOutput
            if let format, Self.mp4AudioFormats.contains(format.mediaSubType.rawValue) {
                audioInput = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: format)
                audioOutput = AVAssetReaderTrackOutput(track: audioTrack, outputSettings: nil)
            } else {
                let source = format?.audioStreamBasicDescription
                let channels = min(max(Int(source?.mChannelsPerFrame ?? 2), 1), 2)
                let sampleRate = [44_100.0, 48_000.0].contains(source?.mSampleRate ?? 0) ? source!.mSampleRate : 48_000
                audioOutput = AVAssetReaderTrackOutput(
                    track: audioTrack,
                    outputSettings: [
                        AVFormatIDKey: kAudioFormatLinearPCM,
                        AVSampleRateKey: sampleRate,
                        AVNumberOfChannelsKey: channels,
                    ])
                audioInput = AVAssetWriterInput(
                    mediaType: .audio,
                    outputSettings: [
                        AVFormatIDKey: kAudioFormatMPEG4AAC,
                        AVSampleRateKey: sampleRate,
                        AVNumberOfChannelsKey: channels,
                        AVEncoderBitRateKey: 80_000 * channels,
                    ])
            }
            audioProvider = reader.outputProvider(for: audioOutput)
            audioReceiver = writer.inputReceiver(for: audioInput)
        }

        try reader.start()
        try writer.start()
        writer.startSession(atSourceTime: range.start)

        let range = range
        let dropToFps = dropToFps
        do {
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask {
                    var nextSlot = 0
                    var lastProgress = -1.0
                    while let sample = try await videoProvider.next() {
                        let offset = (sample.presentationTimeStamp - range.start).seconds
                        if let dropToFps {
                            // Keep the first frame that reaches each 1/fps slot; timestamps are preserved.
                            let slot = Int((offset * dropToFps + 1e-6).rounded(.down))
                            if slot < nextSlot { continue }
                            nextSlot = slot + 1
                        }
                        try await videoReceiver.append(sample)
                        let fraction = min(max(offset / max(range.duration.seconds, 0.001), 0), 0.999)
                        if fraction - lastProgress >= 0.01 {
                            lastProgress = fraction
                            Output.emit(["event": "progress", "fraction": json((fraction * 1000).rounded() / 1000)])
                        }
                    }
                    videoReceiver.finish()
                }
                if let provider = audioProvider, let receiver = audioReceiver {
                    nonisolated(unsafe) let audioProvider = provider
                    nonisolated(unsafe) let audioReceiver = receiver
                    group.addTask {
                        while let sample = try await audioProvider.next() {
                            try await audioReceiver.append(sample)
                        }
                        audioReceiver.finish()
                    }
                }
                try await group.waitForAll()
            }
        } catch {
            reader.cancelReading()
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: output)
            throw reader.error ?? writer.error ?? error
        }

        // Running out of samples also happens when reading fails part-way: that is not a result.
        if reader.status == .failed {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: output)
            throw reader.error ?? HelperError("Reading \(asset.url.path) failed", code: "io")
        }

        writer.endSession(atSourceTime: range.end)
        await writer.finishWriting()
        if let error = writer.error { throw error }
        Output.emit(["event": "progress", "fraction": 1])
    }
}
