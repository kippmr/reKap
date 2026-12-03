#!/bin/bash
# Builds a single static arm64 ffmpeg (macOS 27+) into vendor/bin/ffmpeg, from the official release
# sources of FFmpeg and of the few codec libraries reKap uses (see main/converters/formats.ts).
#
#   scripts/build-ffmpeg.sh [--force]
#
# Needs only the Command Line Tools (clang, make, perl) and python3. Nothing is installed on the
# system: pkgconf is built from source and cmake/ninja come from their official PyPI wheels, all
# under vendor/.build (downloads, build trees and tools; safe to delete). Every download is pinned
# to a SHA-256.
#
# Does nothing when vendor/bin/ffmpeg was already built from the versions pinned here. `--force`
# rebuilds everything (the downloads are kept). Set `FFMPEG_LTO=0` if the LTO link gives trouble.
#
# When changing a version: update the SHA-256, bump vendor/README.md, and re-run the converter
# tests (`pnpm test:main`); encoder defaults change between releases, check the file sizes.
set -euo pipefail

FFMPEG_VERSION=9.1
FFMPEG_URL="https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz"
FFMPEG_SHA256=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433

# x264 has no releases: this is the head of its `stable` branch
X264_VERSION=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
X264_URL="https://code.videolan.org/videolan/x264/-/archive/$X264_VERSION/x264-$X264_VERSION.tar.bz2"
X264_SHA256=6eeb82934e69fd51e043bd8c5b0d152839638d1ce7aa4eea65a3fedcf83ff224

X265_VERSION=4.2
X265_URL="https://bitbucket.org/multicoreware/x265_git/downloads/x265_$X265_VERSION.tar.gz"
X265_SHA256=40b1ea0453e0309f0eba934e0ddf533f8f6295966679e8894e8f1c1c8d5e1210

LIBVPX_VERSION=1.17.0
LIBVPX_URL="https://github.com/webmproject/libvpx/archive/refs/tags/v$LIBVPX_VERSION.tar.gz"
LIBVPX_SHA256=1020f184046187baa2985dbde38e0691f49c44088bca7a1842b0236c6081dc0a

SVTAV1_VERSION=4.3.0
SVTAV1_URL="https://gitlab.com/AOMediaCodec/SVT-AV1/-/archive/v$SVTAV1_VERSION/SVT-AV1-v$SVTAV1_VERSION.tar.bz2"
SVTAV1_SHA256=9223ce06e6172ad41357ed23b3b00f036e03794b86b0e20ea9ccb3f648b8955d

# Only used for AV1 videos smaller than 64x64, which SVT-AV1 does not support (and to decode AV1)
LIBAOM_VERSION=3.15.3
LIBAOM_URL="https://storage.googleapis.com/aom-releases/libaom-$LIBAOM_VERSION.tar.gz"
LIBAOM_SHA256=12c01dc731ed7b5a999e28120b45bf58a002ba3435a4ba2cfbc1e084a27c9c04

OPUS_VERSION=1.6.1
OPUS_URL="https://downloads.xiph.org/releases/opus/opus-$OPUS_VERSION.tar.gz"
OPUS_SHA256=6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1

# Build tools
PKGCONF_VERSION=3.0.11
PKGCONF_URL="https://distfiles.ariadne.space/pkgconf/pkgconf-$PKGCONF_VERSION.tar.xz"
PKGCONF_SHA256=d0cd841bc8e55b9da888106c00dc256d05b7d1d8e5a46f4be4eb4c5125bd2dc4

# The universal2 macOS wheels on PyPI
CMAKE_VERSION=4.5.1
CMAKE_SHA256=0186dbbe478778bf84be5285ae3ed7efdf16cd7956aa10b150b52d3d3846c853
NINJA_VERSION=1.13.2
NINJA_SHA256=fd82e26c0706ad4ab88e5fdd26f3fab0a987a90f810160f6c322e752c6af298b

DEPLOYMENT_TARGET=27.0
# Bump to rebuild after changing flags without changing a version
BUILD_REVISION=1

build_key="ffmpeg-$FFMPEG_VERSION x264-$X264_VERSION x265-$X265_VERSION libvpx-$LIBVPX_VERSION svtav1-$SVTAV1_VERSION libaom-$LIBAOM_VERSION opus-$OPUS_VERSION lto-${FFMPEG_LTO:-1} rev-$BUILD_REVISION"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
build="$root/vendor/.build"
downloads="$build/downloads"
sources="$build/src"
prefix="$build/prefix"
tools="$build/tools"
logs="$build/logs"
output="$root/vendor/bin/ffmpeg"
key_file="$build/ffmpeg.key"

