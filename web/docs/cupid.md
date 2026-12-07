# cupid.lua

`cupid.lua` is Cupid's built-in helper library for [LÖVE](https://love2d.org/). It provides functions for common game tasks: saving data between runs, loading animated sprites from the sprite editor, checking collisions and moving against walls, reading keyboard and gamepad input by action name, and running tweens and timers.

The editor bundles `cupid.lua` automatically when you run or export a project, or post a devlog, so it does not appear in your file tree. If you add your own `cupid.lua` (or `cupid/init.lua`) to a project, the editor uses your copy instead. To run a project in desktop LÖVE, download [cupid.lua](/docs/cupid.lua) and place it next to `main.lua`.

## Setup

Require the library at the top of `main.lua`:

```lua
local cupid = require("cupid")
```

If your game uses input actions, tweens, or timers, call `cupid.update(dt)` once per frame at the top of `love.update`:

```lua
function love.update(dt)
  cupid.update(dt)
  -- update your game here
end
```

> **Note:** If you only use saving, sprites, or collision functions, you do not need to call `cupid.update(dt)`.

## Example

This example moves a rectangle with the arrow keys or [[W]] [[A]] [[S]] [[D]]. Pressing [[Space]] smoothly bounces the rectangle to a random position and saves its new coordinates so it starts in the same place next time:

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

Use `cupid.save` and `cupid.load` to keep small pieces of data (such as high scores, unlocked levels, or settings) between sessions.

> **Note:** On Cupid, files written with `love.filesystem` are cleared when the game stops. Always use `cupid.save` and `cupid.load` for data that should persist.

### cupid.save(name, value)

Stores `value` under the key `name`. Pass `nil` as `value` to delete a saved entry.

```lua
cupid.save("best", 120)
cupid.save("settings", { music = true, volume = 0.8 })
cupid.save("best", nil) -- deletes the saved value
```

Rules for saved data:

- `name` must be a string of 1 to 32 ASCII letters, digits, `-`, or `_`.
- `value` must be a `boolean`, a finite `number` (not `NaN` or infinity), a UTF-8 `string`, or a `table` containing those types.
- A table must be either a list with keys `1..n` and no `nil` gaps, or a table with string keys. You cannot mix list items and string keys in the same table. Tables can be nested up to 16 levels deep.
- All saved entries for a game share a 4 KB limit (`cupid.SAVE_LIMIT`, or `4096` bytes), measured as the stored JSON text.

If a call breaks any of these rules, `cupid.save` raises a Lua error naming the rule and leaves existing save data unchanged.

### cupid.load(name, default)

Returns the value stored under `name`. If nothing is saved under `name`, this returns `default` (or `nil` if you omit `default`). Raises a Lua error if `name` is not a valid save name.

```lua
local best = cupid.load("best", 0)
local settings = cupid.load("settings", { music = true, volume = 1 })
```

### cupid.saveSize()

Returns how many bytes all current saves occupy as JSON text, out of `cupid.SAVE_LIMIT`. An empty save uses `2` bytes (for `{}`).

```lua
print(("Saves: %d of %d bytes"):format(cupid.saveSize(), cupid.SAVE_LIMIT))
```

### cupid.SAVE_LIMIT

The maximum combined size of all saves for a game, in bytes (`4096`). Treat this field as read-only; Cupid always enforces the 4 KB cap.

### Where saves go

On Cupid, saves are stored in the player's browser. Each published game page and each editor project keeps its own separate save data. When running in desktop LÖVE, saves are written to `cupid-save.json` in LÖVE's save directory.

## Sprites

The sprite editor exports animations as horizontal sprite strips with frame count and playback speed stored inside the PNG. `cupid.sprite` reads that metadata and builds the LÖVE quads for you.

### cupid.sprite(path)

Loads a PNG image at `path` and reads any animation metadata (`frames` and `fps`) saved by the sprite editor. This also sets the image filter to `"nearest"` so pixel art stays sharp when scaled up.

Returns a table with these fields:

- `image`: the LÖVE `Image` containing all frames side by side
- `quads`: a list of LÖVE `Quad` objects, from `quads[1]` through `quads[frames]`
- `frames`: the number of animation frames (`1` for a still image, or if the image width is not divisible by the frame count)
- `fps`: the playback speed in frames per second (`8` by default if none is stored in the PNG)
- `width`, `height`: the width and height of a single frame in pixels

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

> **Note:** Loaded sprites are cached by `path`, so calling `cupid.sprite` with the same path again returns the same table. If the image cannot be loaded, `cupid.sprite` prints an error message to the console and returns `nil`.

