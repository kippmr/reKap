// Which ffmpeg and gifsicle commands turn a recording into the requested format, in which order,
// and what to fall back to: decided here without running anything. The app runs the plan (it owns
// the processes) and hands ffmpeg's output back in for the progress.
//
// The encoder arguments are measured choices: sizes and speeds were compared for each of them, and
// for WebM the file size wins over the encoding speed.
import Foundation

struct VideoInfo {
  var videoCodec: String?
  var audioCodec: String?
  var width: Double?
  var height: Double?
  /// Average frame rate
  var fps: Double?
  /// The highest frame rate of the stream (ffmpeg's `tbr`): above `fps` when the frame rate is variable
  var maxFps: Double?
  var audioChannels: Double?
  /// Seconds
  var duration: Double?

  init() {}

  init(_ json: JSON?) {
    videoCodec = json?["videoCodec"]?.string
    audioCodec = json?["audioCodec"]?.string
    width = json?["width"]?.number
    height = json?["height"]?.number
    fps = json?["fps"]?.number
    maxFps = json?["maxFps"]?.number
    audioChannels = json?["audioChannels"]?.number
    duration = json?["duration"]?.number
  }

  var json: JSON {
    [
      "videoCodec": videoCodec.map(JSON.string), "audioCodec": audioCodec.map(JSON.string), "width": width.map(JSON.number),
      "height": height.map(JSON.number), "fps": fps.map(JSON.number), "maxFps": maxFps.map(JSON.number),
      "audioChannels": audioChannels.map(JSON.number), "duration": duration.map(JSON.number),
    ]
  }
}

/// The number a text starts with, like `parseFloat`: `1.5x` is 1.5
func leadingNumber(_ text: String?) -> Double? {
  guard let text, let match = Conversion.numberPrefix.first(text)?[0] else { return nil }
  return Double(match.trimmingCharacters(in: .whitespaces))
}