force=0
for argument in "$@"; do
  case "$argument" in
    --force) force=1 ;;
    *)
      echo "Unknown argument: $argument" >&2
      exit 2
      ;;
  esac
done

if [[ "$(uname -sm)" != "Darwin arm64" ]]; then
  echo "build-ffmpeg: only macOS on Apple silicon is supported" >&2
  exit 1
fi

report() {
  "$output" -hide_banner -version | head -3
  echo "$(du -h "$output" | cut -f1 | tr -d ' ') $output"
}

if [[ $force == 0 && -x "$output" && -f "$key_file" && "$(cat "$key_file")" == "$build_key" ]] &&
  "$output" -version 2>/dev/null | head -1 | grep -qF "ffmpeg version $FFMPEG_VERSION "; then
  echo "vendor/bin/ffmpeg is already up to date (use --force to rebuild)"
  report
  exit 0
fi

if [[ $force == 1 ]]; then
  rm -rf "$sources" "$prefix" "$tools" "$logs" "$key_file"
fi

mkdir -p "$downloads" "$sources" "$prefix/lib/pkgconfig" "$tools/bin" "$logs" "$root/vendor/bin"

jobs="$(sysctl -n hw.ncpu)"

# Nothing from Homebrew/MacPorts/Nix may leak into the build: system tools only
export PATH="$tools/bin:$tools/venv/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export MACOSX_DEPLOYMENT_TARGET=$DEPLOYMENT_TARGET
export PKG_CONFIG="$tools/bin/pkgconf"
export PKG_CONFIG_LIBDIR="$prefix/lib/pkgconfig"
unset PKG_CONFIG_PATH CFLAGS CXXFLAGS CPPFLAGS LDFLAGS LIBRARY_PATH CPATH C_INCLUDE_PATH CPLUS_INCLUDE_PATH

# All Apple silicon Macs are at least an M1
arch_flags="-arch arm64 -mcpu=apple-m1 -mmacosx-version-min=$DEPLOYMENT_TARGET"
c_flags="-O3 $arch_flags"

# fetch <url> <sha256> <file name>: download into vendor/.build/downloads unless already there
fetch() {
  local url="$1" sha256="$2" file="$downloads/$3"

  if ! echo "$sha256  $file" | shasum -a 256 -c - >/dev/null 2>&1; then
    echo "Downloading $url"
    curl -fL --retry 3 --silent --show-error -o "$file.part" "$url"
    mv "$file.part" "$file"
    echo "$sha256  $file" | shasum -a 256 -c - >/dev/null || {
      echo "build-ffmpeg: SHA-256 mismatch for $file" >&2
      exit 1
    }
  fi
}

# extract <file name> <directory name>: fresh source tree in vendor/.build/src/<directory name>
extract() {
  rm -rf "${sources:?}/$2"
  mkdir -p "$sources/$2"
  tar -xf "$downloads/$1" -C "$sources/$2" --strip-components 1
}

is_done() { [[ -f "$prefix/.done-$1" ]]; }
mark_done() { touch "$prefix/.done-$1"; }

# run <log name> <command...>: only show the output when the command fails
run() {
  local log="$logs/$1.log"
  shift

  if ! "$@" >>"$log" 2>&1; then
    tail -40 "$log" >&2
    echo "build-ffmpeg: \`$*\` failed, full log: $log" >&2
    exit 1
  fi
}

cmake_build() {
  local name="$1" source_directory="$2"
  shift 2

  run "$name" cmake -S "$source_directory" -B "$sources/$name-build" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX="$prefix" \
    -DCMAKE_INSTALL_LIBDIR=lib \
    -DCMAKE_OSX_ARCHITECTURES=arm64 \
    -DCMAKE_OSX_DEPLOYMENT_TARGET="$DEPLOYMENT_TARGET" \
    -DCMAKE_C_FLAGS="-mcpu=apple-m1" \
    -DCMAKE_CXX_FLAGS="-mcpu=apple-m1" \
    -DCMAKE_PREFIX_PATH="$prefix" \
    -DCMAKE_FIND_FRAMEWORK=NEVER \
    -DCMAKE_IGNORE_PREFIX_PATH="/opt/homebrew;/usr/local;/opt/local" \
    -DBUILD_SHARED_LIBS=OFF \
    "$@"
  run "$name" cmake --build "$sources/$name-build" -j "$jobs"
  run "$name" cmake --install "$sources/$name-build"
}

# --- Build tools -----------------------------------------------------------------------------

