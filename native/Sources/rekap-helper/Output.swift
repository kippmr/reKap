import Foundation

/// A failure that is reported to the parent process as `{"event":"error",...}`.
struct HelperError: Error {
    var message: String
    var code: String

    init(_ message: String, code: String = "failed") {
        self.message = message
        self.code = code
    }
}

/// Line-delimited JSON on stdout, diagnostics on stderr.
enum Output {
    private static let lock = NSLock()

    /// Writes one JSON object followed by a newline, atomically with respect to other emitters.
    static func emit(_ object: [String: Any]) {
        guard var data = try? JSONSerialization.data(
            withJSONObject: object, options: [.withoutEscapingSlashes, .sortedKeys])
        else { return }
        data.append(0x0A)
        lock.lock()
        defer { lock.unlock() }
        data.withUnsafeBytes { buffer in
            var offset = 0
            while offset < buffer.count {
                let written = write(STDOUT_FILENO, buffer.baseAddress! + offset, buffer.count - offset)
                if written < 0 && errno == EINTR { continue }
                if written <= 0 { break }
                offset += written
            }
        }
    }

    static func log(_ message: String) {
        FileHandle.standardError.write(Data(("rekap-helper: " + message + "\n").utf8))
    }

    static func errorObject(_ error: any Error) -> [String: Any] {
        var object: [String: Any] = ["event": "error"]
        if let helper = error as? HelperError {
            object["message"] = helper.message
            object["code"] = helper.code
        } else {
            let ns = error as NSError
            object["message"] = ns.localizedDescription
            object["code"] = "system"
            object["domain"] = ns.domain
            object["errorCode"] = ns.code
        }
        return object
    }

    static func fail(_ error: any Error) -> Never {
        emit(errorObject(error))
        exit(1)
    }
}

/// JSONSerialization throws an Objective-C exception for NaN/inf, so route doubles through this.
func json(_ value: Double) -> Any {
    value.isFinite ? value : NSNull()
}

func json(_ rect: CGRect) -> [String: Any] {
    ["x": json(rect.origin.x), "y": json(rect.origin.y), "width": json(rect.width), "height": json(rect.height)]
}

func fourCharCode(_ value: UInt32) -> String {
    let bytes = [24, 16, 8, 0].map { UInt8((value >> $0) & 0xFF) }
    return String(decoding: bytes, as: UTF8.self)
}
