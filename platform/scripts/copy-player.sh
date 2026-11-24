#!/bin/sh
# Copies Cupid's player from a build into public/player/, where the site
# serves it (player.html, player.js, player.css, play.html, love.mjs and
# love.wasm), and the shared design tokens into public/tokens.css.
#
#   sh scripts/copy-player.sh              # from ../dist (python3 build.py)
#   sh scripts/copy-player.sh path/to/dist
set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
src=${1:-"$here/../dist"}
dest="$here/public/player"
tokens="$here/../web/shared/tokens.css"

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
if [ -f "$src/tokens.css" ]; then
  cp "$src/tokens.css" "$here/public/tokens.css"
elif [ -f "$tokens" ]; then
  cp "$tokens" "$here/public/tokens.css"
else
  echo "No tokens.css found (web/shared/tokens.css): the site will look unstyled." >&2
fi
echo "Copied the player from $src to $dest, and the design tokens to public/tokens.css."