## Collision

These functions test overlaps between boxes, points, and circles, and handle sliding movement against solid walls.

In `cupid.lua`, a **box** is any table with `x` and `y` for its top-left corner, plus `w` and `h` (or `width` and `height`) for its size. For example: `{ x = 10, y = 20, w = 16, h = 16 }`. Missing size fields default to `0`.

### cupid.overlaps(a, b)

Returns `true` if boxes `a` and `b` overlap. Boxes whose edges only touch return `false`.

This returns `false` if either argument is `nil` or if `a == b`, which makes it safe to check one object against a list that contains itself:

```lua
for _, coin in ipairs(coins) do
  if cupid.overlaps(player, coin) then
    coin.taken = true
  end
end
```

### cupid.pointInside(box, x, y)

Returns `true` if the point `(x, y)` lies inside `box` (`x >= box.x`, `x < box.x + w`, `y >= box.y`, and `y < box.y + h`). Useful for checking mouse clicks against buttons or UI panels:

```lua
function love.mousepressed(x, y, button)
  if button == 1 and cupid.pointInside(playButton, x, y) then
    startGame()
  end
end
```

### cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)

Returns `true` if two rectangles overlap, using raw numbers instead of box tables. Each rectangle is given by its top-left corner (`x`, `y`), width (`w`), and height (`h`). Touching edges return `false`.

### cupid.circlesOverlap(ax, ay, ar, bx, by, br)

Returns `true` if two circles overlap (`distance < ar + br`). Pass each circle's center coordinates (`x`, `y`) and radius (`r`). Touching edges return `false`.

```lua
if cupid.circlesOverlap(ball.x, ball.y, 8, enemy.x, enemy.y, 12) then
  lives = lives - 1
end
```

### cupid.move(box, dx, dy, solids)

Moves `box` by `dx` pixels horizontally and `dy` pixels vertically, updating `box.x` and `box.y`. If `box` meets any box in `solids`, it stops flush against that surface and slides along the other axis. `solids` is an optional list of box tables (defaults to `{}`).

Returns a collision table describing what `box` hit during the move:

- `left`, `right`, `up`, `down`: booleans set to `true` when a solid stopped `box` on that side (for example, `hit.down` is `true` while standing on a floor)
- `solids`: a list of the distinct solid tables touched during this call

Platformer example with gravity and jumping:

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

For a top-down game without gravity, pass `dx` and `dy` directly: `cupid.move(player, dx, dy, walls)`.

How `cupid.move` resolves collisions:

- Movement is split into substeps no larger than half the smallest box dimension (at least `0.5` pixels), sliding horizontally and then vertically on each substep. This keeps fast objects from passing through thin walls.
- If `box` is inside `solids`, it is ignored. Any solid that `box` already overlaps at the start of a slide is also ignored so an overlapping box can move back out.
- Only axis-aligned rectangles are supported (not circles or slopes).
- `cupid.move` never moves the boxes inside `solids`. To push a crate, check `hit.solids` and move the crate yourself.

## Input

`cupid.input` lets you bind named actions (like `"jump"` or `"shoot"`) to keyboard keys, mouse buttons, and gamepad buttons so one check handles every control scheme. Call `cupid.update(dt)` (or `cupid.input.update()`) once per frame to keep action states up to date.

These five actions are bound automatically when you require `cupid`:

- `"left"`: left arrow, [[A]], gamepad d-pad left
- `"right"`: right arrow, [[D]], gamepad d-pad right
- `"up"`: up arrow, [[W]], gamepad d-pad up
- `"down"`: down arrow, [[S]], gamepad d-pad down
- `"jump"`: [[Space]], gamepad A button

### cupid.input.bind(name, keys)

Assigns `keys` to the action `name`, replacing any previous bindings for that action. `keys` can be a list of binding strings or a single string:

- Keyboard keys (LÖVE key names): `"space"`, `"left"`, `"return"`, `"escape"`, `"a"`, `"1"`, `"f1"`, and so on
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

Returns `true` on every frame while any key or button bound to `name` is held down. Raises a Lua error if `name` has not been bound.

### cupid.input.pressed(name)

Returns `true` only on the frame the player begins pressing `name`. Use this for code that should run once per press (such as jumping or opening a menu) rather than every frame while the key is held. Raises a Lua error if `name` has not been bound.

> **Note:** A quick tap that starts and ends between two frames still returns `true`, so fast button presses are not missed.

### cupid.input.released(name)

Returns `true` only on the frame the player releases `name` (including quick taps that finish between frames). Raises a Lua error if `name` has not been bound.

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

