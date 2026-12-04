# cupid.lua

`cupid.lua` is Cupid's helper library for LÖVE. The editor bundles it automatically when you run, export, or publish a project, so it doesn't show up in your file tree. If you put your own `cupid.lua` (or `cupid/init.lua`) in a project, the editor uses yours instead. For desktop LÖVE, download [cupid.lua](/docs/cupid.lua).

Load it at the top of `main.lua`:

```lua
local cupid = require("cupid")
```

If you use input actions, tweens, or timers, call `cupid.update(dt)` at the top of `love.update`:

```lua
function love.update(dt)
  cupid.update(dt)
  -- the rest of your game
end
```

## Example

A square you can move around and bounce to a random spot with [[Space]], saving its position between runs:

```lua
local cupid = require("cupid")

local box = { x = 100, y = 100, w = 40, h = 40 }

function love.load()
  box.x = cupid.load("x", 100)
  box.y = cupid.load("y", 100)
end

function love.update(dt)
  cupid.update(dt)

  box.x = box.x + cupid.input.axis("left", "right") * 200 * dt
  box.y = box.y + cupid.input.axis("up", "down") * 200 * dt

  if cupid.input.pressed("jump") then
    local goal = { x = love.math.random(0, 700), y = love.math.random(0, 500) }
    cupid.tween(box, 0.4, goal, "outBack", function()
      cupid.save("x", box.x)
      cupid.save("y", box.y)
    end)
  end
end

function love.draw()
  love.graphics.rectangle("fill", box.x, box.y, box.w, box.h)
end
```

## Saving

On Cupid, files written with `love.filesystem` disappear when a game stops. Use `cupid.save` and `cupid.load` to keep data like high scores or settings between runs.

### cupid.save(name, value)

Stores `value` under `name`. Saving `nil` deletes `name`.

```lua
cupid.save("best", 120)
cupid.save("settings", { music = true, volume = 0.8 })
cupid.save("best", nil) -- removes the saved value
```

- `name`: 1 to 32 ASCII letters, digits, `-`, or `_`.
- `value`: `boolean`, finite `number` (no `nan` or infinity), UTF-8 `string`, or a `table` of those. A table must be either a contiguous list (`1..n` with no `nil` gaps) or a string-keyed map (not both), nested at most 16 levels deep.
- Total size: all saves for a game share 4 KB (`cupid.SAVE_LIMIT`, `4096` bytes), measured as the stored JSON text.

If a save breaks any of these rules, `cupid.save` raises a Lua error naming the rule and leaves existing saves unchanged.

### cupid.load(name, default)

Returns the value stored under `name`, or `default` (`nil` if omitted) when none is saved. Raises a Lua error if `name` is invalid.

```lua
local best = cupid.load("best", 0)
local settings = cupid.load("settings", { music = true, volume = 1 })
```

### cupid.saveSize()

Returns how many bytes all current saves take as JSON (`2` bytes when empty, for `{}`), out of `cupid.SAVE_LIMIT`.

```lua
print(("Saves: %d of %d bytes"):format(cupid.saveSize(), cupid.SAVE_LIMIT))
```

### cupid.SAVE_LIMIT

`4096`: the byte cap for all of a game's saves combined. Read-only; Cupid enforces the 4 KB limit regardless of changes to this field.

### Where saves go

On Cupid, saves are stored in the player's browser, separate per published game page and per editor project. In desktop LÖVE, they are written to `cupid-save.json` in LÖVE's save directory.

## Sprites

### cupid.sprite(path)

Loads a PNG image at `path` and reads any animation metadata (`frames` and `fps`) that the sprite editor writes into the file. Sets the image filter to `"nearest"` so pixel art stays sharp when scaled.

Returns a table:

