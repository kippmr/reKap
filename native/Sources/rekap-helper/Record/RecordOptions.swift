import Foundation

/// The JSON options line for `record`. Every field is optional.
struct RecordOptions: Decodable, Sendable {
    struct Rect: Decodable, Sendable {
        var x: Double
        var y: Double
        var width: Double
        var height: Double
    }

    var outputPath: String?
    var displayId: UInt32?
    var cropRect: Rect?
    var windowId: UInt32?
    var fps: Int?
    var showCursor: Bool?
    var highlightClicks: Bool?
    var microphoneDeviceId: String?
    var systemAudio: Bool?
    var codec: String?
    var excludeBundleIds: [String]?
    var excludePids: [Int32]?
    var hdr: Bool?
    var bitrate: Int?
    var quality: Double?

    static func parse(_ text: String) throws -> RecordOptions {
        do {
            return try JSONDecoder().decode(RecordOptions.self, from: Data(text.utf8))
        } catch {
            throw HelperError("Invalid record options: \(error)", code: "usage")
        }
    }

    var outputURL: URL {
        if let outputPath, !outputPath.isEmpty { return fileURL(outputPath) }
        return FileManager.default.temporaryDirectory
            .appendingPathComponent("rekap-\(UUID().uuidString.lowercased()).mp4")
    }
}
