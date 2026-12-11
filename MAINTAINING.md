# Maintaining

## Developing reKap

Run `pnpm start` to build and open a development build (see [CONTRIBUTING.md](CONTRIBUTING.md)).

The app is a Swift package (`native/`). The cropper, the menus and the menu bar item are AppKit; the other windows show pages in a WKWebView. Those pages (`renderer/`) are a React app built by [Vite](https://vite.dev) with one HTML entry per window (`renderer/windows/<window>/`). Components are styled with [CSS Modules](https://github.com/css-modules/css-modules) (`component.module.css` next to `component.tsx`); `renderer/styles/global.css` holds the variables and the few classes shared by every window.

Linting is done with [oxlint](https://oxc.rs/docs/guide/usage/linter) and formatting with [oxfmt](https://oxc.rs/docs/guide/usage/formatter) (`pnpm lint`, `pnpm format`). We recommend installing the [Oxc editor extension](https://oxc.rs/docs/guide/usage/linter/editors), which supports fix and format on save.

## Bundled ffmpeg and gifsicle

reKap ships its own arm64 builds of ffmpeg and gifsicle. `pnpm build:vendor` builds them from pinned upstream sources into `vendor/bin` (`scripts/build-ffmpeg.sh`, `scripts/build-gifsicle.sh`); `pnpm dist` expects them to be there. [`vendor/README.md`](vendor/README.md) lists the versions and licences (the ffmpeg binary is GPL) and how to update them.

## Icons

The app icon, the in-app dialog icon and the menu bar icons (including the 64 loading frames) are drawn by `scripts/generate-icons.swift`. Change the design there and run `pnpm icons` to regenerate every file.

## Releasing a new version

_(You can do all the steps on github.com)_

- Go to https://github.com/kippmr/reKap/releases
- Click `Draft a new release`
- Write the new version, prefixed with `v`, in the `Tag version` field (Example: `v2.0.0`)
- Leave the `Release title` field blank
- Write release notes
- Click `Save draft`
- Change `version` [here](https://github.com/kippmr/reKap/blob/main/package.json#L3) to the new version and use the version number as the commit title (Example: `2.0.0`)
- Build the app locally with `pnpm dist` and attach the binaries from the `dist` folder to the release
- Click `Edit` on the release, and then click `Publish release`

## Releasing a new beta version

There is no separate beta branch or beta build. Publish a pre-release from `main` instead: follow the steps above with a pre-release version (Example: `2.0.0-beta.1`) and check `Set as a pre-release` before publishing.