enum Conversion {
  static let numberPrefix = Pattern(#"^\s*[+-]?(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)"#)

  // MARK: - `ffmpeg -i` output

  private static let videoStream = Pattern("Stream #.*: Video: .*")
  private static let audioStream = Pattern("Stream #.*: Audio: .*")
  private static let size = Pattern(#", (\d{2,})x(\d{2,})[\s,]"#)
  private static let duration = Pattern(#"Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)"#)
  private static let fps = Pattern(#"([\d.]+) fps"#)
  private static let tbr = Pattern(#"([\d.]+) tbr"#)
  private static let videoCodec = Pattern(#"Video: (\w+)"#)
  private static let audioCodec = Pattern(#"Audio: (\w+)"#)
  private static let audioLayout = Pattern(#"\d+ Hz, ([^,]+)"#)
  private static let channelCount = Pattern(#"^(\d+)(?:\.(\d))?"#)

  /// `Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 126 kb/s`
  private static func audioChannels(_ stream: String) -> Double? {
    guard let layout = audioLayout.first(stream)?[1]?.trimmingCharacters(in: .whitespacesAndNewlines), !layout.isEmpty else { return nil }
    if layout == "mono" { return 1 }
    if layout == "stereo" { return 2 }

    // `5.1(side)`, `7.1`, `6 channels`
    guard let match = channelCount.first(layout) else { return nil }
    return (Double(match[1] ?? "") ?? 0) + (Double(match[2] ?? "0") ?? 0)
  }

  static func parseVideoInfo(_ stderr: String) -> VideoInfo {
    let video = videoStream.first(stderr)?[0] ?? ""
    let audio = audioStream.first(stderr)?[0] ?? ""
    let size = size.first(video)
    let fps = leadingNumber(fps.first(video)?[1])
    let tbr = leadingNumber(tbr.first(video)?[1])

    var info = VideoInfo()
    info.videoCodec = videoCodec.first(video)?[1]
    info.audioCodec = audioCodec.first(audio)?[1]
    info.width = leadingNumber(size?[1])
    info.height = leadingNumber(size?[2])
    info.fps = fps ?? tbr
    info.maxFps = if let fps, let tbr { max(fps, tbr) } else { tbr ?? fps }
    info.audioChannels = audioChannels(audio)

    if let match = duration.first(stderr), let hours = Double(match[1] ?? ""), let minutes = Double(match[2] ?? ""), let seconds = Double(match[3] ?? "") {
      info.duration = hours * 60 * 60 + minutes * 60 + seconds
    }

    return info
  }

  // MARK: - Progress

  /// The first unit only: `3m`
  static func prettyMilliseconds(_ milliseconds: Double) -> String {
    let total = abs(milliseconds).rounded(.towardZero)
    let days = (total / 86_400_000).rounded(.towardZero)
    let units: [(Double, String)] = [
      ((days / 365).rounded(.towardZero), "y"),
      (days.truncatingRemainder(dividingBy: 365), "d"),
      ((total / 3_600_000).rounded(.towardZero).truncatingRemainder(dividingBy: 24), "h"),
      ((total / 60_000).rounded(.towardZero).truncatingRemainder(dividingBy: 60), "m"),
      ((total / 1000).rounded(.towardZero).truncatingRemainder(dividingBy: 60), "s"),
    ]

    for (value, unit) in units where value > 0 {
      return jsString(value) + unit
    }

    return jsString(total) + "ms"
  }

  private static let speed = Pattern(#"speed=\s*(-?\d+(?:,\d+)*(?:\.\d+)?(?:e[+-]?\d+)?)"#)
  private static let time = Pattern(#"time=\s*(\d+:\d\d:\d\d(?:\.\d+)?)"#)

  private static func timestampMs(_ timestamp: String) -> Double {
    let parts = timestamp.components(separatedBy: ":").map { leadingNumber($0) ?? .nan }
    let part = { (index: Int) in index < parts.count ? parts[index] : 0 }
    return (part(0) * 60 * 60 + part(1) * 60 + part(2)) * 1000
  }

  /// The progress in complete status lines of ffmpeg, or `nil` when they say nothing about it.
  /// `elapsed` is how long the process has been running, `durationMs` the length of its output.
  static func extractProgress(_ stderr: String, elapsed: Double, durationMs: Double) -> (progress: Double, estimate: String?)? {
    // A chunk can contain multiple status lines, the last one is the most recent
    let speed = leadingNumber(speed.all(stderr).last?[1] ?? "0") ?? .nan

    // Without a time (`time=N/A`, or not a status line) there is nothing to report: not 0%
    guard let time = time.all(stderr).last?[1], speed > 0, durationMs > 0 else { return nil }
    let processedMs = timestampMs(time)
    let progress = processedMs / durationMs

    // Wait 2 seconds in the conversion for speed to be stable
    // Either 2 seconds of the video or 15 seconds real time (for super slow conversion like AV1)
    if processedMs > 2 * 1000 || elapsed > 15 * 1000 {
      return (progress, prettyMilliseconds(max((durationMs - processedMs) / speed, 1000)))
    }

    return (progress, nil)
  }

  /// What the export shows for a chunk of a command's output: `{text, percentage}`, or `null`
  static func progress(_ args: JSON) -> JSON {
    guard let result = extractProgress(asString(args["output"]), elapsed: asNumber(args["elapsed"]), durationMs: asNumber(args["duration"]) * 1000)
    else { return .null }
    let label = asString(args["label"], "Converting")

    return [
      "text": .string(result.estimate.map { "\(label) — \($0) remaining" } ?? "\(label)…"),
      "percentage": .number(max(min(result.progress, 1), 0)),
    ]
  }

  // MARK: - The plan

  /// A GIF frame lasts a whole number of hundredths of a second. Above 50 FPS some frames get a delay
  /// of 0.01 s, which browsers play as 0.1 s: the GIF ends up slower, not smoother.
  static let maxGifFps = 50.0

  static func formatExtension(_ format: String) -> String { format == "av1" || format == "hevc" ? "mp4" : format }

  static func makeEven(_ number: Double) -> Double { 2 * jsRound(number / 2) }

  /// Formats a number of seconds for ffmpeg without floating point noise (`13.500000000000002`)
  static func formatSeconds(_ seconds: Double) -> String { jsString(jsRound(max(seconds, 0) * 1000) / 1000) }
}

private struct ConvertOptions {
  var inputPath: String
  var outputPath: String
  var shouldCrop: Bool
  var startTime: Double
  var endTime: Double
  var width: Double
  var height: Double
  var fps: Double
  var shouldMute: Bool
}

/// One process. `label` is what the export shows while it runs (`Converting…`); `duration` is the
/// length of its output in seconds, which the progress is relative to (0: nothing to report).
private struct Command {
  var program = "ffmpeg"
  var args: [String]
  var label = ""
  var duration = 0.0

  var json: JSON {
    ["program": .string(program), "args": .array(args.map { .string($0) }), "label": .string(label), "duration": .number(duration)]
  }
}

/// Commands that have to succeed one after the other. With `verify`, the result also has to be that
/// long (give or take `tolerance`), or the attempt counts as failed.
private struct Attempt {
  var commands: [Command]
  /// Intermediate files to delete afterwards, whatever the outcome
  var cleanup: [String] = []
  var verify: (path: String, duration: Double, tolerance: Double)?

  var json: JSON {
    [
      "commands": .array(commands.map(\.json)),
      "cleanup": .array(cleanup.map { .string($0) }),
      "verify": verify.map { ["path": .string($0.path), "duration": .number($0.duration), "tolerance": .number($0.tolerance)] },
    ]
  }
}

private struct TimingPlan {
  var shouldTransform: Bool
  var seekArgs: [String]
  var durationArgs: [String]
  var filters: String
  var needsScale: Bool
  var startTime: Double
  var duration: Double
  var trimsEnd: Bool
}

// `-stats_period`: more frequent progress updates, most conversions only take a few seconds
private let globalArguments = ["-hide_banner", "-y", "-stats_period", "0.25"]
private let mp4OutputArguments = ["-movflags", "+faststart"]

// For the conversion to RGB that ffmpeg inserts when the output is a GIF or an APNG and the size
// does not change: the default conversion rounds less accurately, and that noise makes the files bigger
private let rgbScalerFlags = "bicubic+accurate_rnd"
private let paletteGen = "palettegen=stats_mode=full"
private let paletteUse = "paletteuse=dither=sierra2_4a:diff_mode=rectangle"

extension Core {
  private enum Encoder {
    static let h264Hardware = ["-c:v", "h264_videotoolbox", "-q:v", "70", "-pix_fmt", "yuv420p"]
    static let h264Software = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"]
    static let hevcHardware = ["-c:v", "hevc_videotoolbox", "-q:v", "60", "-tag:v", "hvc1"]
    static let hevcSoftware = ["-c:v", "libx265", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-tag:v", "hvc1"]
    static let av1Svt = ["-c:v", "libsvtav1", "-preset", "6", "-crf", "38", "-pix_fmt", "yuv420p"]
    static let av1Aom = ["-c:v", "libaom-av1", "-crf", "34", "-b:v", "0", "-cpu-used", "8", "-row-mt", "1", "-pix_fmt", "yuv420p"]
  }

  private var vp9: [String] {
    [
      "-c:v", "libvpx-vp9", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-tile-columns", "0", "-threads",
      // libvpx warns above 16 threads, and does not use them (the output is identical)
      jsString(min(environment.cpuCount, 16)),
      "-crf", "32", "-b:v", "1M", "-pix_fmt", "yuv420p",
    ]
  }

  // With enough cores, libx264 `veryfast` beats the hardware encoder at the same file size. The
  // software encoder is always there as a fallback: the hardware one does not take every size.
  private var h264Encoders: [[String]] {
    environment.cpuCount >= 12 ? [Encoder.h264Software] : [Encoder.h264Hardware, Encoder.h264Software]
  }

  private func frameDuration(_ options: ConvertOptions, _ info: VideoInfo) -> Double { 1 / max(info.fps ?? options.fps, 1) }

  private func timing(_ options: ConvertOptions, _ info: VideoInfo, evenDimensions: Bool, scaleFlags: String) -> TimingPlan {
    let areDimensionsEven = options.width.truncatingRemainder(dividingBy: 2) == 0 && options.height.truncatingRemainder(dividingBy: 2) == 0
    // When this is false, the video is exported in its entirety at its original size
    let shouldTransform = options.shouldCrop || (evenDimensions && !areDimensionsEven)
    let requestedDuration = max(options.endTime - options.startTime, 0)

    var width = shouldTransform ? options.width : info.width
    var height = shouldTransform ? options.height : info.height

    if evenDimensions, let oddWidth = width, let oddHeight = height {
      width = Conversion.makeEven(oddWidth)
      height = Conversion.makeEven(oddHeight)
    }

    var scaleFilter: String?
    if let width, let height, !(info.width == width && info.height == height) {
      // `setsar`: the size is what was asked for, don't let players correct the aspect ratio by a fraction of a pixel
      scaleFilter = "scale=\(jsString(width)):\(jsString(height)):flags=\(scaleFlags),setsar=1"
    }

    let startTime = shouldTransform ? max(options.startTime, 0) : 0
    let duration = shouldTransform ? requestedDuration : (info.duration ?? requestedDuration)
    let reachesEnd = info.duration.map { options.endTime >= $0 - frameDuration(options, info) } ?? false
    let fpsFilter = "fps=\(jsString(options.fps))"

    return TimingPlan(
      shouldTransform: shouldTransform,
      // Input option: seeks to the closest keyframe and decodes from there up to the exact frame
      seekArgs: startTime > 0 ? ["-ss", Conversion.formatSeconds(startTime)] : [],
      // Output option: as an input option, the video can end up longer than the audio for some files
      durationArgs: shouldTransform ? ["-t", Conversion.formatSeconds(duration)] : [],
      // Drop the frames that are not needed before scaling them
      filters: scaleFilter.map { "\(fpsFilter),\($0)" } ?? fpsFilter,
      needsScale: scaleFilter != nil,
      startTime: startTime,
      duration: duration,
      trimsEnd: shouldTransform && !reachesEnd)
  }

  private func audioArguments(_ options: ConvertOptions, _ info: VideoInfo, _ plan: TimingPlan, codec: String) -> [String] {
    if options.shouldMute { return ["-an"] }

    // No need to lose quality (and time) re-encoding the audio when it already has the right codec.
    // What the user trimmed off must not be in the exported file, so only when the start is kept.
    if info.audioCodec == codec, plan.startTime < 0.001 { return ["-c:a", "copy"] }
    if codec == "aac" { return ["-c:a", "aac_at"] }

    let bitrate = info.audioChannels == 1 ? ["-b:a", "48k"] : info.audioChannels == 2 ? ["-b:a", "64k"] : []
    return ["-c:a", "libopus"] + bitrate
  }

  /// Copies the video stream into the output without re-encoding it: only possible when the output is
  /// the same codec, size and frame rate as the input and the start is not trimmed.
  private func streamCopyAttempt(
    _ options: ConvertOptions, _ info: VideoInfo, _ plan: TimingPlan, codec: String, videoArguments: [String], audioArguments: [String]
  ) -> [Attempt] {
    guard info.videoCodec == codec, let maxFps = info.maxFps, options.fps >= jsRound(maxFps), !plan.needsScale, plan.startTime < 0.001 else {
      return []
    }

    var copy = Attempt(commands: [
      Command(
        args: globalArguments + ["-i", options.inputPath] + (plan.trimsEnd ? plan.durationArgs : []) + ["-c:v", "copy"] + videoArguments
          + audioArguments + ["-movflags", "+faststart", options.outputPath])
    ])

    if plan.trimsEnd {
      // Packets are cut on their decoding timestamp, which can be off by a few frames (or by a lot
      // for unusual files). Make sure the result is what was asked for, or re-encode instead.
      copy.verify = (options.outputPath, plan.duration, max(0.1, 4 * frameDuration(options, info)))
    }

    return [copy]
  }

  private func encodeAttempts(
    _ options: ConvertOptions, _ plan: TimingPlan, _ encoders: [[String]], audioArguments: [String], outputArguments: [String]
  ) -> [Attempt] {
    encoders.map { encoder in
      Attempt(commands: [
        Command(
          args: globalArguments + plan.seekArgs + ["-i", options.inputPath] + plan.durationArgs + ["-vf", plan.filters] + encoder
            + audioArguments + outputArguments + [options.outputPath],
          label: "Converting", duration: plan.duration)
      ])
    }
  }

  private func planMp4(_ options: ConvertOptions, _ info: VideoInfo) -> [[Attempt]] {
    let plan = timing(options, info, evenDimensions: true, scaleFlags: "bicubic")
    let audio = audioArguments(options, info, plan, codec: "aac")

    return [
      streamCopyAttempt(options, info, plan, codec: "h264", videoArguments: [], audioArguments: audio)
        + encodeAttempts(options, plan, h264Encoders, audioArguments: audio, outputArguments: mp4OutputArguments)
    ]
  }

  private func planHevc(_ options: ConvertOptions, _ info: VideoInfo) -> [[Attempt]] {
    let plan = timing(options, info, evenDimensions: true, scaleFlags: "bicubic")
    let audio = audioArguments(options, info, plan, codec: "aac")

    return [
      streamCopyAttempt(options, info, plan, codec: "hevc", videoArguments: ["-tag:v", "hvc1"], audioArguments: audio)
        + encodeAttempts(options, plan, [Encoder.hevcHardware, Encoder.hevcSoftware], audioArguments: audio, outputArguments: mp4OutputArguments)
    ]
  }

  private func planAv1(_ options: ConvertOptions, _ info: VideoInfo) -> [[Attempt]] {
    let plan = timing(options, info, evenDimensions: true, scaleFlags: "bicubic")
    let audio = audioArguments(options, info, plan, codec: "opus")
    return [encodeAttempts(options, plan, [Encoder.av1Svt, Encoder.av1Aom], audioArguments: audio, outputArguments: mp4OutputArguments)]
  }

  private func planWebm(_ options: ConvertOptions, _ info: VideoInfo) -> [[Attempt]] {
    let plan = timing(options, info, evenDimensions: true, scaleFlags: "bicubic")
    return [encodeAttempts(options, plan, [vp9], audioArguments: audioArguments(options, info, plan, codec: "opus"), outputArguments: [])]
  }

  private func planApng(_ options: ConvertOptions, _ info: VideoInfo) -> [[Attempt]] {
    let plan = timing(options, info, evenDimensions: false, scaleFlags: "lanczos")

    return [
      [
        Attempt(commands: [
          Command(
            args: globalArguments + plan.seekArgs + ["-i", options.inputPath] + plan.durationArgs
              + [
                "-vf", plan.filters, "-sws_flags", rgbScalerFlags,
                // APNG uses `-plays` instead of `-loop`. 0 == forever; 1 == no loop
                "-plays", getBooleanSetting("loopExports") ? "0" : "1",
                "-an", options.outputPath,
              ],
            label: "Converting", duration: plan.duration)
        ])
      ]
    ]
  }

  private func planGif(_ requested: ConvertOptions, _ info: VideoInfo, palettePath: String) -> [[Attempt]] {
    var options = requested
    options.fps = min(requested.fps, Conversion.maxGifFps)
    let plan = timing(options, info, evenDimensions: false, scaleFlags: "lanczos")
    let inputArguments = globalArguments + plan.seekArgs + ["-i", options.inputPath]
    // The palette is only generated once its input ends. `-t` is an output option, so the end has to be
    // trimmed in the filter graph as well, or ffmpeg would read (and buffer) the rest of the recording.
    let filters = plan.shouldTransform ? "trim=duration=\(Conversion.formatSeconds(plan.duration)),\(plan.filters)" : plan.filters
    // 0 == forever; -1 == no loop
    let outputArguments = plan.durationArgs + ["-loop", getBooleanSetting("loopExports") ? "0" : "-1", options.outputPath]

    let width = options.shouldCrop ? options.width : (info.width ?? options.width)
    let height = options.shouldCrop ? options.height : (info.height ?? options.height)
    let bufferSize = (plan.duration * options.fps).rounded(.up) * width * height * 4
    // In the single pass, ffmpeg has to hold on to all the (scaled, 32-bit) frames until the palette
    // is ready. Above this, the palette is generated in a separate pass instead.
    let maxGifBufferSize = min(environment.totalMemory / 8, 2 * 1024 * 1024 * 1024)

    // The video is decoded only once: the frames are split between the palette generation and the encoding
    let singlePass = Attempt(commands: [
      Command(
        args: inputArguments
          + [
            "-filter_complex",
            "sws_flags=\(rgbScalerFlags);[0:v]\(filters),split[frames][stats];[stats]\(paletteGen)[palette];[frames][palette]\(paletteUse)",
          ] + outputArguments,
        label: "Converting", duration: plan.duration)
    ])

    let twoPasses = Attempt(
      commands: [
        Command(args: inputArguments + plan.durationArgs + ["-vf", "\(filters),\(paletteGen)", "-sws_flags", rgbScalerFlags, palettePath]),
        Command(
          args: inputArguments
            + ["-i", palettePath, "-filter_complex", "sws_flags=\(rgbScalerFlags);[0:v]\(filters)[frames];[frames][1:v]\(paletteUse)"]
            + outputArguments,
          label: "Converting", duration: plan.duration),
      ], cleanup: [palettePath])

    // Last resort if the palette could not be generated, uses the default palette
    let withoutPalette = Attempt(commands: [
      Command(args: inputArguments + ["-vf", filters, "-sws_flags", rgbScalerFlags] + outputArguments, label: "Converting", duration: plan.duration)
    ])

    // `-O2` and `--lossy=80`: the best size for the time they take, of the levels that were measured
    let compress = Command(
      program: "gifsicle", args: ["-O2"] + (getBooleanSetting("lossyCompression") ? ["--lossy=80"] : []) + ["--batch", options.outputPath],
      label: "Compressing", duration: plan.duration)

    return [[bufferSize <= maxGifBufferSize ? singlePass : twoPasses, withoutPalette], [Attempt(commands: [compress])]]
  }

  /// The plan for one conversion: stages whose attempts are tried in order until one succeeds.
  /// `args`: `format`, `info` (a `VideoInfo`), `outputDirectory` (an empty directory of its own),
  /// `title`, `palettePath` (a path for a temporary PNG) and the conversion options of the editor.
  func planConversion(_ args: JSON) throws -> JSON {
    let format = asString(args["format"])
    let info = VideoInfo(args["info"])
    let options = ConvertOptions(
      inputPath: asString(args["inputPath"]),
      outputPath: Path.join(asString(args["outputDirectory"]), "\(asString(args["title"])).\(Conversion.formatExtension(format))"),
      shouldCrop: asBoolean(args["shouldCrop"]), startTime: asNumber(args["startTime"]), endTime: asNumber(args["endTime"]),
      width: asNumber(args["width"]), height: asNumber(args["height"]), fps: asNumber(args["fps"]), shouldMute: asBoolean(args["shouldMute"]))

    let stages: [[Attempt]]

    switch format {
    case "gif": stages = planGif(options, info, palettePath: asString(args["palettePath"]))
    case "mp4": stages = planMp4(options, info)
    case "hevc": stages = planHevc(options, info)
    case "webm": stages = planWebm(options, info)
    case "apng": stages = planApng(options, info)
    case "av1": stages = planAv1(options, info)
    default: throw CoreError("Unsupported file format: \(format)")
    }

    return [
      "outputPath": .string(options.outputPath),
      "stages": .array(stages.map { ["attempts": .array($0.map(\.json))] }),
    ]
  }

  /// Identifies a conversion while the app is running: two exports only share a conversion when
  /// they would get the exact same file.
  func conversionKey(_ args: JSON) -> String {
    let format = asString(args["format"])
    let key: JSON = [
      "filePath": args["filePath"],
      "format": .string(format),
      "options": args["options"],
      // The settings that change the converted file, on top of the conversion options
      "loop": format == "gif" || format == "apng" ? .bool(getBooleanSetting("loopExports")) : .null,
      "lossy": format == "gif" ? .bool(getBooleanSetting("lossyCompression")) : .null,
    ]

    return key.stringified(sortKeys: true)
  }
}
