#!/bin/sh
# Builds SoundEngine.swift with the harness for macOS and runs it against the baked assets.
set -e
here=$(cd "$(dirname "$0")" && pwd)
out="${TMPDIR:-/tmp}/surround-harness"
if ! swiftc -O -parse-as-library -swift-version 6 -o "$out" "$here/../SoundEngine.swift" "$here/harness.swift" 2>"$out.log"; then
  grep -A3 "error:" "$out.log"; exit 1
fi
"$out" "$here/../AudioAssets" 2>&1 | grep -v "^\[SoundEngine\] \(using\|music ready\)"
