#!/bin/sh
# Builds the Windows taskbar hover helper (windows-dock-hover.cpp) for x64 and arm64 into
# build/windows, then rewrites build/windows/SHA256SUMS, which `scripts/package.ts` checks before
# it packages the app. Commit the executables and SHA256SUMS together.
#
# Toolchain: Zig (https://ziglang.org), whose `zig c++` cross-compiles for Windows with MinGW
# headers from macOS or Linux; no Windows SDK is needed. The same command line is in
# windows-dock-hover.cpp's header.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
out="$here/../build/windows"

command -v zig >/dev/null 2>&1 || {
  echo "Install Zig first: https://ziglang.org/download/" >&2
  exit 1
}

mkdir -p "$out"

for target in x64:x86_64 arm64:aarch64; do
  arch=${target%%:*}
  triple=${target#*:}

  zig c++ -target "$triple-windows-gnu" -std=c++17 -O2 \
    "$here/windows-dock-hover.cpp" -o "$out/dock-hover-$arch.exe" \
    -lole32 -loleaut32 -luiautomationcore -luser32
  # Zig writes a debug database beside the executable; it is not shipped.
  rm -f "$out/dock-hover-$arch.pdb"
done

cd "$out"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum dock-hover-arm64.exe dock-hover-x64.exe > SHA256SUMS
else
  shasum -a 256 dock-hover-arm64.exe dock-hover-x64.exe > SHA256SUMS
fi

cat SHA256SUMS
