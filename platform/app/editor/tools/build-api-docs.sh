#!/bin/sh
# Rebuilds platform/app/editor/api-docs.json: the documentation that the code
# editor shows when you hover a name or type a function's arguments.
#
#   LÖVE: love-api (https://github.com/love2d-community/love-api), the LÖVE
#   wiki's documentation as Lua tables. The wiki's text is under the GNU Free
#   Documentation License 1.3. love-api documents LÖVE 11.5; the editor fills
#   in LÖVE 12 names from love-docs.js.
#   Lua: the Lua 5.1 reference manual (and the utf8 library from the 5.3
#   manual), Copyright © Lua.org, PUC-Rio, under the MIT-style Lua license.
#
# Needs Node.js and network access. To update love-api, change LOVE_API_SHA.
set -e
LOVE_API_SHA=447486c14b7af6ffb610c47d9b800703b4e628f4
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/../api-docs.json"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
echo '{ "private": true, "dependencies": { "fengari": "0.1.4" } }' > package.json
npm install --no-audit --no-fund --silent
curl -sfL "https://codeload.github.com/love2d-community/love-api/tar.gz/$LOVE_API_SHA" | tar xz
curl -sfL https://www.lua.org/manual/5.1/manual.html -o lua51.html
curl -sfL https://www.lua.org/manual/5.3/manual.html -o lua53.html
cp "$here/build-api-docs.mjs" .
node build-api-docs.mjs "love-api-$LOVE_API_SHA" lua51.html lua53.html "$LOVE_API_SHA" "$out"
