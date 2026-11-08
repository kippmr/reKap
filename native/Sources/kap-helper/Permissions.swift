import AVFoundation
import CoreGraphics

enum Permissions {
    static func microphoneStatus() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: "granted"
        case .notDetermined: "undetermined"
        default: "denied"
        }
    }

    static func run(_ argv: [String]) async throws {
        let args = try Arguments(argv)
        if let request = args.string("request") {
            switch request {
            case "screen":
                // Shows the system prompt the first time; afterwards it only reports the stored answer.
                _ = CGRequestScreenCaptureAccess()
            case "microphone":
                _ = await AVCaptureDevice.requestAccess(for: .audio)
            default:
                throw HelperError("--request expects screen or microphone", code: "usage")
            }
        }
        Output.emit(["screen": CGPreflightScreenCaptureAccess(), "microphone": microphoneStatus()])
    }
}
