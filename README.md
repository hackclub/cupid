# Cupid

Cupid is a Hack Club **You Ship, We Ship** (YSWS) program for making games. You make a
[LÖVE](https://love2d.org) 12 game in your browser and ship it. A reviewer plays the game and approves your coding
hours, which [Hackatime](https://hackatime.hackclub.com) tracks. You get coins for each approved hour, and you can
spend them in the shop.

The site is [cupid.hackclub.com](https://cupid.hackclub.com).

## What is in this repository

| Part | Folder | What it is |
| --- | --- | --- |
| The site | `platform/` | A Nuxt app with games, devlogs, comments, ships, reviews, coins, the shop and the admin pages. See [platform/README.md](platform/README.md) |
| The editor | `platform/app/editor/` | A code editor for LÖVE 12 that runs in the browser. It has tools for sprites, sound effects and music. It is the site's `/editor` page |
| The engine | `love/`, `deps/`, `web/` | The LÖVE 12 engine compiled to WebAssembly, and the player page that runs games |

`tools/` has the tests, the test games and the benchmarks. `web/examples/` has the example projects.

## Run it on your computer

You need the [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html) 6.0.13, Python 3.10 or
later and Node 24 or later.

Build the engine:

```bash
source /path/to/emsdk/emsdk_env.sh
```

```bash
python3 build.py
```

Start the site:

```bash
cd platform && npm install && sh scripts/copy-player.sh && node dev/run.mjs --seed
```

Open http://localhost:8787. The editor is at http://localhost:8787/editor.

The local site uses fake versions of Hack Club Auth, Hackatime and Airtable, so you don't need any accounts. Sign in
as "Ada" to use the review and admin pages.

## Tests

```bash
node tools/platform-tests/test.mjs
```

```bash
node platform/app/editor/import-formats.test.mjs
```

```bash
node platform/app/editor/assets/assets.test.mjs
```

```bash
node platform/app/editor/completions.test.mjs
```

## The engine

Cupid runs the real LÖVE 12 engine, not a copy of its API. The C++ code is LÖVE's own, built with Emscripten, with
small changes for the browser. Most games run without changes.

The main differences from desktop LÖVE:

- Lua is PUC Lua 5.1.5 with the LuaJIT extensions that games use most, such as `goto` and `bit`. LuaJIT and its
  `ffi` library can't run in a browser. Instead, a small JIT compiles frequently used Lua functions to WebAssembly.
- `love.thread` works on any host, but all threads share one CPU core.
- `socket` and `enet` are missing, because browsers have no raw sockets. `require("https")` works.
- Compute shaders and WOFF2 fonts are not supported.
- `love.system.getOS()` returns `"Web"`.
- Only `cupid.save` keeps data between runs, up to 4 KB for each game.

To export a game for another site, such as itch.io, use **Export for web** in the editor, or run:

```bash
python3 package.py path/to/game out/ --zip
```

[docs/engine.md](docs/engine.md) has the details: benchmarks, the Lua JIT, threads, browser behavior and the
player's options.

## Contributing

Issues and pull requests are welcome. To report a security problem, see
[security.hackclub.com](https://security.hackclub.com).

## License

Cupid's code uses the MIT license ([LICENSE](LICENSE)). LÖVE uses the zlib license (`love/license.txt`). The
libraries in `deps/` and `love/src/libraries/` keep their own licenses, which are in their folders.
