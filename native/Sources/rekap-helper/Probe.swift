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
            let (size, transform, fps, formats, bitrate) = try await video.load(
                .naturalSize, .preferredTransform, .nominalFrameRate, .formatDescriptions, .estimatedDataRate)
            let displayed = size.applying(transform)
            result["width"] = Int(abs(displayed.width).rounded())
            result["height"] = Int(abs(displayed.height).rounded())
            result["fps"] = json(Double(fps))
            result["bitrate"] = json(Double(bitrate))
            result["codec"] = formats.first.map { fourCharCode($0.mediaSubType.rawValue) } ?? ""
        }
        Output.emit(result)
    }
}

enum Thumbnail {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        let url = try existingFileURL(try args.positional(0, "file"))
        guard let outPath = args.string("out") else { throw HelperError("thumbnail needs --out", code: "usage") }
        let outURL = fileURL(outPath)
        let time = try args.double("time") ?? 0

        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 10)
        if let maxSize = try args.int("max-size"), maxSize > 0 {
            generator.maximumSize = CGSize(width: maxSize, height: maxSize)
        }
        let (image, actual) = try await generator.image(at: CMTime(seconds: max(0, time), preferredTimescale: 600))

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