if [[ ! -x "$tools/bin/pkgconf" ]]; then
  echo "Building pkgconf $PKGCONF_VERSION"
  fetch "$PKGCONF_URL" "$PKGCONF_SHA256" "pkgconf-$PKGCONF_VERSION.tar.xz"
  extract "pkgconf-$PKGCONF_VERSION.tar.xz" pkgconf
  (
    cd "$sources/pkgconf"
    run pkgconf ./configure --prefix="$tools" --disable-shared --enable-static --disable-dependency-tracking \
      --with-pkg-config-dir="$prefix/lib/pkgconfig" --with-system-libdir=/usr/lib --with-system-includedir=/usr/include
    run pkgconf make -j"$jobs" install
  )
fi

if [[ ! -x "$tools/venv/bin/cmake" || ! -x "$tools/venv/bin/ninja" ]]; then
  echo "Installing cmake $CMAKE_VERSION and ninja $NINJA_VERSION (PyPI wheels)"
  rm -rf "$tools/venv"
  run venv /usr/bin/env python3 -m venv "$tools/venv"
  printf 'cmake==%s --hash=sha256:%s\nninja==%s --hash=sha256:%s\n' \
    "$CMAKE_VERSION" "$CMAKE_SHA256" "$NINJA_VERSION" "$NINJA_SHA256" >"$tools/requirements.txt"
  run venv "$tools/venv/bin/python" -m pip install --disable-pip-version-check --no-deps --only-binary :all: \
    --require-hashes -r "$tools/requirements.txt"
fi

# --- Libraries -------------------------------------------------------------------------------

if ! is_done "x264-$X264_VERSION"; then
  echo "Building x264 ${X264_VERSION:0:8}"
  fetch "$X264_URL" "$X264_SHA256" "x264-$X264_VERSION.tar.bz2"
  extract "x264-$X264_VERSION.tar.bz2" x264
  (
    cd "$sources/x264"
    run x264 ./configure --prefix="$prefix" --enable-static --disable-cli --disable-opencl --enable-pic \
      --extra-cflags="$arch_flags" --extra-asflags="$arch_flags" --extra-ldflags="$arch_flags"
    run x264 make -j"$jobs" install
  )
  mark_done "x264-$X264_VERSION"
fi

if ! is_done "x265-$X265_VERSION"; then
  echo "Building x265 $X265_VERSION"
  fetch "$X265_URL" "$X265_SHA256" "x265_$X265_VERSION.tar.gz"
  extract "x265_$X265_VERSION.tar.gz" x265
  # 8-bit only: reKap always encodes software HEVC as yuv420p (10-bit goes through VideoToolbox)
  cmake_build x265 "$sources/x265/source" -DENABLE_SHARED=OFF -DENABLE_CLI=OFF -DENABLE_LIBNUMA=OFF \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5
  mark_done "x265-$X265_VERSION"
fi

if ! is_done "libvpx-$LIBVPX_VERSION"; then
  echo "Building libvpx $LIBVPX_VERSION"
  fetch "$LIBVPX_URL" "$LIBVPX_SHA256" "libvpx-$LIBVPX_VERSION.tar.gz"
  extract "libvpx-$LIBVPX_VERSION.tar.gz" libvpx
  (
    mkdir -p "$sources/libvpx-build"
    cd "$sources/libvpx-build"
    # The highest Darwin version libvpx knows about; the deployment target comes from the flags.
    # No high bit depth: it makes 8-bit encoding slower and reKap's WebM output is always yuv420p.
    run libvpx "$sources/libvpx/configure" --prefix="$prefix" --target=arm64-darwin25-gcc \
      --enable-static --disable-shared --enable-pic --enable-vp9 --enable-vp8 \
      --disable-examples --disable-tools --disable-docs --disable-unit-tests \
      --disable-debug --enable-runtime-cpu-detect \
      --extra-cflags="-mcpu=apple-m1 -mmacosx-version-min=$DEPLOYMENT_TARGET" \
      --extra-cxxflags="-mcpu=apple-m1 -mmacosx-version-min=$DEPLOYMENT_TARGET"
    run libvpx make -j"$jobs" install
  )
  mark_done "libvpx-$LIBVPX_VERSION"
fi

if ! is_done "svtav1-$SVTAV1_VERSION"; then
  echo "Building SVT-AV1 $SVTAV1_VERSION"
  fetch "$SVTAV1_URL" "$SVTAV1_SHA256" "SVT-AV1-v$SVTAV1_VERSION.tar.bz2"
  extract "SVT-AV1-v$SVTAV1_VERSION.tar.bz2" svtav1
  cmake_build svtav1 "$sources/svtav1" -DBUILD_APPS=OFF -DBUILD_TESTING=OFF -DSVT_AV1_LTO=OFF
  mark_done "svtav1-$SVTAV1_VERSION"
