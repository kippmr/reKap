import AVFoundation
import VideoToolbox

enum VideoCodec: String, Sendable {
    case h264, hevc

    init(option: String?) throws {
        switch option?.lowercased() {
        case nil, "h264", "avc", "avc1": self = .h264
        case "hevc", "h265", "hvc1": self = .hevc
        default: throw HelperError("Unsupported codec \(option!) (use h264 or hevc)", code: "usage")
        }
    }

    /// Matches a sample-description fourcc from an existing file.
    init?(fourcc: String) {
        switch fourcc {
        case "avc1", "avc3": self = .h264
        case "hvc1", "hev1": self = .hevc
        default: return nil
        }
    }

    var avType: AVVideoCodecType { self == .h264 ? .h264 : .hevc }
}

enum VideoSettings {
    static func even(_ value: Double) -> Int { max(2, Int(value.rounded()) & ~1) }

    /// Screen content is mostly flat, so these are well below camera-footage rates.
    static func defaultBitrate(width: Int, height: Int, fps: Int, codec: VideoCodec) -> Int {
        let bitsPerPixel = codec == .hevc ? 0.045 : 0.07
        let rate = Double(width * height) * Double(min(fps, 60)) * bitsPerPixel
        return Int(min(max(rate, 1_500_000), 80_000_000))
    }

    /// Output settings for the VideoToolbox hardware encoders behind AVAssetWriter.
    static func output(
        codec: VideoCodec, width: Int, height: Int, fps: Int, bitrate: Int?, quality: Double?,
        hdr: Bool, realTime: Bool, scalingMode: String? = nil
    ) -> [String: Any] {
        var compression: [String: Any] = [
            AVVideoExpectedSourceFrameRateKey: fps,
            AVVideoMaxKeyFrameIntervalDurationKey: 2.0,
            AVVideoAllowFrameReorderingKey: !realTime,
            kVTCompressionPropertyKey_RealTime as String: realTime,
        ]
        if realTime {
            compression[kVTCompressionPropertyKey_MaximumRealTimeFrameRate as String] = fps
        }
        if let quality {
            // macOS 27: consistent visual quality, bitrate follows content complexity.
            compression[kVTCompressionPropertyKey_ConstantQualityFactor as String] = min(max(quality, 0), 1)
        } else {
            compression[AVVideoAverageBitRateKey] =
                bitrate ?? defaultBitrate(width: width, height: height, fps: fps, codec: codec)
        }
        switch (codec, hdr) {
        case (.h264, _):
            compression[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel
            compression[AVVideoH264EntropyModeKey] = AVVideoH264EntropyModeCABAC
        case (.hevc, false):
            compression[AVVideoProfileLevelKey] = kVTProfileLevel_HEVC_Main_AutoLevel as String
        case (.hevc, true):
            compression[AVVideoProfileLevelKey] = kVTProfileLevel_HEVC_Main10_AutoLevel as String
        }

        let color: [String: Any] =
            hdr
            ? [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_SMPTE_ST_2084_PQ,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
            ]
            : [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ]

        var settings: [String: Any] = [
            AVVideoCodecKey: codec.avType,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            AVVideoColorPropertiesKey: color,
            AVVideoCompressionPropertiesKey: compression,
        ]
        if let scalingMode { settings[AVVideoScalingModeKey] = scalingMode }
        return settings
    }

    static func aacOutput() -> [String: Any] {
        [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: 48_000,
            AVNumberOfChannelsKey: 2,
            AVEncoderBitRateKey: 160_000,
        ]
    }
}

func hostTimeNow() -> CMTime { CMClockGetTime(CMClockGetHostTimeClock()) }
