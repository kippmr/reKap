# Recording for agents

Coding agents can record the screen with reKap: a whole display, a region of one or a single window. They get back a video file, ready to attach to a pull request, upload or hand to another tool.

There are two ways in, with the same ten operations:

- the **`rekap` command**, for agents that have a shell,
- an **MCP server** (`rekap mcp`), for agents that take tools.

Both are on by default. To turn them off: Preferences > General > Let agents record.

## Setting it up

The command ships inside the application:

```sh
/Applications/reKap.app/Contents/Resources/bin/rekap
```

Link it into a directory on your `PATH` to call it `rekap`:

```sh
ln -s /Applications/reKap.app/Contents/Resources/bin/rekap /usr/local/bin/rekap
```

For an MCP client, register the same executable with the argument `mcp`. In Claude Code:

```sh
claude mcp add rekap -- /Applications/reKap.app/Contents/Resources/bin/rekap mcp
```

or in a JSON configuration:

```json
{
  "mcpServers": {
    "rekap": {
      "command": "/Applications/reKap.app/Contents/Resources/bin/rekap",
      "args": ["mcp"]
    }
  }
}
```

Nothing else has to be installed: the command is a small program of its own inside the application. reKap is started in the background when it is not running.

reKap needs the Screen Recording permission, like it does when you record by hand. An agent cannot grant it: it is told to ask you.

## Using it

```sh
# Ten seconds of the frontmost Safari window, as a WebM in ~/Movies/reKaptures
rekap record --window Safari --duration 10

# Record while doing something else
rekap start --window Safari --title Checkout
#   ... drive the browser, run the tests ...
rekap stop --format mp4 --output ./checkout.mp4

# A region of the main display, small enough for a 10 MB upload limit
rekap record --region 0,0,1280,720 --duration 5 --max-bytes 10000000

# The same recording again as a GIF, 480 pixels wide
rekap export "<sourcePath from the result>" --format gif --max-width 480
```

`rekap help` lists the commands and `rekap help <command>` their options.

A result is one JSON object on stdout:

```json
{
  "id": "a82c3505",
  "target": {
    "type": "window",
    "windowId": 26065,
    "app": "Safari",
    "title": "Checkout",
    "displayId": 3,
    "bounds": {"x": 200, "y": 120, "width": 1280, "height": 800}
  },
  "stoppedBy": "request",
  "path": "/Users/me/Movies/reKaptures/reKapture 2026-12-11 at 13.06.33.webm",
  "format": "webm",
  "fileSize": 23693,
  "duration": 2.652,
  "width": 1280,
  "height": 800,
  "fps": 30,
  "hasAudio": false,
  "sourcePath": "/private/var/folders/…/822c1c3e.mp4",
  "previewFrames": [{"path": "/private/var/folders/…/frame-1.jpg", "time": 0.44}],
  "warnings": []
}
```

- `path` is the file to upload. reKap does not upload anything itself: the agent uses whatever it has for that (`gh`, `curl`, a cloud CLI).
- `previewFrames` are still pictures spread over the recording. An agent cannot watch a video, but it can look at these to check that it recorded the right thing. Over MCP they are returned as images as well.
- `sourcePath` is the recording as it was captured, for `export`. It is deleted when reKap quits; the file at `path` is yours.
- `export` reads mp4 and mov files. A webm, gif or apng cannot be converted again: export from the `sourcePath` it was made from.
- The file is also listed in reKap's Video History.

A failure is JSON on stderr with the exit code 1. A command line that could not be understood is said in plain text with the usage of the command, with the exit code 2. On the command line, messages and hints name the commands (`rekap stop`); over MCP and the socket they name the methods (`stop_recording`):

```json
{
  "error": {
    "code": "not-found",
    "message": "No open window has the application “Figma”",
    "hint": "These applications have a window on screen: Safari, Xcode. …"
  }
}
```

The `code` is stable, the `hint` says what to do about it:

| code                                                  | meaning                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| `invalid-params`, `invalid-request`, `unknown-method` | The request is wrong. The message names the parameter.             |
| `not-found`                                           | No such display, window or file.                                   |
| `busy`                                                | A recording is already running: reKap records one thing at a time. |
| `not-recording`                                       | Nothing to stop, pause or resume.                                  |
| `screen-permission`, `microphone-permission`          | reKap is not allowed to. Only the user can change that.            |
| `agents-disabled`                                     | Turned off in the preferences.                                     |
| `not-running`                                         | reKap is not running and could not be started.                     |
| `recording-failed`, `export-failed`, `internal`       | Something went wrong: see the message.                             |

## The operations

| MCP tool            | command   |                                                                     |
| ------------------- | --------- | ------------------------------------------------------------------- |
| `list_targets`      | `targets` | The displays and the open windows, with their ids, sizes and titles |
| `start_recording`   | `start`   | Start recording and return at once                                  |
| `stop_recording`    | `stop`    | Stop, save the file and return it                                   |
| `record`            | `record`  | Record for a number of seconds: start, wait and stop in one call    |
| `recording_status`  | `status`  | What is being recorded, and whether reKap may record the screen     |
| `pause_recording`   | `pause`   | Pause: the time until `resume` is left out of the video             |
| `resume_recording`  | `resume`  |                                                                     |
| `export_recording`  | `export`  | Save an existing video in another format or size, or a part of it   |
| `list_recordings`   | `list`    | The videos reKap saved earlier                                      |
| `forget_recordings` | `forget`  | Take videos off that list, without deleting their files             |