fi

if ! is_done "libaom-$LIBAOM_VERSION"; then
  echo "Building libaom $LIBAOM_VERSION"
  fetch "$LIBAOM_URL" "$LIBAOM_SHA256" "libaom-$LIBAOM_VERSION.tar.gz"
  extract "libaom-$LIBAOM_VERSION.tar.gz" libaom
  cmake_build libaom "$sources/libaom" -DENABLE_EXAMPLES=0 -DENABLE_TESTS=0 -DENABLE_TOOLS=0 -DENABLE_DOCS=0 \
    -DENABLE_TESTDATA=0 -DCONFIG_AV1_HIGHBITDEPTH=1
  mark_done "libaom-$LIBAOM_VERSION"
fi

if ! is_done "opus-$OPUS_VERSION"; then
  echo "Building opus $OPUS_VERSION"
  fetch "$OPUS_URL" "$OPUS_SHA256" "opus-$OPUS_VERSION.tar.gz"
  extract "opus-$OPUS_VERSION.tar.gz" opus
  (
    cd "$sources/opus"
    run opus ./configure --prefix="$prefix" --disable-shared --enable-static --disable-doc --disable-extra-programs \
      --disable-dependency-tracking CC=clang CFLAGS="$c_flags"
    run opus make -j"$jobs" install
  )
  mark_done "opus-$OPUS_VERSION"
fi

# --- FFmpeg ----------------------------------------------------------------------------------

echo "Building FFmpeg $FFMPEG_VERSION"
fetch "$FFMPEG_URL" "$FFMPEG_SHA256" "ffmpeg-$FFMPEG_VERSION.tar.xz"
extract "ffmpeg-$FFMPEG_VERSION.tar.xz" ffmpeg

# Everything that can read a file stays (decoders, demuxers, parsers, bitstream filters, hwaccels):
# reKap opens arbitrary videos. Only what it never produces or uses is left out: network, devices,
# and the encoders, muxers and filters that no code path asks for.
encoders=(
  libx264 libx265 libvpx_vp9 libsvtav1 libaom_av1 h264_videotoolbox hevc_videotoolbox
  gif apng png mjpeg rawvideo wrapped_avframe
  aac_at aac libopus pcm_s16le
)
muxers=(mov mp4 webm matroska gif apng image2 null)
filters=(
  # Used by main/converters/formats.ts
  fps scale setsar split palettegen paletteuse trim crop
  # Inserted by ffmpeg itself (format conversion, -ss/-t, -r, rotated videos, audio resampling)
  format aformat aresample null anull atrim setpts asetpts transpose hflip vflip rotate
  # Cheap and commonly useful
  pad overlay concat setdar select copy volume
)

join() {
  local IFS=,
  echo "$*"
}

lto_flag=--enable-lto
if [[ "${FFMPEG_LTO:-1}" == 0 ]]; then
  lto_flag=--disable-lto
fi

(
  cd "$sources/ffmpeg"
  run ffmpeg ./configure \
    --prefix="$prefix" \
    --cc=clang --cxx=clang++ --arch=arm64 --cpu=apple-m1 --target-os=darwin \
    --pkg-config="$PKG_CONFIG" --pkg-config-flags=--static \
    --extra-cflags="-mmacosx-version-min=$DEPLOYMENT_TARGET -I$prefix/include" \
    --extra-ldflags="-mmacosx-version-min=$DEPLOYMENT_TARGET -L$prefix/lib" \
    --enable-static --disable-shared --enable-pthreads \
    --disable-debug --disable-doc --disable-ffplay --disable-ffprobe $lto_flag \
    --disable-autodetect --enable-zlib --enable-bzlib --enable-videotoolbox --enable-audiotoolbox \
    --disable-network --disable-avdevice \
    --enable-gpl --enable-libx264 --enable-libx265 --enable-libvpx --enable-libsvtav1 --enable-libaom --enable-libopus \
    --disable-encoders --enable-encoder="$(join "${encoders[@]}")" \
    --disable-muxers --enable-muxer="$(join "${muxers[@]}")" \
    --disable-filters --enable-filter="$(join "${filters[@]}")"
  run ffmpeg make -j"$jobs" ffmpeg
)

strip "$sources/ffmpeg/ffmpeg"

# Only system libraries and frameworks may be linked dynamically
if otool -L "$sources/ffmpeg/ffmpeg" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib/|/System/Library/)'; then
  echo "build-ffmpeg: the binary links against non-system libraries (above)" >&2
  exit 1
fi

install -m 755 "$sources/ffmpeg/ffmpeg" "$output"
echo "$build_key" >"$key_file"

report
