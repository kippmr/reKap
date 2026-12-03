import AVFoundation
import AppKit
import CoreGraphics
import ScreenCaptureKit

/// SCStream -> RecordingPipeline. All mutable state lives on `queue`, which is also the
/// sample-handler queue, so frames go from the callback into the encoder without a thread hop.
final class ScreenRecorder: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private enum State { case starting, recording, stopping }

    private let queue = DispatchQueue(label: "rekap-helper.record", qos: .userInteractive)
    private let launchUptime: TimeInterval
    private var state = State.starting
    private var pendingStop: String?
    private var pipeline: RecordingPipeline?
    private var stream: SCStream?
    private var signalSources: [any DispatchSourceSignal] = []
    private var keepAliveTimer: (any DispatchSourceTimer)?

    init(launchUptime: TimeInterval) {
        self.launchUptime = launchUptime
        super.init()
    }

    // MARK: Start

    func start(options: RecordOptions) async throws {
        guard CGPreflightScreenCaptureAccess() else {
            throw HelperError(
                "Screen Recording permission has not been granted (run `permissions --request screen`)",
                code: "screen-permission")
        }

        // Window filters assert (CGS_REQUIRE_INIT) unless the process has a window-server connection.
        await MainActor.run { _ = NSApplication.shared }

        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let filter: SCContentFilter
        let sourceRect: CGRect?
        let displayID: CGDirectDisplayID

        if let windowId = options.windowId {
            guard let window = content.windows.first(where: { $0.windowID == windowId }) else {
                throw HelperError("No shareable window with id \(windowId)", code: "not-found")
            }
            filter = SCContentFilter(desktopIndependentWindow: window)
            sourceRect = nil
            displayID =
                content.displays.max {
                    $0.frame.intersection(window.frame).area < $1.frame.intersection(window.frame).area
                }?.displayID ?? CGMainDisplayID()
        } else {
            displayID = options.displayId ?? CGMainDisplayID()
            guard let display = content.displays.first(where: { $0.displayID == displayID }) else {
                throw HelperError("No display with id \(displayID)", code: "not-found")
            }
            let excludedPids = Set(options.excludePids ?? [])
            let excludedBundles = Set(options.excludeBundleIds ?? [])
            let excluded = content.applications.filter {
                excludedPids.contains($0.processID) || excludedBundles.contains($0.bundleIdentifier)
            }
            filter = SCContentFilter(display: display, excludingApplications: excluded, exceptingWindows: [])
            let full = CGRect(x: 0, y: 0, width: display.width, height: display.height)
            if let crop = options.cropRect {
                // Points, top-left origin, relative to the display: the same space SCStream uses.
                let rect = CGRect(x: crop.x, y: crop.y, width: crop.width, height: crop.height)
                    .integral.intersection(full)
                guard rect.width >= 2, rect.height >= 2 else {
                    throw HelperError("cropRect does not intersect the display", code: "usage")
                }
                sourceRect = rect
            } else {
                sourceRect = full
            }
        }

        let scale = Double(filter.pointPixelScale)
        let pointSize = sourceRect?.size ?? filter.contentRect.size
        let width = VideoSettings.even(pointSize.width * scale)
        let height = VideoSettings.even(pointSize.height * scale)
        let maxFps = await Displays.maximumFramesPerSecond(for: displayID)
        let fps = min(max(options.fps ?? 30, 1), maxFps)
        let hdr = options.hdr ?? false
        let codec = hdr ? VideoCodec.hevc : try VideoCodec(option: options.codec)

        let captureMicrophone = options.microphoneDeviceId != nil
        let captureSystemAudio = options.systemAudio ?? false
        if captureMicrophone, AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
            throw HelperError(
                "Microphone permission has not been granted (run `permissions --request microphone`)",
                code: "microphone-permission")
        }

        let config =
            hdr
            ? SCStreamConfiguration(preset: .captureHDRRecordingPreservedSDRHDR10)
            : SCStreamConfiguration()
        config.width = width
        config.height = height
        if let sourceRect { config.sourceRect = sourceRect }
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
        config.queueDepth = 6
        config.showsCursor = options.showCursor ?? true
        config.showMouseClicks = options.highlightClicks ?? false
        config.streamName = "reKap"
        if !hdr {
            // Biplanar 4:2:0 video range is the hardware encoder's native input: no conversion pass.
            config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
            config.colorSpaceName = CGColorSpace.sRGB
            config.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
        }
        config.capturesAudio = captureSystemAudio
        config.sampleRate = 48_000
        config.channelCount = 2
        config.excludesCurrentProcessAudio = true
        config.captureMicrophone = captureMicrophone
        if let id = options.microphoneDeviceId, id != "default", !id.isEmpty {
            config.microphoneCaptureDeviceID = id
        }

        var audioSources: [AudioSource] = []
        if captureSystemAudio { audioSources.append(.system) }
        if captureMicrophone { audioSources.append(.microphone) }
        let pipeline = try RecordingPipeline(
            configuration: PipelineConfiguration(
                url: options.outputURL, width: width, height: height, fps: fps, codec: codec, hdr: hdr,
                bitrate: options.bitrate, quality: options.quality, audioSources: audioSources))

        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        do {
            try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            if captureSystemAudio { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue) }
            if captureMicrophone { try stream.addStreamOutput(self, type: .microphone, sampleHandlerQueue: queue) }
            queue.sync {
                self.pipeline = pipeline
                self.stream = stream
            }
            try await stream.startCapture()
        } catch {
            queue.sync { self.state = .stopping }
            pipeline.finish(at: hostTimeNow()) { _, _ in }
            throw error
        }

        queue.async {
            guard self.state == .starting else { return }
            self.state = .recording
            self.startKeepAlive()
            if let reason = self.pendingStop { self.stop(reason: reason) }
        }
    }

    private func startKeepAlive() {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 0.5, repeating: 0.5, leeway: .milliseconds(50))
        timer.setEventHandler { [weak self] in
            guard let self, self.state == .recording else { return }
            // Slightly in the past so a real frame that is still in flight never sorts before it.
            let time = hostTimeNow() - CMTime(value: 1, timescale: 10)
            self.pipeline?.keepAlive(at: time, ifIdleFor: CMTime(value: 1, timescale: 1))
            self.checkFailure()
        }
        timer.resume()
        keepAliveTimer = timer
    }

    // MARK: Control (callable from any thread)

    func installSignalHandlers() {
        for number in [SIGINT, SIGTERM, SIGHUP] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: queue)
            source.setEventHandler { [weak self] in self?.stop(reason: "signal") }
            source.resume()
            signalSources.append(source)
        }
    }

    func handle(command: String) {
        queue.async {
            switch command {
            case "pause":
                guard self.state == .recording, let pipeline = self.pipeline, !pipeline.isPaused else { return }
                pipeline.pause(at: hostTimeNow())
                Output.emit(["event": "paused"])
            case "resume":
                guard self.state == .recording, let pipeline = self.pipeline, pipeline.isPaused else { return }
                pipeline.resume(at: hostTimeNow())
                Output.emit(["event": "resumed"])
                self.checkFailure()
            case "stop":
                self.stop(reason: "command")
            case "":
                break
            default:
                Output.log("unknown command: \(command)")
            }
        }
    }

    func requestStop(reason: String) {
        queue.async { self.stop(reason: reason) }
    }

    // MARK: Queue-confined

    private func stop(reason: String, error: (any Error)? = nil, streamEnded: Bool = false) {
        dispatchPrecondition(condition: .onQueue(queue))
        switch state {
        case .stopping: return
        case .starting:
            pendingStop = pendingStop ?? reason
            return
        case .recording: break
        }
        state = .stopping
        keepAliveTimer?.cancel()
        let stopTime = hostTimeNow()

        let finalize: @Sendable () -> Void = { [self] in
            queue.async {
                guard let pipeline = self.pipeline else { exit(1) }
                self.pipeline = nil
                pipeline.finish(at: stopTime) { summary, writerError in
                    if let writerError {
                        var object = Output.errorObject(writerError)
                        object["path"] = summary.path ?? NSNull()
                        Output.emit(object)
                        exit(1)
                    }
                    var object: [String: Any] = [
                        "event": "stopped",
                        "reason": reason,
                        "path": summary.path ?? NSNull(),
                        "duration": json(summary.duration),
                        "frames": summary.frames,
                        "dropped": summary.dropped,
                    ]
                    if let error { object["error"] = (error as NSError).localizedDescription }
                    Output.emit(object)
                    exit(0)
                }
            }
        }

        if streamEnded || stream == nil {
            finalize()
        } else {
            // Don't hang forever if the capture service never answers.
            queue.asyncAfter(deadline: .now() + 3, execute: finalize)
            stream?.stopCapture { _ in finalize() }
        }
    }

    private func checkFailure() {
        guard state == .recording, let failure = pipeline?.failure else { return }
        Output.log("stopping after writer failure: \(failure)")
        stop(reason: "writer-error", error: failure)
    }

    // MARK: SCStreamOutput

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard state == .recording || state == .starting, let pipeline else { return }
        switch type {
        case .screen:
            guard
                let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                    as? [[SCStreamFrameInfo: Any]],
                let rawStatus = attachments.first?[.status] as? Int,
                SCFrameStatus(rawValue: rawStatus) == .complete,
                let imageBuffer = sampleBuffer.imageBuffer
            else { return }
            // ScreenCaptureKit never mutates a delivered surface, so a read-only view of it is sound.
            nonisolated(unsafe) let pixelBuffer = imageBuffer
            if pipeline.appendVideo(CVReadOnlyPixelBuffer(unsafeBuffer: pixelBuffer), at: sampleBuffer.presentationTimeStamp) {
                let elapsed = (ProcessInfo.processInfo.systemUptime - launchUptime) * 1000
                Output.emit([
                    "event": "started",
                    "path": pipeline.configuration.url.path,
                    "width": pipeline.configuration.width,
                    "height": pipeline.configuration.height,
                    "fps": pipeline.configuration.fps,
                    "codec": pipeline.configuration.codec.rawValue,
                    "timeToFirstFrameMs": Int(elapsed.rounded()),
                ])
            }
        case .audio:
            pipeline.appendAudio(sampleBuffer, from: .system)
        case .microphone:
            pipeline.appendAudio(sampleBuffer, from: .microphone)
        @unknown default:
            break
        }
        checkFailure()
    }

    // MARK: SCStreamDelegate

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        let reason: String
        switch SCStreamError.Code(rawValue: (error as NSError).code) {
        case .userStopped: reason = "user-stopped"  // the system "Stop Sharing" control
        case .systemStoppedStream: reason = "system-stopped"
        case .insufficientStorage: reason = "insufficient-storage"
        default: reason = "stream-error"  // e.g. display disconnected
        }
        queue.async {
            if self.state == .starting { self.state = .recording }
            self.stop(reason: reason, error: error, streamEnded: true)
        }
    }
}

extension CGRect {
    fileprivate var area: CGFloat { isNull ? 0 : width * height }
}
