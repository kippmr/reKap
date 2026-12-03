# Bundled binaries

`vendor/bin` holds the two command line tools reKap ships with and runs as separate processes. They
are not checked in: `pnpm build:vendor` builds them from the official upstream sources (arm64,
macOS 27+), and electron-builder copies them to `reKap.app/Contents/Resources/bin`.

| Script                      | Output                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `scripts/build-gifsicle.sh` | `vendor/bin/gifsicle`                                                                                |
| `scripts/build-ffmpeg.sh`   | `vendor/bin/ffmpeg` (one static binary, only system libraries and frameworks are linked dynamically) |

Every source tarball is pinned to a version and a SHA-256 in those scripts. Downloads, build trees
and the build tools (pkgconf, cmake, ninja) live in `vendor/.build`, which can be deleted at any
time. Only the Command Line Tools and `python3` are needed; nothing is installed on the system.
Both scripts do nothing when the binary is already the pinned version (`--force` rebuilds).

## Components

| Component                                             | Version                      | Source                                                                                                                                           | Licence                                     |
| ----------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| [Gifsicle](https://www.lcdf.org/gifsicle/)            | 1.99                         | https://www.lcdf.org/gifsicle/gifsicle-1.99.tar.gz                                                                                               | GPL-2.0-only                                |
| [FFmpeg](https://ffmpeg.org)                          | 9.1                          | https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz                                                                                                    | GPL-2.0-or-later (as configured, see below) |
| [x264](https://www.videolan.org/developers/x264.html) | `stable` b35605ac (core 165) | https://code.videolan.org/videolan/x264/-/archive/b35605ace3ddf7c1a5d67a2eb553f034aef41d55/x264-b35605ace3ddf7c1a5d67a2eb553f034aef41d55.tar.bz2 | GPL-2.0-or-later                            |
| [x265](https://www.x265.org)                          | 4.2                          | https://bitbucket.org/multicoreware/x265_git/downloads/x265_4.2.tar.gz                                                                           | GPL-2.0-or-later                            |
| [libvpx](https://www.webmproject.org/code/)           | 1.17.0                       | https://github.com/webmproject/libvpx/archive/refs/tags/v1.17.0.tar.gz                                                                           | BSD-3-Clause                                |
| [SVT-AV1](https://gitlab.com/AOMediaCodec/SVT-AV1)    | 4.3.0                        | https://gitlab.com/AOMediaCodec/SVT-AV1/-/archive/v4.3.0/SVT-AV1-v4.3.0.tar.bz2                                                                  | BSD-3-Clause-Clear, AOM Patent License 1.0  |
| [libaom](https://aomedia.googlesource.com/aom/)       | 3.15.3                       | https://storage.googleapis.com/aom-releases/libaom-3.15.3.tar.gz                                                                                 | BSD-2-Clause, AOM Patent License 1.0        |
| [Opus](https://opus-codec.org)                        | 1.6.1                        | https://downloads.xiph.org/releases/opus/opus-1.6.1.tar.gz                                                                                       | BSD-3-Clause                                |

The x264, x265, libvpx, SVT-AV1, libaom and Opus libraries are statically linked into `ffmpeg`.
It also uses zlib, bzip2, VideoToolbox and AudioToolbox from macOS.

Build tools (not part of the binaries): pkgconf 3.0.11 (https://distfiles.ariadne.space/pkgconf/),
and the cmake 4.5.1 and ninja 1.13.2 wheels from PyPI.

## Licensing

reKap itself is licensed under the GNU General Public License, version 3 or
later. The two binaries are
separate programs under their own licences:

- `ffmpeg` is configured with `--enable-gpl` and links x264 and x265, so the binary as a whole is
  covered by the **GNU General Public License, version 2 or later**.
- `gifsicle` is covered by the **GNU General Public License, version 2**.

reKap only runs them as child processes. Anyone distributing reKap with these binaries has to comply
with the GPL for them: keep this notice, and provide the corresponding source, which is exactly the
tarballs listed above (unmodified) plus the two build scripts, which contain the full configuration.

## Updating a component

1. Change the version, URL and SHA-256 in the script, and the table above.
2. `pnpm build:vendor`, then `pnpm test:main`.
3. Encoder defaults change between releases: compare the output sizes of each format with the
   previous binary (the notes in `main/converters/formats.ts` say what was measured), WebM first.
