# Third-party notices

reKap is licensed under the GNU General Public License, version 3 or later (see [LICENSE](LICENSE)). It
is built on, and distributed with, the work of others. Their licences are reproduced or
referenced here.

## Kap

reKap is a fork of [Kap](https://github.com/wulkano/Kap) by Wulkano and its contributors. The
code taken from Kap remains under the MIT License:

```
MIT License

Copyright (c) Wulkano hello@wulkano.com (https://wulkano.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled command line tools

reKap ships with `ffmpeg` and `gifsicle` and runs them as separate processes. They are
independent programs under their own licences:

- `ffmpeg` is built with x264 and x265, so the binary is covered by the GNU General Public
  License, version 2 or later. It also contains libvpx, SVT-AV1, libaom and Opus.
- `gifsicle` is covered by the GNU General Public License, version 2.

[vendor/README.md](vendor/README.md) lists every component with its version, source archive and
licence. The corresponding source is those unmodified archives together with
`scripts/build-ffmpeg.sh` and `scripts/build-gifsicle.sh`, which hold the full build
configuration.

## Electron

The application runs on [Electron](https://www.electronjs.org) (MIT License), which includes
Chromium and Node.js. Their licences are `LICENSE.electron.txt` and `LICENSES.chromium.html` in the
application bundle (`Contents/Resources`).
