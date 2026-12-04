import AVFoundation
import ImageIO
import UniformTypeIdentifiers

enum Probe {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        let url = try existingFileURL(try args.positional(0, "file"))
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration)
        let videoTracks = try await asset.loadTracks(withMediaType: .video)
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)

        var result: [String: Any] = [
            "duration": json(duration.seconds),
            "hasAudio": !audioTracks.isEmpty,
            "audioTracks": audioTracks.count,
            "hasVideo": !videoTracks.isEmpty,
            "fileSize": (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0,
        ]
        if let video = videoTracks.first {
            let (size, transform, averageFps, formats, bitrate) = try await video.load(
                .naturalSize, .preferredTransform, .nominalFrameRate, .formatDescriptions, .estimatedDataRate)
            let fps = try await FrameRate.effective(of: video)
            let displayed = size.applying(transform)
            result["width"] = Int(abs(displayed.width).rounded())
            result["height"] = Int(abs(displayed.height).rounded())
            result["fps"] = json(fps)
            result["averageFps"] = json(Double(averageFps))
            result["bitrate"] = json(Double(bitrate))
            result["codec"] = formats.first.map { fourCharCode($0.mediaSubType.rawValue) } ?? ""
        }
        Output.emit(result)
    }
}

enum FrameRate {
    /// The rate the track's frames come at while the picture is moving. Recordings are variable
    /// frame rate (frames only when the screen changes), so their average, `nominalFrameRate`,
    /// can be a small fraction of the capture rate.
    ///
    /// Taken from the fastest run of 9 frames, using the median duration in the run: a single
    /// short frame (a keep-alive or resume frame landing just before a real one) does not count.
    static func effective(of track: AVAssetTrack) async throws -> Double {
        let (nominalRate, hasCursors) = try await track.load(.nominalFrameRate, .canProvideSampleCursors)
        let nominal = Double(nominalRate)
        guard hasCursors, let cursor = track.makeSampleCursorAtFirstSampleInDecodeOrder() else { return nominal }
        let run = 9
        var recent: [Double] = []
        var shortest = Double.infinity
        var scanned = 0
        repeat {
            let duration = cursor.currentSampleDuration.seconds
            if duration.isFinite, duration > 0 {
                recent.append(duration)
                if recent.count > run { recent.removeFirst() }
                if recent.count == run { shortest = min(shortest, recent.sorted()[run / 2]) }
            }
            scanned += 1
        } while scanned < 500_000 && cursor.stepInDecodeOrder(byCount: 1) == 1
        guard shortest.isFinite else { return nominal }
        return max(nominal, snapped(1 / shortest))
    }

    /// Capture timestamps jitter, and taking the fastest run reads slightly high (61 for 60).
    /// A rate within 10% of a common one is that rate.
    private static func snapped(_ rate: Double) -> Double {
        let common: [Double] = [24, 25, 30, 48, 50, 60, 75, 90, 100, 120, 144, 165, 240]
        guard let nearest = common.min(by: { abs($0 - rate) < abs($1 - rate) }),
            abs(nearest - rate) / nearest <= 0.1
        else { return (rate * 1000).rounded() / 1000 }
        return nearest
    }
}

enum Thumbnail {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        let url = try existingFileURL(try args.positional(0, "file"))
        guard let outPath = args.string("out") else { throw HelperError("thumbnail needs --out", code: "usage") }
        let outURL = fileURL(outPath)
        let time = try args.double("time") ?? 0

        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        // Exactly the frame shown at `time`: a snapshot must match what the editor displays.
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        if let maxSize = try args.int("max-size"), maxSize > 0 {
            generator.maximumSize = CGSize(width: maxSize, height: maxSize)
        }
        let requested = CMTime(
            seconds: max(0, duration.isFinite ? min(time, duration) : time), preferredTimescale: 600)
        let image: CGImage
        let actual: CMTime
        do {
            (image, actual) = try await generator.image(at: requested)
        } catch {
            // No frame exactly there (for example at the very end): take the nearest earlier one.
            generator.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 1)
            (image, actual) = try await generator.image(at: requested)
        }

        let type = outURL.pathExtension.lowercased() == "png" ? UTType.png : UTType.jpeg
        guard let destination = CGImageDestinationCreateWithURL(outURL as CFURL, type.identifier as CFString, 1, nil)
        else { throw HelperError("Cannot create \(outURL.path)", code: "io") }
        CGImageDestinationAddImage(
            destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw HelperError("Cannot write \(outURL.path)", code: "io")
        }
        Output.emit([
            "path": outURL.path, "width": image.width, "height": image.height, "time": json(actual.seconds),
        ])
    }
}
