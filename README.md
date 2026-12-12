<p align="center"><img src="renderer/assets/rekap-icon.png" height="96" alt="reKap icon"></p>
<h3 align="center">reKap</h3>
<p align="center">A fast, native screen recorder for macOS, based on <a href="https://github.com/wulkano/Kap">Kap</a></p>

reKap picks up where Kap left off. Kap stopped working once macOS dropped Rosetta, because its recording helpers were Intel-only. reKap records through ScreenCaptureKit with a native Apple silicon helper, ships its own arm64 builds of ffmpeg and gifsicle, and has no Electron in it: the app is Swift, with its windows drawn by WebKit.

## Requirements

macOS 27 or later on Apple silicon.

## Get reKap

Download the latest build from the [releases page](https://github.com/kippmr/reKap/releases), or [build it from source](CONTRIBUTING.md).

## How to use reKap

Click the menu bar icon to bring up the screen recorder. After selecting what portion of the screen you'd like to record, hit the record button to start recording. Click the menu bar icon again to stop the recording.

> Tip: While recording, Option-click the menu bar icon to pause or right-click for more options.

Recordings can be exported as GIF, MP4 (H.264 or HEVC), WebM, AV1 and APNG, and copied, saved, opened in another app or shared through the system's share menu.

## Plugins

Plugins add places to send an export to. They are npm packages with the keyword `rekap-plugin`, which reKap downloads and runs itself, in a sandbox that only reaches what the plugin declares. Install them from the Plugins pane in Preferences. To write one, read the [plugins docs](docs/plugins.md).

Plugins made for Kap (`kap-*`) do not work in reKap: they need Node.js and Electron.

## Agents

Coding agents can record a display, a region or a window with the `rekap` command or its MCP server, and get the video back as a file. Read the [agents docs](docs/agents.md).

## Privacy

reKap has no analytics, crash reporting or update checks. See [PRIVACY.md](PRIVACY.md).

## Contribute

Read the [contribution guide](CONTRIBUTING.md).

## License

reKap is licensed under the [GNU General Public License, version 3 or later](LICENSE).

It is a fork of [Kap](https://github.com/wulkano/Kap) by Wulkano and contributors, whose code remains under the MIT License. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
