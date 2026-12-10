# rekap-helper

One native arm64 executable that replaces `aperture`, `mac-windows`, `macos-audio-devices`,
`mac-open-with`, `node-mac-app-icon` and `mac-screen-capture-permissions`, plus the
post-recording `ffmpeg -i` probes. macOS 27 only, Swift 6, no dependencies.

## Build

```sh
swift build -c release --package-path native --arch arm64
swift build -c release --package-path native --arch arm64 --show-bin-path   # prints the output dir
```

The binary is `<bin-path>/rekap-helper` (with the Swift 6.4 toolchain: `native/.build/out/Products/Release/rekap-helper`;
use `--show-bin-path` rather than hard-coding it). The two `ld: warning: search path ... not found`
lines come from the Command Line Tools install and are harmless.

## Conventions

- stdout: one JSON object per line (keys sorted). Nothing else is ever written to stdout.
- stderr: human-readable diagnostics prefixed `rekap-helper:`. Do not parse.
- Failure: exit code 1 and a last line `{"event":"error","code":"...","message":"..."}`.
  `code` is one of `usage`, `not-found`, `screen-permission`, `microphone-permission`, `encoder`,
  `unsupported`, `io`, `system`. With `system`, `domain` and `errorCode` carry the NSError
  (for example `"domain":"com.apple.ScreenCaptureKit.SCStreamErrorDomain","errorCode":-3801`).
- Options are `--name value` or `--name=value`.
- All rectangles are in points with a top-left origin. Nothing needs a Y flip.
- TCC attributes permissions to the responsible process, so when reKap spawns the helper the
  prompts and grants belong to reKap.app (it needs `NSMicrophoneUsageDescription`, as before).

## record

```sh
rekap-helper record                      # options: first line of stdin
rekap-helper record --options '<json>'   # options inline; stdin is still the control channel
```

Options (all optional):

