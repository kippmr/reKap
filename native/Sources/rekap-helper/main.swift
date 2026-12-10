import Foundation

let launchUptime = ProcessInfo.processInfo.systemUptime

let usage = """
    usage: rekap-helper <command> [options]
      record [--options '<json>']            options JSON on stdin; then pause|resume|stop lines
      permissions [--request screen|microphone]
      displays
      windows [--icon-size px]
      activate --pid N | --window N
      audio-devices
      open-with <file> | --extension <ext> [--icon-size px]
      open-with <file> --app <app url|path|bundle id>
      probe <file>
      locate <device:inode>...
      thumbnail <file> --out <path.jpg> [--time <sec>] [--max-size N]
      export <in> <out> [--start s] [--end s] [--width W] [--height H] [--fps F]
                        [--codec h264|hevc] [--bitrate bps | --quality 0..1] [--mute]
    See native/README.md for the JSON contract.
    """

@MainActor
func dispatch(_ argv: [String]) async throws {
    guard let command = argv.first else {
        Output.log(usage)
        throw HelperError("Missing command", code: "usage")
    }
    let rest = Array(argv.dropFirst())
    switch command {
    case "record": try await RecordCommand.run(rest, launchUptime: launchUptime)
    case "permissions": try await Permissions.run(rest)
    case "displays": try Displays.run(rest)
    case "windows": try Windows.run(rest)
    case "activate": try Windows.activate(rest)
    case "audio-devices": try AudioDevices.run(rest)
    case "open-with": try await OpenWith.run(rest)
    case "probe": try await Probe.run(rest)
    case "locate": try Locate.run(rest)
    case "thumbnail": try await Thumbnail.run(rest)
    case "export": try await Export.run(rest)
    case "_synth": try await Synthetic.run(rest)
    case "_frames": try await Synthetic.frames(rest)
    case "help", "--help", "-h":
        Output.log(usage)
    default:
        throw HelperError("Unknown command \(command)", code: "usage")
    }
}

let arguments = Array(CommandLine.arguments.dropFirst())
Task { @MainActor in
    do {
        try await dispatch(arguments)
    } catch {
        Output.fail(error)
    }
    // `record` keeps running after dispatch returns and exits on its own once the file is finalized.
    if arguments.first != "record" { exit(0) }
}
dispatchMain()
