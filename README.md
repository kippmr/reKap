<p align="center"><img src="renderer/assets/rekap-icon.png" height="96" alt="reKap icon"></p>
<h3 align="center">reKap</h3>
<p align="center">A fast, native screen recorder for macOS, based on <a href="https://github.com/wulkano/Kap">Kap</a></p>

reKap picks up where Kap left off. Kap stopped working once macOS dropped Rosetta, because its recording helpers were Intel-only. reKap records through ScreenCaptureKit with a native Apple silicon helper, ships its own arm64 builds of ffmpeg and gifsicle, and keeps Kap's plugin format.

## Requirements

macOS 27 or later on Apple silicon.

## Get reKap

Download the latest build from the [releases page](https://github.com/kippmr/reKap/releases), or [build it from source](CONTRIBUTING.md).

## How to use reKap

Click the menu bar icon to bring up the screen recorder. After selecting what portion of the screen you'd like to record, hit the record button to start recording. Click the menu bar icon again to stop the recording.

> Tip: While recording, Option-click the menu bar icon to pause or right-click for more options.

Recordings can be exported as GIF, MP4 (H.264 or HEVC), WebM, AV1 and APNG.

## Plugins

reKap uses the same plugin format as Kap (npm packages named `kap-*`). Install them from the Plugins pane in Preferences. To write one, read the [plugins docs](docs/plugins.md).

## Privacy

reKap has no analytics, crash reporting or update checks. See [PRIVACY.md](PRIVACY.md).

## Contribute

Read the [contribution guide](CONTRIBUTING.md).

## License

reKap is licensed under the [GNU General Public License, version 3 or later](LICENSE).

It is a fork of [Kap](https://github.com/wulkano/Kap) by Wulkano and contributors, whose code remains under the MIT License. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
