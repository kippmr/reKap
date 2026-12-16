// The decisions about the file a recording becomes for an agent: its format, size, frame rate and
// place. The app does the work (it runs the same conversions as the editor, without its windows).
import Foundation

public struct VideoSize: Equatable, Sendable {
  public var width: Double
  public var height: Double

  public init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }

  func scaled(toWidth newWidth: Double) -> VideoSize {
    VideoSize(width: Conversion.makeEven(newWidth), height: max(2, Conversion.makeEven(newWidth * height / width)))
  }
}

public enum AgentOutput {
  public static let defaultPreviewFrames = 3.0
  /// Unless asked otherwise: a GIF at the frame rate of a recording is several times the size of the video
  static let defaultAnimationFps = 15.0
  /// Longer side of a preview frame, in pixels: text on a screen stays readable
  public static let previewFrameSize = 1024
  /// How often a video is converted again to get under `maxBytes`
  public static let maxConversions = 4
  /// Below this a recording of a screen is no longer legible
  static let narrowestWidth = 320.0
  /// In seconds
  static let shortestPart = 0.05

  private static let formatsByExtension = [".mp4": "mp4", ".webm": "webm", ".gif": "gif", ".apng": "apng"]

  /// The format that was asked for or, without one, the format the name of the output file stands for
  public static func format(_ format: String?, output: String?) -> String {
    format ?? formatsByExtension[Path.extname(output ?? "").lowercased()] ?? AgentMethod.defaultFormat
  }

  public static func isAnimation(_ format: String) -> Bool { format == "gif" || format == "apng" }

  static func hasExtension(_ filePath: String, of format: String) -> Bool {
    Path.extname(filePath).lowercased() == ".\(Conversion.formatExtension(format))"
  }

  public static func expandHome(_ filePath: String, home: String) -> String {
    filePath == "~" ? home : filePath.hasPrefix("~/") ? Path.join(home, String(filePath.dropFirst(2))) : filePath
  }

  /// `filePath` itself when `isTaken` says it is free, and otherwise the first of `name 2.ext`, `name 3.ext`... that is
  public static func firstFreePath(_ filePath: String, isTaken: (String) -> Bool) -> String {
    let fileExtension = Path.extname(filePath)
    let stem = String(filePath.dropLast(fileExtension.count))
    return sequence(first: 1) { $0 + 1 }.lazy.map { $0 == 1 ? filePath : "\(stem) \($0)\(fileExtension)" }.first { !isTaken($0) } ?? filePath
  }

  /// The size of the video: the size of its source, scaled down when that is wider than `maxWidth`
  public static func fit(_ source: VideoSize, maxWidth: Double?) -> VideoSize {
    guard let maxWidth, maxWidth < source.width else { return source }
    // A video has an even number of pixels each way: the even width below the limit, never above it
    return source.scaled(toWidth: max((maxWidth / 2).rounded(.down) * 2, 2))
  }

  /// A smaller size for a video that came out `excess` times the size it may be, or `nil` when it
  /// cannot usefully get any smaller.
  ///
  /// The size of a file follows the number of pixels only roughly, so this aims a little below the target.
  public static func shrink(_ size: VideoSize, excess: Double) -> VideoSize? {
    let factor = min(max((1 / excess).squareRoot() * 0.9, 0.4), 0.9)
    let smaller = size.scaled(toWidth: max(size.width * factor, narrowestWidth))
    return smaller.width < size.width ? smaller : nil
  }

  /// `count` moments spread evenly between `start` and `end`, none of them at the very edge
  public static func frameTimes(start: Double, end: Double, count: Int) -> [Double] {
    (0..<max(count, 0)).map { start + (Double($0) + 0.5) / Double(count) * (end - start) }
  }

  /// The part of a video of `duration` seconds to keep
  public static func part(start: Double?, end: Double?, duration: Double) throws -> (start: Double, end: Double) {
    let part = (start: min(start ?? 0, duration), end: min(end ?? duration, duration))

    guard part.end > part.start else {
      throw AgentError(
        .invalidParams,
        "Nothing is left of the video between \(jsString(start ?? 0)) s and \(jsString(end ?? duration)) s: it lasts \(jsString(duration)) s")
    }

    // Less than a frame of the slowest video there is to make: no converter makes a file of it
    guard part.end - part.start >= shortestPart - 0.000_001 else {
      throw AgentError(
        .invalidParams,
        "The part between \(jsString(part.start)) s and \(jsString(part.end)) s is too short to be a video: keep at least \(jsString(shortestPart)) s")
    }

    return part
  }

  /// A recording only has frames where the picture changed, so what its file says about its frame
  /// rate depends on what was on screen: the rate it was captured at wins when that is known.
  /// When it is not, a file that says it is slower than an animation is taken to be a recording of
  /// a screen that hardly changed, not a video that cannot be played any faster.
  public static func fps(requested: Double?, captured: Double?, probed: Double, format: String) -> Double {
    let source = max(1, (captured ?? max(probed, defaultAnimationFps)).rounded())
    return isAnimation(format) ? min(requested ?? defaultAnimationFps, source, Conversion.maxGifFps) : min(requested ?? source, source)
  }

  private static func file(in directory: String, named fileName: String) throws -> String {
    try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
    return firstFreePath(Path.join(directory, fileName), isTaken: Files.exists)
  }

  /// Where the file goes. A file that was asked for by name is written there, replacing what was
  /// there; in a directory nothing is ever replaced.
  public static func destination(output: String?, title: String, format: String, defaultDirectory: String, home: String) throws -> String {
    let fileExtension = Conversion.formatExtension(format)
    let fileName = "\(title).\(fileExtension)"

    do {
      guard let output else { return try file(in: defaultDirectory, named: fileName) }
      let destination = expandHome(output, home: home)

      guard destination.hasPrefix("/") else {
        throw AgentError(.invalidParams, "`output` has to be an absolute path, “\(output)” is not")
      }

      if output.hasSuffix("/") || Files.status(destination)?.isDirectory == true {
        return try file(in: destination, named: fileName)
      }

      guard hasExtension(destination, of: format) else {
        throw AgentError(
          .invalidParams,
          "“\(Path.basename(destination))” does not end in .\(fileExtension), the extension of the \(format) format",
          hint: "A \(format) file is named .\(fileExtension). Name the file after its format, or give a directory and let reKap name it.")
      }

      try FileManager.default.createDirectory(atPath: Path.dirname(destination), withIntermediateDirectories: true)
      return destination
    } catch let error as AgentError {
      throw error
    } catch {
      throw AgentError(.exportFailed, "Could not create the folder to save in: \(error.localizedDescription)")
    }
  }

  public static func tooBigWarning(fileSize: Double, maxBytes: Double, width: Double) -> String {
    "The file is \(jsString(fileSize)) bytes, over the \(jsString(maxBytes)) asked for, even at \(jsString(width)) pixels wide. A shorter recording, a lower frame rate or the webm format make it smaller."
  }
}