Combines two opposing actions into a single direction number. Returns `-1` when only `negative` is held, `1` when only `positive` is held, and `0` when both or neither are held.

```lua
player.x = player.x + cupid.input.axis("left", "right") * player.speed * dt
```

### cupid.input.actions

A table mapping each bound action name to its list of binding strings, such as `{ jump = { "space", "pad:a" } }`. Use `cupid.input.bind` to add or change bindings instead of editing this table directly.

## Tweens and timers

Tweens animate numeric fields on a table smoothly over time, and timers run functions after a delay or on a repeat interval. Both advance when you call `cupid.update(dt)`.

### cupid.tween(target, seconds, goal, easing, onDone)

Smoothly animates numeric fields on `target` toward the values in `goal` over `seconds` (negative durations are clamped to `0`).

- `easing` (optional): an easing name from `cupid.ease`, or a custom function that takes a progress value from `0` to `1`. Defaults to `"linear"`.
- `onDone` (optional): a function called as `onDone(target)` when the tween finishes.

```lua
menu.x = -300
cupid.tween(menu, 0.5, { x = 40 }, "outQuad")

cupid.tween(message, 1, { alpha = 0 }, "linear", function()
  message.visible = false
end)
```

Every key in `goal` must hold a number in both `target` and `goal`, or `cupid.tween` raises a Lua error. Passing an unknown easing name also raises an error. Starting a new tween on the same `target` and key replaces any active tween on that key.

Returns a handle object. Call `handle:cancel()` to stop the tween immediately at its current values.

### cupid.ease

Easing curves used by `cupid.tween`. `in` curves start slowly, `out` curves slow down at the end, and `inOut` curves ease at both ends:

- `"linear"`: constant speed (default)
- `"inQuad"`, `"outQuad"`, `"inOutQuad"`: mild curve
- `"inCubic"`, `"outCubic"`, `"inOutCubic"`: steeper curve
- `"inSine"`, `"outSine"`, `"inOutSine"`: gentle curve
- `"inBack"`, `"outBack"`: overshoots slightly before settling
- `"outElastic"`: springs back and forth around the target value
- `"outBounce"`: bounces at the end

You can also call any easing curve directly as a function taking `t` from `0` to `1`, such as `cupid.ease.outBounce(0.5)`.

### cupid.after(seconds, fn)

Waits `seconds`, then calls `fn()` once. Returns a handle you can cancel with `handle:cancel()`.

```lua
cupid.after(3, function()
  message = nil
end)
```

### cupid.every(seconds, fn, count)

Calls `fn()` repeatedly every `seconds`. Stops when `fn()` returns `false`, after `count` calls (if you pass `count`), or when canceled. Returns a handle.

```lua
cupid.every(2, spawnEnemy)

local count = 3
cupid.every(1, function()
  count = count - 1
end, 3)
```

### cupid.cancel(handle)

Stops a tween or timer. Works the same as calling `handle:cancel()`, and safely does nothing if `handle` is `nil`.

```lua
local blink = cupid.every(0.2, function() visible = not visible end)
-- later:
cupid.cancel(blink)
visible = true
```

## Every frame

### cupid.update(dt)

Updates input action states (`cupid.input.update()`) and advances all active tweens and timers by `dt` seconds. Call this once per frame at the top of `love.update`:

```lua
function love.update(dt)
  cupid.update(dt)
end
```

You can omit this call if your game does not use input actions, tweens, or timers.

## Other functions

### cupid.json.decode(text)

Parses a JSON string into Lua values. JSON objects become string-keyed tables, JSON arrays become lists, and `null` becomes `nil`. Returns `nil, errorMessage` if the input is not valid JSON or contains extra text after the value.

```lua
local data, err = cupid.json.decode('{"name": "Bea", "scores": [3, 1, 2]}')
if data then
  print(data.name, data.scores[1])
else
  print("Decode error: " .. err)
end
```

### cupid.keypressed(key), cupid.mousepressed(x, y, button), cupid.gamepadpressed(joystick, button)

When you require `cupid`, it hooks these functions into `love.handlers` automatically so they run before your own `love.keypressed`, `love.mousepressed`, and `love.gamepadpressed` callbacks.

> **Note:** You only need to call these directly if you write a custom `love.run` loop that bypasses `love.handlers`, so `cupid.input.pressed` still detects quick taps.

### cupid.input.update()

Refreshes input action states for the current frame. `cupid.update(dt)` already calls this for you; call it directly only if you want to update input without advancing tweens and timers.

### cupid.version

The version string for this copy of `cupid.lua`: `"1.1"`.
