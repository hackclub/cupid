# cupid.lua

`cupid.lua` is our LÖVE helper library! It's a small Lua file automatically part of every Cupid project that helps you simplify lots of tedious tasks like collision, sprite loading, input, tweening, and data saving!

To use it, import it at the top of your main Lua file (i.e. `main.lua`):

```lua
local cupid = require("cupid")
```

Importing the file lets you use it within your project however you like!

If you plan on using `cupid.lua`'s input, tween, or timer functionality, you need to add the code `cupid.update(dt)` to the top of your `love.update` loop, like so:

```lua
function love.update(dt)
  cupid.update(dt)
  -- the rest of your game
end
```

## Example

Imagine a square that you move with the arrow keys or a gamepad. Pressing space would make it jump to a random spot, smoothly, and the position is saved across sessions (meaning you can leave the game and come back and it'll still be there!)

```lua
local cupid = require("cupid")

local box = { x = 100, y = 100, w = 40, h = 40 }

function love.load()
  -- Loads from the "x" and "y" entries in save data. If those do not exist, then use 100 as a default value
  box.x = cupid.load("x", 100)
  box.y = cupid.load("y", 100)
end

function love.update(dt)
  cupid.update(dt)

  -- Uses cupid.input.axis to get a value of -1 for the "left" input and +1 for the "right" input
  box.x = box.x + cupid.input.axis("left", "right") * 200 * dt
  -- Uses cupid.input.axis to get a value of -1 for the "up" input and +1 for the "down" input
  box.y = box.y + cupid.input.axis("up", "down") * 200 * dt
  
  if cupid.input.pressed("jump") then
    local goal = { x = love.math.random(0, 700), y = love.math.random(0, 500) }
    -- When it lands, remember where.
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

On Cupid, a game can't keep files: anything that it writes with `love.filesystem` is gone when it stops. To keep a value for the next time the game runs, like a best score or which levels you've beaten, use `cupid.save` and `cupid.load`.

### cupid.save(name, value)

Keeps `value` under `name`. Saving `nil` forgets it.

```lua
cupid.save("best", 120)
cupid.save("settings", { music = true, volume = 0.8 })
cupid.save("best", nil) -- forgets the best score
```

- `name` is 1 to 32 letters, digits, `-` and `_`.
- `value` is `true`, `false`, a number, text, or a table of those: a list (`{ 3, 1, 2 }`) or a table with text keys (`{ x = 10, name = "Bea" }`). Tables can hold tables, 16 deep at most.
- All of a game's saves together get 4 KB (`cupid.SAVE_LIMIT`, 4096 bytes), counted as the JSON text that they're kept as.

The limits are small on purpose: keep what matters, not everything. When a save breaks a rule, `cupid.save` stops the game with an error that says which rule, so that you find out while you make the game. Nothing is saved then.

### cupid.load(name, default)

Gives back the value saved under `name`. If there isn't one, it gives `default`, or `nil` if you leave `default` out.

```lua
local best = cupid.load("best", 0)
local settings = cupid.load("settings", { music = true, volume = 1 })
```

### cupid.saveSize()

How many bytes all of the game's saves take now, out of `cupid.SAVE_LIMIT`.

```lua
print(("Saves: %d of %d bytes"):format(cupid.saveSize(), cupid.SAVE_LIMIT))
```

### cupid.SAVE_LIMIT

4096: how many bytes all of a game's saves can take together. It's there to read: Cupid keeps at most 4 KB of saves for a game, whatever it says.

### Where saves go

On Cupid, saves stay in the browser of whoever plays: on your game's page, and in the editor for each project. Someone who plays in another browser starts fresh. In desktop LÖVE, they go to `cupid-save.json` in the game's save folder.

## Sprites

### cupid.sprite(path)

Loads an image from the sprite editor, with its animation: the editor keeps the number of frames and their speed inside the PNG. It gives a table:

- `image`: the image, with its frames side by side
- `quads`: one quad for each frame, `quads[1]` to `quads[frames]`
- `frames`: how many frames there are (1 for a still image)
- `fps`: how many frames a second to play, as set in the sprite editor
- `width`, `height`: the size of one frame

It gives `nil` if the image can't be loaded (and prints why in the console). Loading the same path again gives the same table, so you can call it where it's handy. It sets the image's filter to `"nearest"`, which keeps pixel art sharp when you draw it bigger.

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

`% hero.frames` starts the animation over after its last frame, and `+ 1` is there because lists in Lua start at 1.

## Collision

These check if two things touch. A **box** is a table with `x` and `y` (its top left corner) and `w` and `h` (or `width` and `height`), like `{ x = 10, y = 20, w = 16, h = 16 }`.

### cupid.overlaps(a, b)

`true` if boxes `a` and `b` overlap. A box doesn't overlap itself, and `nil` doesn't overlap anything, so you can check one thing against a whole list:

```lua
for _, coin in ipairs(coins) do
  if cupid.overlaps(player, coin) then
    coin.taken = true
  end
end
```

### cupid.pointInside(box, x, y)

`true` if the point `x`, `y` is inside the box: the mouse on a button, say.

```lua
function love.mousepressed(x, y, button)
  if button == 1 and cupid.pointInside(playButton, x, y) then
    startGame()
  end
end
```

### cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)

The same as `cupid.overlaps`, with numbers instead of tables: two rectangles, each with its top left corner, width and height.

### cupid.circlesOverlap(ax, ay, ar, bx, by, br)

`true` if two circles overlap. `x` and `y` are their middles and `r` their radiuses. Circles suit round things, and things that turn.

```lua
if cupid.circlesOverlap(ball.x, ball.y, 8, enemy.x, enemy.y, 12) then
  lives = lives - 1
end
```

### cupid.move(box, dx, dy, solids)

Moves `box` by `dx` across and `dy` down, and stops it at the boxes in the list `solids`: walls, floors, platforms. Moving straight into a wall stops the box against it; moving into it at an angle slides the box along it. Other engines call this "move and slide".

It changes `box.x` and `box.y`, and gives back what the box bumped into:

- `left`, `right`, `up`, `down`: `true` if a solid stopped the box on that side. `down` means that it's standing on something.
- `solids`: a list of the solids that it touched.

A platformer: gravity pulls the player down, the floor and ledges hold them up, and they can only jump while they're standing on something.

```lua
local cupid = require("cupid")

local walls = {
  { x = 0, y = 560, w = 800, h = 40 },   -- the floor
  { x = 300, y = 430, w = 200, h = 20 }, -- a ledge
}
local player = { x = 100, y = 100, w = 32, h = 32, vy = 0 }

function love.update(dt)
  cupid.update(dt)
  player.vy = player.vy + 900 * dt -- gravity
  local dx = cupid.input.axis("left", "right") * 200 * dt
  local hit = cupid.move(player, dx, player.vy * dt, walls)
  if hit.down or hit.up then
    player.vy = 0 -- landed, or bumped a ceiling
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

In a top-down game, it's the same without gravity: `cupid.move(player, dx, dy, walls)`.

A few things to know:

- It moves across first, then up and down, in small steps, so that a fast box can't skip through a thin wall.
- A solid that the box already overlaps doesn't stop it, so a box that starts inside a wall can walk out.
- It works with boxes, not circles or slopes.
- It doesn't push the solids that it bumps into. To push a crate, check if `hit.solids` has the crate, and move the crate too.

## Input

Instead of checking keys one by one, give each action in your game a name and the keys and buttons that do it. Then the same code works with a keyboard, a mouse and a gamepad, and players can use whichever keys they find natural.

These actions are there from the start:

- `"left"`: the left arrow, [[A]], and left on a gamepad's d-pad
- `"right"`: the right arrow, [[D]], and right on the d-pad
- `"up"`: the up arrow, [[W]], and up on the d-pad
- `"down"`: the down arrow, [[S]], and down on the d-pad
- `"jump"`: [[Space]], and the A button on a gamepad

Call `cupid.update(dt)` in `love.update` for any of this to work.

### cupid.input.bind(name, keys)

Gives the action `name` its keys and buttons, and replaces any that it had. `keys` is a list, or one name on its own:

- a key, by LÖVE's name for it: `"space"`, `"left"`, `"return"`, `"escape"`, `"a"`, `"1"`
- a mouse button: `"mouse:1"` (left), `"mouse:2"` (right), `"mouse:3"` (middle)
- a gamepad button: `"pad:a"`, `"pad:b"`, `"pad:x"`, `"pad:y"`, `"pad:start"`, `"pad:back"`, `"pad:guide"`, `"pad:leftshoulder"`, `"pad:rightshoulder"`, `"pad:leftstick"`, `"pad:rightstick"` (pressing a stick in), `"pad:dpup"`, `"pad:dpdown"`, `"pad:dpleft"` and `"pad:dpright"`

```lua
function love.load()
  cupid.input.bind("shoot", { "z", "mouse:1", "pad:x" })
  cupid.input.bind("jump", { "space", "up", "w", "pad:a" })
  cupid.input.bind("pause", "escape")
end
```

A name that LÖVE doesn't know (like `"spacebar"`) stops the game with an error that says so.

### cupid.input.down(name)

`true` while the action is held down: for walking, aiming, or charging up.

### cupid.input.pressed(name)

`true` only in the frame when the action starts: for jumping, shooting once, or picking a menu item. A tap so quick that it starts and ends between two frames still counts.

### cupid.input.released(name)

`true` only in the frame when the action stops.

Together, they can charge up a shot while you hold the button:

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

`-1`, `0` or `1`: `-1` while only the first action is down, `1` while only the second is, and `0` while both or neither are. It makes moving one line:

```lua
player.x = player.x + cupid.input.axis("left", "right") * player.speed * dt
```

### cupid.input.actions

The actions and their keys, like `{ jump = { "space", "pad:a" }, … }`, for a settings screen that shows them. Change them with `cupid.input.bind`.

## Tweens and timers

A **tween** changes numbers smoothly over time: a menu that slides in, a coin that grows when you pick it up, a door that opens. Timers call a function later. Both run in `cupid.update(dt)`.

### cupid.tween(target, seconds, goal, easing, onDone)

Changes the numbers in the table `target` to the ones in `goal`, over `seconds`. `easing` (optional) is how the change speeds up and slows down: a name from the list below, or a function. `onDone` (optional) is called with `target` when it ends.

```lua
-- Slide the menu in from the left, slowing down at the end.
menu.x = -300
cupid.tween(menu, 0.5, { x = 40 }, "outQuad")

-- Fade a message out, then remove it.
cupid.tween(message, 1, { alpha = 0 }, "linear", function()
  message.visible = false
end)
```

Only numbers can tween, and they have to be numbers in both tables. A new tween on the same number of the same table replaces the old one, so you can start one again before the last one ends.

It gives a handle: `handle:cancel()` stops the tween where it is.

### Easings: cupid.ease

The easings' names, for `cupid.tween`. **in** starts slowly, **out** ends slowly, and **inOut** does both.

- `"linear"`: the same speed all the way (what you get if you leave it out)
- `"inQuad"`, `"outQuad"`, `"inOutQuad"`: gentle
- `"inCubic"`, `"outCubic"`, `"inOutCubic"`: a little stronger
- `"inSine"`, `"outSine"`, `"inOutSine"`: the gentlest
- `"inBack"`, `"outBack"`: goes a little past the goal, then back (good for things that pop in)
- `"outElastic"`: wobbles around the goal like a spring
- `"outBounce"`: bounces at the end, like a ball landing

They're in `cupid.ease` too, as functions that take a time from 0 to 1 and give how far along the tween is. You can use them yourself: `cupid.ease.outBounce(0.5)`.

### cupid.after(seconds, fn)

Calls `fn` once, after `seconds`.

```lua
cupid.after(3, function()
  message = nil
end)
```

### cupid.every(seconds, fn, count)

Calls `fn` again and again, every `seconds`. It stops when `fn` returns `false`, after `count` times if you give a count, or when you cancel it.

```lua
-- A new enemy every 2 seconds.
cupid.every(2, spawnEnemy)

-- Count down from 3.
local count = 3
cupid.every(1, function()
  count = count - 1
end, 3)
```

### cupid.cancel(handle)

Stops a tween or a timer, like `handle:cancel()`. It does nothing if `handle` is `nil`, so you can cancel something that might not have started.

```lua
local blink = cupid.every(0.2, function() visible = not visible end)
-- later:
cupid.cancel(blink)
visible = true
```

## Every frame

### cupid.update(dt)

Reads the input and runs the tweens and timers. Call it once a frame, at the top of `love.update`:

```lua
function love.update(dt)
  cupid.update(dt)
end
```

If you don't use input, tweens or timers, you don't need it.

## Other things

### cupid.json.decode(text)

Turns JSON text into Lua values: objects become tables with text keys, arrays become lists. It gives `nil` and a message if the text isn't valid JSON.

```lua
local data, problem = cupid.json.decode('{"name": "Bea", "scores": [3, 1, 2]}')
if data then
  print(data.name, data.scores[1])
else
  print("Couldn't read it: " .. problem)
end
```

### cupid.keypressed(key), cupid.mousepressed(x, y, button), cupid.gamepadpressed(joystick, button)

You don't need these in most games: `cupid.lua` sees key, mouse and gamepad presses by itself, before your `love.keypressed` runs. If your game has its own `love.run` and doesn't use `love.handlers`, call them from your event loop so that `cupid.input.pressed` catches quick taps.

### cupid.input.update()

Reads the input. `cupid.update(dt)` calls it for you; call it yourself only if you run tweens and timers without `cupid.update`.

### cupid.version

The library's version, as text: `"1.1"`.
