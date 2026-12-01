#!/bin/sh
# Copies Cupid's player from a build into player/, where the site serves it
# at /player/ (player.html, player.js, player.css, play.html, love.mjs and
# love.wasm). The pages take the design tokens from web/shared/ themselves.
#
#   sh scripts/copy-player.sh              # from ../dist (python3 build.py)
#   sh scripts/copy-player.sh path/to/dist
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
src=${1:-"$here/../dist"}
dest="$here/player"

if [ ! -d "$src" ]; then
  echo "No build at $src. Build Cupid first (python3 build.py in the repository root) or pass the dist folder." >&2
  exit 1
fi
for f in player.html player.js player.css love.mjs love.wasm; do
  if [ ! -f "$src/$f" ]; then
    echo "$src/$f is missing: is $src a complete build?" >&2
    exit 1
  fi
done
# build.py stamps player.js with a hash of the engine files; web/player/ has
# only the placeholder, which would mix cached engine files across builds.
if grep -q "__LOVE_BUILD__" "$src/player.js"; then
  echo "$src/player.js isn't from a build (it still has __LOVE_BUILD__). Use dist/, not web/player/." >&2
  exit 1
fi

mkdir -p "$dest"
for f in player.html player.js player.css play.html love.mjs love.wasm; do
  if [ -f "$src/$f" ]; then cp "$src/$f" "$dest/$f"; fi
done
echo "Copied the player from $src to $dest."
