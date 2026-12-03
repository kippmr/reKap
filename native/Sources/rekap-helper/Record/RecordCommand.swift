import Foundation

enum RecordCommand {
    /// Never returns normally: the recorder exits the process once the file is finalized.
    static func run(_ argv: [String], launchUptime: TimeInterval) async throws {
        let args = try Arguments(argv)
        let optionsText: String
        if let inline = args.string("options") {
            optionsText = inline
        } else if let line = readLine(strippingNewline: true) {
            optionsText = line
        } else {
            throw HelperError("record expects a JSON options line on stdin or --options", code: "usage")
        }
        let options = try RecordOptions.parse(optionsText.isEmpty ? "{}" : optionsText)

        signal(SIGPIPE, SIG_IGN)
        let recorder = ScreenRecorder(launchUptime: launchUptime)
        recorder.installSignalHandlers()

        // stdin is the control channel; EOF means the parent went away, so finish the file.
        let reader = Thread {
            while let line = readLine(strippingNewline: true) {
                recorder.handle(command: line.trimmingCharacters(in: .whitespaces).lowercased())
            }
            recorder.requestStop(reason: "stdin-closed")
        }
        reader.name = "rekap-helper.stdin"
        reader.start()

        try await recorder.start(options: options)
    }
}
