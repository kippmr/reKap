import AppKit
import ApplicationServices
import CoreGraphics

/// Window listing through CGWindowList: no ScreenCaptureKit round-trip and no permission needed
/// for anything except `title`, which the window server blanks without Screen Recording access.
@MainActor
enum Windows {
    struct Info {
        var id: CGWindowID
        var pid: pid_t
        var ownerName: String
        var title: String
        var bounds: CGRect
    }

    static func list(option: CGWindowListOption, relativeTo window: CGWindowID = kCGNullWindowID) -> [Info] {
        guard let raw = CGWindowListCopyWindowInfo(option, window) as? [[String: Any]] else { return [] }
        return raw.compactMap { entry in
            guard (entry[kCGWindowLayer as String] as? Int) == 0,
                let id = entry[kCGWindowNumber as String] as? Int,
                let pid = entry[kCGWindowOwnerPID as String] as? Int,
                let boundsDict = entry[kCGWindowBounds as String] as? NSDictionary,
                let bounds = CGRect(dictionaryRepresentation: boundsDict)
            else { return nil }
            if let alpha = entry[kCGWindowAlpha as String] as? Double, alpha <= 0 { return nil }
            return Info(
                id: CGWindowID(id), pid: pid_t(pid),
                ownerName: entry[kCGWindowOwnerName as String] as? String ?? "",
                title: entry[kCGWindowName as String] as? String ?? "",
                bounds: bounds)
        }
    }

    static func run(_ argv: [String]) throws {
        let args = try Arguments(argv)
        let iconSize = try args.int("icon-size")
        var apps: [pid_t: NSRunningApplication?] = [:]
        var icons: [pid_t: String] = [:]
        let windows: [[String: Any]] = list(option: [.optionOnScreenOnly, .excludeDesktopElements])
            .filter { $0.bounds.width >= 40 && $0.bounds.height >= 40 }
            .map { window in
                if apps[window.pid] == nil {
                    let app = NSRunningApplication(processIdentifier: window.pid)
                    apps[window.pid] = .some(app)
                    if let iconSize, let image = app?.icon {
                        icons[window.pid] = Icons.pngBase64(image, pixels: iconSize)
                    }
                }
                let app = apps[window.pid] ?? nil
                var entry: [String: Any] = [
                    "windowId": Int(window.id),
                    "pid": Int(window.pid),
                    "ownerName": window.ownerName,
                    "bundleId": app?.bundleIdentifier ?? "",
                    "appPath": app?.bundleURL?.path ?? "",
                    "title": window.title,
                    "bounds": json(window.bounds),
                ]
                if let icon = icons[window.pid] { entry["icon"] = icon }
                return entry
            }
        Output.emit(["windows": windows])
    }

    static func activate(_ argv: [String]) throws {
        let args = try Arguments(argv)
        var pid = try args.int("pid").map { pid_t($0) }
        var target: Info?
        if let windowId = try args.int("window") {
            target = list(option: [.optionIncludingWindow], relativeTo: CGWindowID(windowId))
                .first { $0.id == CGWindowID(windowId) }
            guard let target else { throw HelperError("No window with id \(windowId)", code: "not-found") }
            pid = target.pid
        }
        guard let pid else { throw HelperError("activate needs --pid or --window", code: "usage") }
        guard let app = NSRunningApplication(processIdentifier: pid) else {
            throw HelperError("No running application with pid \(pid)", code: "not-found")
        }
        // Raise the specific window first (needs Accessibility), then bring the app forward.
        let raised = target.map { raise(window: $0) } ?? false
        let activated = app.activate(options: raised ? [] : [.activateAllWindows])
        Output.emit(["activated": activated, "raised": raised, "pid": Int(pid)])
    }

    /// Best effort: matches the CG window to an AX window by frame. Returns false without Accessibility access.
    private static func raise(window: Info) -> Bool {
        guard AXIsProcessTrusted() else { return false }
        let app = AXUIElementCreateApplication(window.pid)
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &value) == .success,
            let axWindows = value as? [AXUIElement]
        else { return false }
        for axWindow in axWindows {
            var position = CGPoint.zero
            var size = CGSize.zero
            var positionValue: CFTypeRef?
            var sizeValue: CFTypeRef?
            guard
                AXUIElementCopyAttributeValue(axWindow, kAXPositionAttribute as CFString, &positionValue) == .success,
                AXUIElementCopyAttributeValue(axWindow, kAXSizeAttribute as CFString, &sizeValue) == .success,
                let positionValue, let sizeValue,
                CFGetTypeID(positionValue) == AXValueGetTypeID(), CFGetTypeID(sizeValue) == AXValueGetTypeID()
            else { continue }
            AXValueGetValue(positionValue as! AXValue, .cgPoint, &position)
            AXValueGetValue(sizeValue as! AXValue, .cgSize, &size)
            let frame = CGRect(origin: position, size: size)
            if abs(frame.minX - window.bounds.minX) < 2, abs(frame.minY - window.bounds.minY) < 2,
                abs(frame.width - window.bounds.width) < 2, abs(frame.height - window.bounds.height) < 2
            {
                return AXUIElementPerformAction(axWindow, kAXRaiseAction as CFString) == .success
            }
        }
        return false
    }
}
