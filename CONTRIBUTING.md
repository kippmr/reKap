# Contributing

Requirements: macOS 27 or later on Apple silicon, [Node.js](https://nodejs.org) 24+, [pnpm](https://pnpm.io) 12+, and the Command Line Tools (or Xcode) for the native helper and the bundled ffmpeg and gifsicle (which also need `python3`).

1. [Fork](https://help.github.com/articles/fork-a-repo/) this repository to your own GitHub account and then [clone](https://help.github.com/articles/cloning-a-repository/) it to your local device
2. Install the dependencies: `pnpm install`
3. Build the native helper: `pnpm build:native`
4. Build ffmpeg and gifsicle from source into `vendor/bin`: `pnpm build:vendor` (a few minutes the first time, nothing is installed on your system; see [`vendor/README.md`](vendor/README.md))
5. Start the app and watch for changes: `pnpm dev` (Vite dev server with hot module replacement for the renderer, Vite in watch mode for the main process)

Other useful scripts:

- `pnpm start`: bundle the main process once and launch Electron (expects a built renderer: run `pnpm build:renderer` first)
- `pnpm build`: build ffmpeg and gifsicle (skipped when `vendor/bin` is up to date), the native helper, the main process bundle (`dist-js`, Vite), and the renderer (`renderer/out`, Vite)
- `pnpm build:renderer`: build only the renderer (`vite build`)
- `pnpm lint`, `pnpm typecheck`, `pnpm test`

An unpackaged build (`pnpm dev`, `pnpm start`) keeps its settings, plugins and recordings in `~/Library/Application Support/reKap Dev`, so it can run next to an installed reKap.

To make sure that your code works in the finished app, you can generate the binary:

```
$ pnpm run pack
```

After that, you'll see the binary in the `dist` folder 😀
