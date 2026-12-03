import AppKit
import CoreGraphics

@MainActor
enum Displays {
    static func screen(for displayID: CGDirectDisplayID) -> NSScreen? {
        NSScreen.screens.first {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
        }
    }

    /// Highest refresh rate the display can show; capture fps is clamped to this.
    static func maximumFramesPerSecond(for displayID: CGDirectDisplayID) -> Int {
        if let fps = screen(for: displayID)?.maximumFramesPerSecond, fps > 0 { return fps }
        if let rate = CGDisplayCopyDisplayMode(displayID)?.refreshRate, rate >= 1 { return Int(rate.rounded()) }
        return 60
    }

    static func activeDisplayIDs() -> [CGDirectDisplayID] {
        var count: UInt32 = 0
        CGGetActiveDisplayList(0, nil, &count)
        var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
        CGGetActiveDisplayList(count, &ids, &count)
        return Array(ids.prefix(Int(count)))
    }

    static func run(_ argv: [String]) throws {
        let displays: [[String: Any]] = activeDisplayIDs().map { id in
            let bounds = CGDisplayBounds(id)  // global points, top-left origin
            let mode = CGDisplayCopyDisplayMode(id)
            let scale = mode.map { $0.width > 0 ? Double($0.pixelWidth) / Double($0.width) : 1 } ?? 1
            let nsScreen = screen(for: id)
            return [
                "id": Int(id),
                "name": nsScreen?.localizedName ?? "Display \(id)",
                "bounds": json(bounds),
                "scale": json(scale),
                "pixelWidth": mode?.pixelWidth ?? Int(bounds.width * scale),
                "pixelHeight": mode?.pixelHeight ?? Int(bounds.height * scale),
                "refreshRate": maximumFramesPerSecond(for: id),
                "isMain": CGDisplayIsMain(id) != 0,
                "isBuiltin": CGDisplayIsBuiltin(id) != 0,
            ]
        }
        Output.emit(["displays": displays])
    }
}