What to record is a `target`:

|                  | request                                                                        | command                            |
| ---------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| A display        | `{"type": "display", "displayId": 5}`                                          | `--display 5`                      |
| The main display | `{"type": "display"}`                                                          | nothing                            |
| A region         | `{"type": "region", "region": {"x": 0, "y": 0, "width": 1280, "height": 720}}` | `--region 0,0,1280,720`            |
| A window         | `{"type": "window", "app": "Safari", "title": "Checkout"}`                     | `--window Safari --title Checkout` |
| A window, by id  | `{"type": "window", "windowId": 26065}`                                        | `--window-id 26065`                |

- Rectangles are in points, from the top-left corner of the display. The video is in pixels: twice as many on a Retina display.
- `app` is the name of an application or its bundle identifier, in any case. An application with exactly that name wins over one whose name contains it. Of several windows the frontmost one is recorded, and the result says which one that was.
- A window is recorded by itself: it is followed when it moves and stays whole when other windows cover it. It has to be on screen, not minimized or hidden.

The options that are left out follow your settings in reKap: frame rate, cursor, click highlighting, system audio and microphone. There is no time limit unless `maxDuration` sets one.

The output options (`stop`, `record` and `export`):

| option          |                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`        | `webm` (default, the smallest), `mp4` (ready at once: the recording is not re-encoded), `gif`, `apng`, `hevc`, `av1`. Taken from the extension of `output` when left out.         |
| `output`        | A file to write, or a directory to save into. Defaults to the folder under Preferences > Exports > Save to. A file given by name is replaced; in a directory a new name is found. |
| `maxWidth`      | Scale down to at most this many pixels wide.                                                                                                                                      |
| `maxBytes`      | Scale down until the file is at most this size. If it still is not at 320 pixels wide, the result has a warning.                                                                  |
| `mute`          | Leave the sound out.                                                                                                                                                              |
| `previewFrames` | How many pictures to return, 0 to 12. Default 3.                                                                                                                                  |

While an agent records, the menu bar icon shows it like any other recording, and clicking it stops the recording. The agent still gets the file when it asks for it (`stoppedBy` is then `user`).

Turning off "Let agents record" while an agent records stops that recording the same way. It is kept, and collected with `stop` once agents are let in again.

`stop` can be called again: without options, or with the same ones, it returns the file it saved. With another format, size or `output` it saves the same recording again that way, so one recording can become an mp4 and a gif without `export`. `stoppedBy` says who ended it: `request`, `max-duration` (`duration` for `record`) or `user`.

## How it works

```
 agent ── shell ──▶ rekap ─────────┐
                                   ├─▶ agent.sock ─▶ reKap ─▶ rekap-helper record
 agent ── MCP ────▶ rekap mcp ─────┘                    └────▶ ffmpeg
```

The command records nothing itself. macOS attributes the Screen Recording permission to the application that is responsible for a process, so a recorder started from a terminal would need _that terminal_ to be allowed. Everything is therefore asked of the running app, which has the permission and already knows how to record and convert.

- **The socket** is `~/Library/Application Support/reKap/agent.sock` (`reKap Dev` for a development build), a Unix socket that only your account can open. It is a socket and not a port so that no other account and no web page can reach it. `REKAP_AGENT_SOCKET` overrides the path on both sides.
- **The protocol** is one JSON object per line: `{"id": 1, "method": "record", "params": {…}}` is answered with `{"id": 1, "result": {…}}` or `{"id": 1, "error": {"code", "message", "hint"}}`.
- **The contract** is one table, `AgentMethod` in `native/Sources/ReKapCore/Agent.swift`: every method with its description and the schema of its parameters. The app validates requests against it, the MCP server serves it as its tools, and the command derives its options and its help from it. Adding a parameter there adds it everywhere.

| file (under `native/`)                  | purpose                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------- |
| `Sources/ReKapCore/Agent.swift`         | The schemas, the methods, the errors and the wire format                |
| `Sources/ReKapCore/AgentTargets.swift`  | From a target to a display or a window                                  |
| `Sources/ReKapCore/AgentOutput.swift`   | The format, size, frame rate and place of the file                      |
| `Sources/ReKapCore/AgentCommand.swift`  | The arguments and the help of the `rekap` command                       |
| `Sources/ReKapCore/AgentMCP.swift`      | The MCP server                                                          |
| `Sources/ReKapCore/AgentSocket.swift`   | Both ends of the socket                                                 |
| `Sources/ReKapApp/Agent.swift`          | In the app: the recordings agents make, and exports without the editor  |
| `Sources/rekap-cli/main.swift`          | The `rekap` command (`Contents/Resources/bin/rekap` in the application) |
| `Tests/ReKapCoreTests/AgentTests.swift` | Tests of the contract, the command, the MCP server and the socket       |
| `Tests/ReKapAppTests/AgentTests.swift`  | Tests of the requests the app answers, with real exports                |

In the repository, `pnpm start` builds `dist/reKap Dev.app`, with the command at `dist/reKap Dev.app/Contents/Resources/bin/rekap`. That command talks to the development build and starts it when it is not running. A development build has its own Screen Recording permission.
