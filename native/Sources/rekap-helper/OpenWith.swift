import AppKit
import UniformTypeIdentifiers

@MainActor
enum OpenWith {
    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        let workspace = NSWorkspace.shared
        let iconSize = try args.int("icon-size")

        // Listing by extension needs no file on disk (reKap builds its menus before any export exists).
        if let ext = args.string("extension") {
            guard let type = UTType(filenameExtension: ext) else {
                throw HelperError("Unknown file extension \(ext)", code: "usage")
            }
            let defaultURL = workspace.urlForApplication(toOpen: type)
            emit(workspace.urlsForApplications(toOpen: type), defaultURL: defaultURL, iconSize: iconSize)
            return
        }

        let file = try existingFileURL(try args.positional(0, "file"))
        if let app = args.string("app") {
            let appURL = try resolveApplication(app)
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            _ = try await workspace.open([file], withApplicationAt: appURL, configuration: configuration)
            Output.emit(["opened": true, "url": appURL.absoluteString])
            return
        }

        emit(
            workspace.urlsForApplications(toOpen: file), defaultURL: workspace.urlForApplication(toOpen: file),
            iconSize: iconSize)
    }

    private static func emit(_ urls: [URL], defaultURL: URL?, iconSize: Int?) {
        let defaultURL = defaultURL?.standardizedFileURL
        let apps: [[String: Any]] = urls.map { url in
            let bundle = Bundle(url: url)
            let name =
                bundle?.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
                ?? bundle?.object(forInfoDictionaryKey: "CFBundleName") as? String
                ?? url.deletingPathExtension().lastPathComponent
            var entry: [String: Any] = [
                "name": name,
                "bundleId": bundle?.bundleIdentifier ?? "",
                "url": url.absoluteString,
                "path": url.path,
                "isDefault": url.standardizedFileURL == defaultURL,
            ]
            if let iconSize, let icon = Icons.forApplication(at: url, pixels: iconSize) { entry["icon"] = icon }
            return entry
        }
        Output.emit(["apps": apps])
    }

    /// Accepts a file URL, a path to an .app, or a bundle identifier.
    private static func resolveApplication(_ value: String) throws -> URL {
        if value.hasPrefix("file://"), let url = URL(string: value) { return url }
        if value.hasPrefix("/") || value.hasPrefix("~") { return fileURL(value) }
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: value) else {
            throw HelperError("No application with bundle id \(value)", code: "not-found")
        }
        return url
    }
}
