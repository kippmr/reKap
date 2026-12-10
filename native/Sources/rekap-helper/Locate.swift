import Foundation

/// Finds where files are now from their file system identity, which survives a move or rename
/// within a volume (dragging a file to another folder in Finder, or to the Trash).
enum Locate {
    static func run(_ argv: [String]) throws {
        let args = try Arguments(argv)
        guard !args.positionals.isEmpty else { throw HelperError("Missing <device:inode>", code: "usage") }
        let paths: [Any] = try args.positionals.map { identity in
            let parts = identity.split(separator: ":")
            guard parts.count == 2, let device = UInt64(parts[0]), let inode = UInt64(parts[1]) else {
                throw HelperError("Expected <device:inode>, got \(identity)", code: "usage")
            }
            return path(device: device, inode: inode) ?? NSNull()
        }
        Output.emit(["paths": paths])
    }

    /// `/.vol/<device>/<inode>` opens a file by identity; the kernel then reports its current path.
    private static func path(device: UInt64, inode: UInt64) -> String? {
        let descriptor = open("/.vol/\(device)/\(inode)", O_RDONLY | O_EVTONLY)
        guard descriptor >= 0 else { return nil }
        defer { close(descriptor) }
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(descriptor, F_GETPATH, &buffer) == 0 else { return nil }
        let length = buffer.firstIndex(of: 0) ?? buffer.count
        return String(decoding: buffer[..<length].map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }
}
