# Contributing

Requirements: macOS 27 or later on Apple silicon, [Node.js](https://nodejs.org) 24+ and [pnpm](https://pnpm.io) 12+ (to build the pages), and the Command Line Tools or Xcode with Swift 6.4 (for the app, and for the bundled ffmpeg and gifsicle, which also need `python3`).

1. [Fork](https://help.github.com/articles/fork-a-repo/) this repository to your own GitHub account and then [clone](https://help.github.com/articles/cloning-a-repository/) it to your local device
2. Install the dependencies: `pnpm install`
3. Build ffmpeg and gifsicle from source into `vendor/bin`: `pnpm build:vendor` (a few minutes the first time, nothing is installed on your system; see [`vendor/README.md`](vendor/README.md))
4. Build and open a development build: `pnpm start`

Other useful scripts:

- `pnpm build`: build ffmpeg and gifsicle (skipped when `vendor/bin` is up to date), the pages (`renderer/out`) and `dist/reKap.app`
- `pnpm build:renderer`: build only the pages (`vite build`)
- `pnpm build:app`: build only the app, around the pages that are built (`--dev` for `dist/reKap Dev.app`)
- `pnpm dist`: `pnpm build`, and a disk image of the app
- `pnpm test`: the formatting, the lint, the types and the Swift tests (`pnpm test:native` for those alone)

The development build (`dist/reKap Dev.app`) has its own bundle identifier and keeps its settings, plugins and recordings in `~/Library/Application Support/reKap Dev`, so it can run next to an installed reKap. macOS asks it for its own Screen Recording permission.

The app is signed with the identity “reKap Local Signing” when the keychain has one, and ad hoc otherwise. With an ad hoc signature macOS asks for the permissions again after every build: a self-signed code signing certificate of that name (Keychain Access → Certificate Assistant) avoids it.

## Where things are

- `native/Sources/ReKapCore`: what reKap decides, without the system: settings, the history, how a conversion is run, the state of exports, menus, the selection of the cropper, the rules for plugins. Tested in `native/Tests/ReKapCoreTests`.
- `native/Sources/ReKapApp`: the app: windows, the menu bar item, recording, running ffmpeg, the cropper, plugins. Tested in `native/Tests/ReKapAppTests`.
- `native/Sources/rekap-helper`: the process that records the screen (ScreenCaptureKit).
- `native/Sources/rekap-cli`: the `rekap` command agents record with, which asks the running app ([docs/agents.md](docs/agents.md)).
- `renderer`: the pages of the editor, the Exports, History and Preferences windows and the dialogs (React), and `renderer/preload`, through which they talk to the app.
- `examples/plugin` and `docs/plugins.md`: plugins.
