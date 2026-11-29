#!/usr/bin/env sh
# Package the extension into dist/tb-editing-helper-<version>.xpi
set -eu
cd "$(dirname "$0")"
version="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' manifest.json | head -n 1)"
if [ -z "$version" ]; then
  echo "could not read version from manifest.json" >&2
  exit 1
fi
mkdir -p dist
out="dist/tb-editing-helper-${version}.xpi"
rm -f "$out"
zip -r -X "$out" manifest.json background.js compose icons vendor README.md LICENSE >/dev/null
echo "built $out ($(wc -c <"$out") bytes)"