| key | type | default | notes |
| --- | --- | --- | --- |
| `outputPath` | string | temp `rekap-<uuid>.mp4` | parent directories are created, an existing file is replaced |
| `displayId` | number | main display | `CGDirectDisplayID`, as reported by `displays` |
| `cropRect` | `{x,y,width,height}` | whole display | points, top-left origin, relative to that display; clipped to it, and shrunk by a pixel where needed for an even pixel size |
| `windowId` | number | | record one window instead (`displayId`, `cropRect`, `exclude*` are ignored) |
| `fps` | number | 30 | clamped to the display's maximum refresh rate |
| `showCursor` | bool | true | |
| `highlightClicks` | bool | false | native `SCStreamConfiguration.showMouseClicks` |
| `microphoneDeviceId` | string | none | `id` from `audio-devices`, or `"default"` |
| `systemAudio` | bool | false | |
| `codec` | `"h264"` \| `"hevc"` | `"h264"` | falls back to hevc when h264 cannot encode the size (wider than about 4096 px) |
| `bitrate` | number (bit/s) | from size and fps | average bitrate |
| `quality` | number 0..1 | | constant-quality encoding instead of `bitrate` |
| `excludeBundleIds` | string[] | | applications hidden from the capture (pass reKap's own bundle id) |
| `excludePids` | number[] | | same, by pid |
| `hdr` | bool | false | HDR10, forces hevc (Main10). Not verified on an HDR display |

Control: write `pause\n`, `resume\n` or `stop\n` to stdin. `SIGINT`, `SIGTERM`, `SIGHUP` and stdin
EOF all stop gracefully, so **keep stdin open** for the whole recording (EOF means "parent died").
`pause` and `resume` are always answered with `paused` / `resumed`, also when the recording was
already in that state. A stop that arrives before the capture is running takes effect as soon as it
is, or after 3 s if it never gets there.

Events:

```json
{"codec":"h264","event":"started","fps":60,"height":300,"path":"/tmp/rec.mp4","timeToFirstFrameMs":335,"width":400}
{"event":"paused"}
{"event":"resumed"}
{"dropped":0,"duration":3.183752084,"event":"stopped","frames":187,"path":"/tmp/rec.mp4","reason":"command"}
```

- `started` is emitted when the first frame has been captured and handed to the encoder.
  `width`/`height` are output pixels (points x display scale, rounded to even numbers), `fps` and
  `codec` are the effective values, `timeToFirstFrameMs` counts from process launch.
- `stopped.reason`: `command`, `signal`, `stdin-closed`, `user-stopped` (the system "Stop Sharing"
  control), `system-stopped`, `insufficient-storage`, `stream-error` (for example the display was
  unplugged). The last four also carry an `error` string. The file is finalized in every case and
  the exit code is 0. `duration` is seconds of output, `frames` frames written, `dropped` frames the
  encoder could not take in time.
- If nothing was captured before the stop, `path` is `null` and no file is left behind.
- A writer failure (for example disk full) ends with an `error` event that still carries `path`.

Behaviour worth knowing:

- Pause removes the paused interval from the timeline: the first frame after `resume` sits
  exactly where the pause began, audio included. The picture at the moment of `resume` is written
  even if the screen is static afterwards.
- Crash safety: the file is written as fragmented MP4 with 1 s fragments. After `SIGKILL` it is
  playable up to the last completed fragment (at most about 1 s is lost). After a clean stop the
  writer leaves an ordinary, non-fragmented MP4.
- Frame rate is variable. ScreenCaptureKit only delivers frames when the screen changes; while it
  is static the helper repeats the current picture once per second.
- With both `systemAudio` and `microphoneDeviceId` the file has two AAC tracks (system first,
  microphone second); they are not mixed.
- Screen Recording permission is checked up front. Without it `record` fails immediately with
  `code: "screen-permission"` and never shows a prompt; use `permissions --request screen`.
  The same applies to the microphone (`microphone-permission`).

## permissions

```sh
rekap-helper permissions
rekap-helper permissions --request screen
rekap-helper permissions --request microphone
```

```json
{"microphone":"undetermined","screen":true}
```

`microphone` is `granted`, `denied` or `undetermined`. `--request` shows the system prompt if the
answer is still open (the microphone request waits for the answer) and then prints the same object.
A newly granted Screen Recording permission may only be visible after the requesting app restarts.

## displays

```json
{"displays":[{"bounds":{"height":1440,"width":3440,"x":0,"y":0},"id":5,"isBuiltin":false,"isMain":true,"name":"DELL U3415W","pixelHeight":1440,"pixelWidth":3440,"refreshRate":60,"scale":1}]}
```

`bounds` are global points (top-left origin, main display at 0,0). `refreshRate` is the maximum
the display supports, which is what `record` clamps `fps` to.

## windows / activate

```sh
rekap-helper windows [--icon-size 32]
```

```json
{"windows":[{"appPath":"/Applications/Firefox.app","bounds":{"height":1410,"width":1760,"x":1680,"y":30},"bundleId":"org.mozilla.firefox","ownerName":"Firefox","pid":36054,"title":"Example","windowId":3623}]}
```

`--icon-size N` adds `icon` to each window: the owning app's icon as a base64 PNG, N x N pixels
(`nativeImage.createFromBuffer(Buffer.from(icon, 'base64'))`; ask for 32 to get a 16 pt @2x icon).
This replaces `node-mac-app-icon`.

On-screen, layer-0 windows at least 40x40 points, front to back, from `CGWindowList` (about 50 ms,
no ScreenCaptureKit). `title` is empty without Screen Recording permission; everything else needs
no permission. `windowId` can be passed to `record` and `activate`.

```sh
rekap-helper activate --pid 36054
rekap-helper activate --window 3623
```

```json
{"activated":true,"pid":36054,"raised":false}
```

`--window` activates the owning application and, if the calling app has Accessibility access,
raises that specific window (`raised: true`). Without it the app comes forward with its windows
in their existing order.

## audio-devices

```json
{"devices":[{"id":"BuiltInMicrophoneDevice","isDefault":false,"manufacturer":"Apple Inc.","name":"MacBook Pro Microphone","transportType":"builtin"}]}
```

Input devices. `id` is the unique ID to pass as `microphoneDeviceId`. `transportType` is one of
`builtin`, `usb`, `bluetooth`, `virtual`, `aggregate`, `hdmi`, `displayport`, `airplay`,
`thunderbolt`, `firewire`, `pci`, `avb`, `continuity`, `unknown`. Does not prompt.

## open-with

```sh
rekap-helper open-with /path/file.mp4 [--icon-size 32]
rekap-helper open-with --extension mp4 [--icon-size 32]                   # no file needed
rekap-helper open-with /path/file.mp4 --app com.apple.QuickTimePlayerX   # bundle id, .app path or file URL
```

```json
{"apps":[{"bundleId":"com.apple.QuickTimePlayerX","isDefault":true,"name":"QuickTime Player","path":"/System/Applications/QuickTime Player.app","url":"file:///System/Applications/QuickTime%20Player.app/"}]}
{"opened":true,"url":"file:///System/Applications/QuickTime%20Player.app/"}
```

`--extension` lists the apps for a file type (what `getAppsThatOpenExtension` did); an extension
no app claims gives `{"apps":[]}`. `--icon-size N` adds a base64 PNG `icon` per app. `--app`
accepts the `url` from the listing.

## probe / thumbnail

```sh
rekap-helper probe /path/file.mp4
rekap-helper thumbnail /path/file.mp4 --out /path/thumb.jpg [--time 2.5] [--max-size 320]
```

```json
{"audioTracks":1,"averageFps":12.4,"bitrate":66670.21875,"codec":"avc1","duration":5.003125,"fileSize":72944,"fps":60,"hasAudio":true,"hasVideo":true,"height":720,"width":1280}
{"height":180,"path":"/path/thumb.jpg","time":2.4866,"width":320}
```

`codec` is the sample-description fourcc (`avc1`, `hvc1`, ...), `bitrate` the video track's bit/s.
`fps` is the rate frames come at while the picture is moving (from the fastest run of 9 frames),
which for a recording is the capture rate; `averageFps` is the nominal frame rate, frames divided
by duration, which is much lower for a recording of a mostly static screen. For constant frame
rate files they are the same. `thumbnail` writes JPEG, or PNG when `--out` ends in `.png`;
`--max-size` bounds the longer side; it returns exactly the frame shown at `--time` (clamped to
the duration), and `time` in the result is that frame's timestamp.

## locate

```sh
rekap-helper locate <device:inode>...
```

```json
{"paths":["/Users/me/Desktop/demo.mp4",null]}
```

Where files are now, from the `dev` and `ino` that `stat` reported for them earlier: a file keeps
its identity when it is moved or renamed within a volume, including into the Trash. `null` for a
file that no longer exists (or was copied to another volume, which makes a new file). Used by the
video history to tell a moved file from a deleted one.

## export

```sh
rekap-helper export <in> <out.mp4> [--start s] [--end s] [--width W] [--height H] [--fps F]
                                 [--codec h264|hevc] [--bitrate bps | --quality 0..1] [--mute]
```

```json
{"event":"progress","fraction":0.017}
{"event":"progress","fraction":1}
{"codec":"hevc","duration":4,"event":"done","fileSize":21183,"fps":30,"height":540,"mode":"transcode","path":"/path/out.mp4","width":960}
```

- `--codec` defaults to the input's codec. With only one of `--width`/`--height` the other follows
  the aspect ratio; with both, the picture is scaled to fill and centre-cropped. Sizes are rounded
  to even numbers. `--fps` only ever lowers the frame rate (frames are dropped, timestamps kept); it is compared with
  the `fps` that `probe` reports, not the average.
- `mode` is `passthrough` when codec, size and frame rate already match and neither `--bitrate`
  nor `--quality` is given: the compressed samples are copied and the trim is an edit list
  (milliseconds, frame-accurate start in players that honour edit lists). Otherwise `transcode`:
  hardware decode to hardware encode. Audio is copied untouched when MP4 can hold it (AAC, AC-3,
  MP3); anything else (LPCM in a ProRes movie) is encoded to AAC.
- `<out>` is overwritten. Progress is emitted about once per percent.

## Source layout

| file | purpose |
| --- | --- |
| `main.swift` | command dispatch |
| `Output.swift`, `Arguments.swift` | JSON lines, errors, argument parsing |
| `Record/RecordOptions.swift` | options JSON |
| `Record/ScreenRecorder.swift` | SCStream setup, control, stop reasons |
| `Record/RecordingPipeline.swift` | AVAssetWriter, zero-copy append, audio retiming, keep-alive |
| `Record/PauseTimeline.swift` | capture time to gapless output time |
| `VideoSettings.swift` | encoder settings shared by record and export |
| `Export.swift`, `Probe.swift` | export, probe, thumbnail |
| `Locate.swift` | locate |
| `Permissions.swift`, `Displays.swift`, `Windows.swift`, `AudioDevices.swift`, `OpenWith.swift`, `Icons.swift` | the small commands |
| `Synthetic.swift` | hidden test commands, below |

## Testing without Screen Recording permission

`_synth` feeds generated IOSurface frames (and optionally a tone) through the same
`RecordingPipeline` the recorder uses, in real time, and prints the same events. `_frames` reads a
movie back and reports its frame timeline.

```sh
rekap-helper _synth --out /tmp/a.mp4 --seconds 4 --fps 60 --pause-at 1 --resume-at 2.5 --audio
rekap-helper _frames /tmp/a.mp4      # {"first":0,"frames":150,"last":2.4867,"maxGap":0.0203,"minGap":0.0129}
```

Also accepted: `--width`, `--height`, `--codec`, `--bitrate`, `--quality`. Killing `_synth` with
`kill -9` and probing the file exercises crash safety.
