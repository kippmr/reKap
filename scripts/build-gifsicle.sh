#!/bin/bash
# Builds gifsicle from the official release tarball into vendor/bin/gifsicle (arm64, macOS 27+).
#
#   scripts/build-gifsicle.sh [--force]
#
# Needs only the Command Line Tools (clang, make). Downloads and build trees are kept in
# vendor/.build. Does nothing when vendor/bin/gifsicle is already the pinned version.
set -euo pipefail

GIFSICLE_VERSION=1.99
GIFSICLE_URL="https://www.lcdf.org/gifsicle/gifsicle-$GIFSICLE_VERSION.tar.gz"
GIFSICLE_SHA256=c21a01f670a336f5412b1870e5a6c241252a3408a3e699d216d58bd41011ae06

DEPLOYMENT_TARGET=27.0

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
build="$root/vendor/.build"
output="$root/vendor/bin/gifsicle"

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
  echo "build-gifsicle: only macOS on Apple silicon is supported" >&2
  exit 1
fi

if [[ $force == 0 && -x "$output" ]] && "$output" --version 2>/dev/null | head -1 | grep -qF "Gifsicle $GIFSICLE_VERSION"; then
  echo "vendor/bin/gifsicle is already $GIFSICLE_VERSION (use --force to rebuild)"
  exit 0
fi

tarball="$build/downloads/gifsicle-$GIFSICLE_VERSION.tar.gz"
source="$build/src/gifsicle-$GIFSICLE_VERSION"

mkdir -p "$build/downloads" "$build/src" "$root/vendor/bin"

if ! echo "$GIFSICLE_SHA256  $tarball" | shasum -a 256 -c - >/dev/null 2>&1; then
  echo "Downloading $GIFSICLE_URL"
  curl -fL --retry 3 -o "$tarball.part" "$GIFSICLE_URL"
  mv "$tarball.part" "$tarball"
  echo "$GIFSICLE_SHA256  $tarball" | shasum -a 256 -c - >/dev/null || {
    echo "build-gifsicle: SHA-256 mismatch for $tarball" >&2
    exit 1
  }
fi

rm -rf "$source"
tar -xzf "$tarball" -C "$build/src"

export MACOSX_DEPLOYMENT_TARGET=$DEPLOYMENT_TARGET
flags="-arch arm64 -mmacosx-version-min=$DEPLOYMENT_TARGET"

(
  cd "$source"
  # gifview needs X11 and gifdiff is not used. All Apple silicon Macs are at least an M1.
  ./configure --disable-gifview --disable-gifdiff --disable-dependency-tracking \
    CC=clang CFLAGS="-O3 -mcpu=apple-m1 -flto $flags" LDFLAGS="-flto $flags" >/dev/null
  make -j"$(sysctl -n hw.ncpu)" >/dev/null
)

strip "$source/src/gifsicle"
install -m 755 "$source/src/gifsicle" "$output"

"$output" --version | head -1
echo "$(du -h "$output" | cut -f1 | tr -d ' ') $output"