- `image`: LÖVE `Image` with frames arranged side by side
- `quads`: list of LÖVE `Quad`s, `quads[1]` through `quads[frames]`
- `frames`: frame count (`1` for a still image, or if the image width isn't divisible by the frame count)
- `fps`: playback speed in frames per second (defaults to `8` if not set in the PNG)
- `width`, `height`: pixel dimensions of a single frame

Results are cached by `path`, so repeat calls return the same table. If the image fails to load, `cupid.sprite` prints a message to the console and returns `nil`.

```lua
local hero = cupid.sprite("sprites/hero.png")
local time = 0

function love.update(dt)
  time = time + dt
end

function love.draw()
  local frame = math.floor(time * hero.fps) % hero.frames + 1
  love.graphics.draw(hero.image, hero.quads[frame], 100, 100, 0, 4, 4)
end
```

## Collision

A **box** is a table with `x` and `y` (its top-left corner) and `w` and `h` (or `width` and `height`; missing dimensions default to `0`), such as `{ x = 10, y = 20, w = 16, h = 16 }`.

### cupid.overlaps(a, b)

Returns `true` if boxes `a` and `b` overlap strictly (touching edges return `false`). Returns `false` if either argument is `nil` or `a == b`, so you can check one box against a whole list safely:

```lua
for _, coin in ipairs(coins) do
  if cupid.overlaps(player, coin) then
    coin.taken = true
  end
end
```

### cupid.pointInside(box, x, y)

Returns `true` if the point `(x, y)` lies inside `box` (`x >= box.x`, `x < box.x + w`, `y >= box.y`, `y < box.y + h`).

```lua
function love.mousepressed(x, y, button)
  if button == 1 and cupid.pointInside(playButton, x, y) then
    startGame()
  end
end
```

### cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)

Same strict overlap check as `cupid.overlaps`, using numbers (top-left corner, width, height) instead of box tables.

### cupid.circlesOverlap(ax, ay, ar, bx, by, br)

Returns `true` if two circles overlap strictly (`distance < ar + br`), where `x` and `y` are center coordinates and `r` is radius.

```lua
if cupid.circlesOverlap(ball.x, ball.y, 8, enemy.x, enemy.y, 12) then
  lives = lives - 1
end
```

### cupid.move(box, dx, dy, solids)

Moves `box` by `dx` across and `dy` down, updating `box.x` and `box.y`, while stopping and sliding against the solid boxes in `solids` (optional list; defaults to `{}`).

Returns a collision table:

- `left`, `right`, `up`, `down`: `true` if a solid stopped `box` on that side (`down` is `true` while standing on a floor or ledge)
- `solids`: list of the distinct solids touched during this call

Platformer example:

```lua
local cupid = require("cupid")

local walls = {
  { x = 0, y = 560, w = 800, h = 40 },
  { x = 300, y = 430, w = 200, h = 20 },
}
local player = { x = 100, y = 100, w = 32, h = 32, vy = 0 }

function love.update(dt)
  cupid.update(dt)
  player.vy = player.vy + 900 * dt
  local dx = cupid.input.axis("left", "right") * 200 * dt
  local hit = cupid.move(player, dx, player.vy * dt, walls)
  if hit.down or hit.up then
    player.vy = 0
  end
  if hit.down and cupid.input.pressed("jump") then
    player.vy = -450
  end
end

function love.draw()
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end
  love.graphics.rectangle("line", player.x, player.y, player.w, player.h)
end
```

In a top-down game, pass `dx` and `dy` directly without gravity: `cupid.move(player, dx, dy, walls)`.

Behavior notes:

- Moves in substeps no larger than half the smallest box dimension (minimum `0.5` px), sliding `x` then `y` per substep, so fast boxes don't skip through thin solids.
- Ignores `box` itself if it is in `solids`, and ignores any solid `box` already overlaps at the start of a slide so an overlapping box can move out.
- Works with axis-aligned boxes only (no circles or slopes).
- Does not move the solids it hits. To push a crate, check `hit.solids` and move it yourself.

## Input

Binds named actions to keyboard keys, mouse buttons, and gamepad buttons so one check handles all of them. Call `cupid.update(dt)` (or `cupid.input.update()`) once per frame.

Built-in actions:

- `"left"`: left arrow, [[A]], gamepad d-pad left
- `"right"`: right arrow, [[D]], gamepad d-pad right
- `"up"`: up arrow, [[W]], gamepad d-pad up
- `"down"`: down arrow, [[S]], gamepad d-pad down
- `"jump"`: [[Space]], gamepad A button

### cupid.input.bind(name, keys)

Sets the bindings for `name`, replacing any previous bindings. `keys` can be a list of strings or a single string:

- LÖVE key names: `"space"`, `"left"`, `"return"`, `"escape"`, `"a"`, `"1"`, `"f1"`, etc.
- Mouse buttons: `"mouse:1"` (left), `"mouse:2"` (right), `"mouse:3"` (middle), or any button number
- Gamepad buttons: `"pad:a"`, `"pad:b"`, `"pad:x"`, `"pad:y"`, `"pad:start"`, `"pad:back"`, `"pad:guide"`, `"pad:leftshoulder"`, `"pad:rightshoulder"`, `"pad:leftstick"`, `"pad:rightstick"`, `"pad:dpup"`, `"pad:dpdown"`, `"pad:dpleft"`, `"pad:dpright"`

```lua
function love.load()
  cupid.input.bind("shoot", { "z", "mouse:1", "pad:x" })
  cupid.input.bind("jump", { "space", "up", "w", "pad:a" })
  cupid.input.bind("pause", "escape")
end
```

Passing an unknown key or button name (such as `"spacebar"`) raises a Lua error.

### cupid.input.down(name)

Returns `true` while any binding for `name` is held. Raises a Lua error if `name` has not been bound.

### cupid.input.pressed(name)

Returns `true` only on the frame the action begins, including quick taps that start and end between two frames. Raises a Lua error if `name` has not been bound.

### cupid.input.released(name)

Returns `true` only on the frame the action stops (including quick taps between frames). Raises a Lua error if `name` has not been bound.

```lua
function love.load()
  cupid.input.bind("shoot", { "z", "mouse:1" })
end

function love.update(dt)
  cupid.update(dt)
  if cupid.input.pressed("shoot") then charge = 0 end
  if cupid.input.down("shoot") then charge = charge + dt end
  if cupid.input.released("shoot") then fire(charge) end
end
```

### cupid.input.axis(negative, positive)

Returns `-1` when only `negative` is down, `1` when only `positive` is down, and `0` when both or neither are down.

```lua
player.x = player.x + cupid.input.axis("left", "right") * player.speed * dt
```

### cupid.input.actions

Table mapping each bound action name to its list of binding strings, such as `{ jump = { "space", "pad:a" } }`. Use `cupid.input.bind` to change bindings.

## Tweens and timers

Tweens change numbers smoothly over time; timers call functions later. Both run inside `cupid.update(dt)`.

### cupid.tween(target, seconds, goal, easing, onDone)

Changes numeric fields on `target` smoothly to the values in `goal` over `seconds` (clamped to `0` or more). `easing` (optional, defaults to `"linear"`) is a name from `cupid.ease` or a function taking a progress value from `0` to `1`. `onDone` (optional) is called as `onDone(target)` when the tween finishes.

```lua
menu.x = -300
cupid.tween(menu, 0.5, { x = 40 }, "outQuad")

cupid.tween(message, 1, { alpha = 0 }, "linear", function()
  message.visible = false
end)
```

Every key in `goal` must be a number in both `target` and `goal`, or `cupid.tween` raises a Lua error. Unknown easing names also raise a Lua error. Starting a new tween on the same `target` and key takes over that key from any earlier active tween.

Returns a handle; call `handle:cancel()` to stop the tween in place.

### cupid.ease

Easing curves for `cupid.tween`. `in` starts slowly, `out` ends slowly, and `inOut` does both:

- `"linear"`: constant speed (default)
- `"inQuad"`, `"outQuad"`, `"inOutQuad"`: mild curve
- `"inCubic"`, `"outCubic"`, `"inOutCubic"`: steeper curve
- `"inSine"`, `"outSine"`, `"inOutSine"`: gentlest curve
- `"inBack"`, `"outBack"`: overshoots slightly before settling
- `"outElastic"`: wobbles around the goal like a spring
- `"outBounce"`: bounces at the end

Each easing is also callable as a function taking `t` from `0` to `1`, such as `cupid.ease.outBounce(0.5)`.

### cupid.after(seconds, fn)

Calls `fn()` once after `seconds`. Returns a handle.

```lua
cupid.after(3, function()
  message = nil
end)
```

### cupid.every(seconds, fn, count)

Calls `fn()` every `seconds`. Stops if `fn()` returns `false`, after `count` calls (when `count` is given), or when canceled. Returns a handle.

```lua
cupid.every(2, spawnEnemy)

local count = 3
cupid.every(1, function()
  count = count - 1
end, 3)
```

### cupid.cancel(handle)

Stops a tween or timer, identical to `handle:cancel()`. Safe to call with `nil`.

```lua
local blink = cupid.every(0.2, function() visible = not visible end)
-- later:
cupid.cancel(blink)
visible = true
```

## Every frame

### cupid.update(dt)

Calls `cupid.input.update()` and advances active tweens and timers by `dt`. Call once per frame at the top of `love.update`:

```lua
function love.update(dt)
  cupid.update(dt)
end
```

Skip it if you don't use input actions, tweens, or timers.

## Other functions

### cupid.json.decode(text)

Parses JSON text into Lua values: objects become string-keyed tables, arrays become lists, and `null` becomes `nil`. Returns `nil, errorMessage` if the input isn't valid JSON or has trailing text.

```lua
local data, err = cupid.json.decode('{"name": "Bea", "scores": [3, 1, 2]}')
if data then
  print(data.name, data.scores[1])
else
  print("Decode error: " .. err)
end
```

### cupid.keypressed(key), cupid.mousepressed(x, y, button), cupid.gamepadpressed(joystick, button)

`cupid.lua` hooks these into `love.handlers` automatically when required, running before your own `love.keypressed` and related callbacks. Only call them directly if you replace `love.run` without using `love.handlers`, so `cupid.input.pressed` still catches quick taps.

### cupid.input.update()

Updates input action states for the current frame. `cupid.update(dt)` already calls it; call it directly only if you want input updates without advancing tweens and timers.

### cupid.version

Library version string: `"1.1"`.
