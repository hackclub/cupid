# Make your first game

Build **Coin Chase** from a blank project. You move around a walled room to collect spinning coins while avoiding slimes that bounce off the walls.

![Coin Chase: a pink square, a coin, and two slimes in a room with walls](images/finished.png)

Every step ends with a runnable game. The editor saves your project in this browser, so you can stop after any step and pick up later.

## Before you start

You don't need any coding experience. Open the [editor](/editor/) in another tab if it isn't open already, and type the code yourself instead of copying it. At the end of each step, you can open the checkpoint to compare your `main.lua` against the full file.

- Press [[F5]] (or click **Run**) to save and run the game on the right. Click the game screen before pressing keys in it.
- The **console** below the game prints errors and anything you pass to `print`. Error lines name the file and line number, such as `main.lua:12`.
- Lines starting with `--` are comments. Lua ignores them.

## Step 1: Draw a square

If you opened this guide from the editor, your blank Coin Chase project is already open. Otherwise, open the editor:

- On the **Make a game** screen, choose **Blank game**, name it Coin Chase, and click **Start**.
- If the editor opens an existing project instead, click its name in the top bar, choose **Blank** under **New project**, name it Coin Chase, and click **Create**.

A blank project has two files. `conf.lua` configures the window before the game starts. Replace its contents with:

```lua conf.lua
function love.conf(t)
  t.window.title = "Coin Chase"
  t.window.width = 800
  t.window.height = 600
end
```

`main.lua` holds the game code. Delete the starter code in it and type:

```lua
-- Coin Chase
-- Collect the coins, and keep away from the slimes.
```

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The player: a pink square, for now.
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.rectangle("fill", 384, 284, 32, 32)
end
```

LÖVE calls `love.draw` roughly 60 times a second to paint each frame. Press [[F5]] to see a purple floor with a pink square in the center.

![A pink square in the center of a purple screen](images/step-01.png)

Screen positions are measured in pixels from the top-left corner: `x` increases to the right and `y` increases downward. `rectangle` takes the top-left corner, width, and height. In an 800 by 600 window, a 32-pixel square at `(384, 284)` lands in the center (half of 800 minus half of 32).

Colors use three numbers from `0` to `1` for red, green, and blue. `setColor(1, 0.36, 0.6)` mixes full red, a little green, and some blue into pink. A color stays active until the next `setColor` call.

> **Try it:** Make the square yellow (high red and green, zero blue), then make it bigger. Put the numbers back before continuing.

::: checkpoint

## Step 2: Move the square

To move the square, store its position in numbers that can change. Put this line under the top comment in `main.lua`:

```lua
local player = { x = 384, y = 284, w = 32, h = 32, speed = 200 }
```

`local` creates a **variable**, a name holding a value. `player` is a **table**, which groups named values together: position (`x`, `y`), size (`w`, `h`), and movement speed in pixels per second (`speed`).

LÖVE calls `love.update(dt)` before every `love.draw`. Add it between `player` and `love.draw`:

```lua
function love.update(dt)
  -- How far to move in this update: nothing, unless a key is held.
  local dx, dy = 0, 0
  if love.keyboard.isDown("left") then dx = -player.speed * dt end
  if love.keyboard.isDown("right") then dx = player.speed * dt end
  if love.keyboard.isDown("up") then dy = -player.speed * dt end
  if love.keyboard.isDown("down") then dy = player.speed * dt end

  player.x = player.x + dx
  player.y = player.y + dy
end
```

`dt` is the time since the last update in seconds (about `0.016`). Multiplying `speed * dt` moves the square at `speed` pixels per second regardless of frame rate. `dx` and `dy` hold how far to move this frame; each `if` changes one while its arrow key is held, with negative values going left or up.

Update `love.draw` so it uses `player`'s coordinates and size:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The player: a pink square, for now.
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.rectangle("fill", player.x, player.y, player.w, player.h)
end
```

Press [[F5]], click the game, and hold the arrow keys.

> **If it doesn't work:** An error like `attempt to index global 'player' (a nil value)` means Lua couldn't find `player` on that line. Check the spelling and make sure `local player` sits **above** the functions that use it, since Lua reads top to bottom.

> **Try it:** Set `speed` to `600`, then to `50`, and run the game each time.

::: checkpoint

## Step 3: Draw a sprite

In the file panel, click **+ Sprite** and name it `player.png`. The editor creates `sprites/player.png` and opens the sprite editor. A new sprite starts at 32 by 32 pixels; click **Size**, pick **16**, and click **Apply** so you have a 16 by 16 grid.

Draw a simple player shape filling most of the grid, since the code scales it to fill the player's 32 by 32 box. Your sprite saves automatically when you run the game.

Add an empty table for loaded images under `player`:

```lua
local images = {}
```

Add a function under `images` that scales any image to fill a box:

```lua
-- Draws an image to fill a box, whatever size you drew it in the sprite
-- editor.
local function drawSprite(image, box)
  local scaleX = box.w / image:getWidth()
  local scaleY = box.h / image:getHeight()
  love.graphics.draw(image, box.x, box.y, 0, scaleX, scaleY)
end
```

`love.graphics.draw` takes the image, its top-left position, rotation in radians (`0`), and horizontal and vertical scale. Dividing `box.w` by `image:getWidth()` gives `2` for a 16-pixel sprite in a 32-pixel box, or `1` if you kept a 32-pixel canvas.

LÖVE calls `love.load` once at startup, which is where files get loaded. Put it under `drawSprite`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.player = love.graphics.newImage("sprites/player.png")
end
```

Replace the pink square in `love.draw` with the sprite:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.player, player)
end
```

![The player sprite on the purple floor](images/step-03.png)

> **Why?** `setColor` tints images too. Setting it to white (`1, 1, 1`) draws the sprite in its original colors.

> **If it doesn't work:** `Could not open file sprites/player.png` means the path or letter case doesn't match. The file must be lowercase `player.png` inside `sprites`.

::: checkpoint

## Step 4: Add walls

Each wall is a box with `x`, `y`, `w`, and `h`. Put the screen dimensions above `player`:

```lua
local WIDTH, HEIGHT = 800, 600
```

Add a `walls` **list** (a table holding unnamed values in order) under `player`:

```lua
-- The walls. Each one is a box: x and y are its top left corner, and w
-- and h are its width and height.
local walls = {
  -- Around the edges of the screen
  { x = 0, y = 0, w = WIDTH, h = 40 },
  { x = 0, y = HEIGHT - 40, w = WIDTH, h = 40 },
  { x = 0, y = 0, w = 40, h = HEIGHT },
  { x = WIDTH - 40, y = 0, w = 40, h = HEIGHT },
  -- In the room
  { x = 120, y = 120, w = 200, h = 40 },
  { x = 480, y = 120, w = 200, h = 40 },
  { x = 120, y = 440, w = 200, h = 40 },
  { x = 480, y = 440, w = 200, h = 40 },
  { x = 200, y = 240, w = 40, h = 120 },
  { x = 560, y = 240, w = 40, h = 120 },
}
```

`WIDTH` and `HEIGHT` are uppercase by convention because they stay constant. The first four boxes form a 40-pixel border around the screen; `WIDTH - 40` places the right wall 40 pixels from the right edge.

Draw every wall in `love.draw` using a `for` loop. `ipairs(walls)` steps through the list in order; `_` discards each item's index because the loop only uses `wall`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.player, player)
end
```

![A room with border walls and six interior walls](images/step-04.png)

Run the game and walk into a wall. You pass straight through because nothing checks for collisions yet.

> **Try it:** Add another wall to the list, with a comma after the wall before it.

::: checkpoint

## Step 5: Stop at walls

To block movement, check whether a box overlaps any wall. Horizontally, two boxes overlap when the first starts before the second ends (`box.x < wall.x + wall.w`) and the second starts before the first ends (`wall.x < box.x + box.w`). Vertically, the same check uses `y` and `h`. Add `hitsWall` under `drawSprite`:

```lua
-- Is this box in any of the walls?
local function hitsWall(box)
  for _, wall in ipairs(walls) do
    -- Two boxes overlap when each one starts before the other one ends,
    -- both across and down.
    if box.x < wall.x + wall.w and wall.x < box.x + box.w
        and box.y < wall.y + wall.h and wall.y < box.y + box.h then
      return true
    end
  end
  return false
end
```

`return` exits the function immediately with a value: `true` on the first overlapping wall, or `false` if the loop finishes without a hit. Using `<` instead of `<=` lets the player stand flush against a wall without counting as inside it.

Update `love.update` to move horizontally first and undo if that hits a wall, then do the same vertically:

```lua
function love.update(dt)
  -- How far to move in this update: nothing, unless a key is held.
  local dx, dy = 0, 0
  if love.keyboard.isDown("left") then dx = -player.speed * dt end
  if love.keyboard.isDown("right") then dx = player.speed * dt end
  if love.keyboard.isDown("up") then dy = -player.speed * dt end
  if love.keyboard.isDown("down") then dy = player.speed * dt end

  -- Move across. If that puts the player in a wall, move back.
  player.x = player.x + dx
  if hitsWall(player) then
    player.x = player.x - dx
  end
  -- Then the same, up and down.
  player.y = player.y + dy
  if hitsWall(player) then
    player.y = player.y - dy
  end
end
```

Run the game and walk into a wall. Holding two arrow keys against a wall slides you along it.

> **Why?** Checking one axis at a time lets you slide. Moving both axes at once and undoing both would stop you dead whenever you pressed diagonally into a wall.

Look closely at the wall edge when you stop: there is a small gap. Each frame moves about 3 pixels, and if the next 3-pixel step enters a wall, the player stays back. Set `speed` to `1000` to see the gap clearly, then set it back.

::: checkpoint

## Step 6: Switch to cupid.lua

Every Cupid project can load [cupid.lua](/docs/cupid), a helper library built into the editor. Require it under the top comment in `main.lua`:

```lua
local cupid = require("cupid")
```

Delete `hitsWall` and replace `love.update` with:

```lua
function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)

  -- cupid.input.axis gives -1 while you hold left, 1 while you hold right,
  -- and 0 when you hold neither. It knows the arrow keys, WASD and gamepads.
  local dx = cupid.input.axis("left", "right") * player.speed * dt
  local dy = cupid.input.axis("up", "down") * player.speed * dt
  cupid.move(player, dx, dy, walls)
end
```

[cupid.move](/docs/cupid#cupid-move-box-dx-dy-solids) moves `player` along each axis and stops it flush against `walls`, closing the gap and stepping in small increments so fast boxes don't skip through thin walls. It also returns which sides hit a wall, which the slimes use in step 9.

`cupid.input.axis("left", "right")` returns `-1` while holding left, `1` while holding right, and `0` otherwise. It supports arrow keys, [[W]] [[A]] [[S]] [[D]], and a gamepad d-pad. `cupid.update(dt)` refreshes that input state, so it comes first in `love.update`.

> **Why?** Writing `hitsWall` first shows what `cupid.move` does underneath. When you need behavior it doesn't provide, such as pushing crates, you can write it yourself.

::: checkpoint

## Step 7: Collect coins

Click **+ Sprite**, name it `coin.png`, resize it to 16 by 16, and draw a single gold circle. You will animate it in the next step.

Add `coin` and `score` under `walls`:

```lua
local coin
local score = 0
```

Declaring `local coin` without a value sets it to `nil`, Lua's value for nothing. Add `font` under `images`:

```lua
local images = {}
local font
```

Add `freeSpot` under `drawSprite` to pick a random box on the screen that doesn't overlap any wall:

```lua
-- A box of this size at a random place on the screen, but not in a wall.
local function freeSpot(w, h)
  while true do
    local box = {
      x = love.math.random(0, WIDTH - w),
      y = love.math.random(0, HEIGHT - h),
      w = w,
      h = h,
    }
    local free = true
    for _, wall in ipairs(walls) do
      if cupid.overlaps(box, wall) then
        free = false
      end
    end
    if free then
      return box
    end
  end
end
```

`love.math.random(0, WIDTH - w)` returns a random integer in that range. `while true do` loops until `return` exits both the loop and the function. `cupid.overlaps` runs the same overlap check `hitsWall` did, for two boxes.

Put `placeCoin` under `freeSpot` so a new coin never appears on top of the player. `repeat ... until` runs its body once, then loops until the condition at the end becomes true:

```lua
-- Puts the coin somewhere new, but not on the player.
local function placeCoin()
  repeat
    coin = freeSpot(32, 32)
  until not cupid.overlaps(coin, player)
end
```

Load the font and coin image in `love.load`, then place the first coin:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)

  images.player = love.graphics.newImage("sprites/player.png")
  images.coin = love.graphics.newImage("sprites/coin.png")

  placeCoin()
end
```

Check for coin pickup in `love.update`:

```lua
function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)

  -- cupid.input.axis gives -1 while you hold left, 1 while you hold right,
  -- and 0 when you hold neither. It knows the arrow keys, WASD and gamepads.
  local dx = cupid.input.axis("left", "right") * player.speed * dt
  local dy = cupid.input.axis("up", "down") * player.speed * dt
  cupid.move(player, dx, dy, walls)

  if cupid.overlaps(player, coin) then
    score = score + 1
    placeCoin()
  end
end
```

Draw the coin and score in `love.draw`. `..` joins text and numbers into one string, so `"Coins: " .. 3` becomes `"Coins: 3"`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.coin, coin)
  drawSprite(images.player, player)

  -- The score, on the wall at the top.
  love.graphics.setFont(font)
  love.graphics.print("Coins: " .. score, 48, 9)
end
```

![The coin counter on the top wall and a coin in the room](images/step-07.png)

> **Try it:** Make each coin add `10` points instead of `1`.

::: checkpoint

## Step 8: Animate the coin

Open `sprites/coin.png` and click **Duplicate frame** below the canvas. Make the coin narrower in the new frame as if it turned slightly. Repeat twice more until it is a thin vertical edge, then duplicate the middle frames in reverse order so it turns back. Turn on **Onion skin** to see the previous frame behind the current one. Press play to preview, and set the speed to `8` fps.

The sprite editor packs all frames side by side in one PNG, so `newImage` would draw every frame squashed together. [cupid.sprite](/docs/cupid#cupid-sprite-path) splits the strip into frames and reads the fps stored in the file. Load the coin with it in `love.load`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")

  placeCoin()
end
```

Add `time` under the other variables to track how long the game has run:

```lua
local time = 0 -- how long the game has run, in seconds
```

Advance `time` in `love.update`:

```lua
function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)
  time = time + dt

  -- cupid.input.axis gives -1 while you hold left, 1 while you hold right,
  -- and 0 when you hold neither. It knows the arrow keys, WASD and gamepads.
  local dx = cupid.input.axis("left", "right") * player.speed * dt
  local dy = cupid.input.axis("up", "down") * player.speed * dt
  cupid.move(player, dx, dy, walls)

  if cupid.overlaps(player, coin) then
    score = score + 1
    placeCoin()
  end
end
```

Add `drawAnimated` under `drawSprite`:

```lua
-- Draws a sprite from cupid.sprite to fill a box. Its frames play one
-- after another, fps of them a second, over and over.
local function drawAnimated(sprite, box)
  local frame = math.floor(time * sprite.fps) % sprite.frames + 1
  local scaleX = box.w / sprite.width
  local scaleY = box.h / sprite.height
  love.graphics.draw(sprite.image, sprite.quads[frame], box.x, box.y, 0, scaleX, scaleY)
end
```

`math.floor(time * sprite.fps)` counts elapsed frames (`0, 1, 2, ...`). `%` takes the remainder after dividing by `sprite.frames`, wrapping a 6-frame sprite through `0, 1, 2, 3, 4, 5, 0, ...`. Adding `1` shifts that to `1` through `6` because Lua lists start at `1`. Passing `sprite.quads[frame]` to `love.graphics.draw` draws only that frame from the strip.

Switch coin drawing in `love.draw` to `drawAnimated`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawAnimated(images.coin, coin)
  drawSprite(images.player, player)

  -- The score, on the wall at the top.
  love.graphics.setFont(font)
  love.graphics.print("Coins: " .. score, 48, 9)
end
```

> **Try it:** Set the coin to `4` fps, then `16` fps, in the sprite editor and re-run. The code stays the same because `cupid.sprite` reads the fps from the PNG.

::: checkpoint

## Step 9: Add bouncing slimes

Create two more 16 by 16 sprites: `slime.png` and `heart.png`.

Replace the variables under `walls` with these. `hurtTime` gives brief invulnerability after a hit so a slime doesn't drain all three hearts at once:

```lua
local coin
local slimes = {}

local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Put `addSlime` under `placeCoin`. Each slime spawns at least 250 pixels from the player and starts moving diagonally at `120` pixels per second (`vx` and `vy`):

```lua
-- Adds a slime, not too close to the player, going a random way.
local function addSlime()
  local slime
  repeat
    slime = freeSpot(32, 32)
  until math.abs(slime.x - player.x) + math.abs(slime.y - player.y) > 250

  -- How fast it moves across and down, in pixels a second.
  slime.vx, slime.vy = 120, 120
  if love.math.random(2) == 1 then slime.vx = -120 end
  if love.math.random(2) == 1 then slime.vy = -120 end

  table.insert(slimes, slime)
end
```

`math.abs` drops a minus sign, giving the distance along each axis regardless of side. `table.insert` appends the slime to the end of `slimes`.

Load the new sprites in `love.load` and spawn two slimes:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")
  images.slime = love.graphics.newImage("sprites/slime.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  placeCoin()
  addSlime()
  addSlime()
end
```

Split `love.update` into two functions under `love.load`. `updatePlayer` keeps movement and coin pickups, and adds another slime every 5 coins (`score % 5 == 0`):

```lua
local function updatePlayer(dt)
  -- cupid.input.axis gives -1 while you hold left, 1 while you hold right,
  -- and 0 when you hold neither. It knows the arrow keys, WASD and gamepads.
  local dx = cupid.input.axis("left", "right") * player.speed * dt
  local dy = cupid.input.axis("up", "down") * player.speed * dt
  cupid.move(player, dx, dy, walls)

  if cupid.overlaps(player, coin) then
    score = score + 1
    placeCoin()
    -- Every 5 coins, one more slime.
    if score % 5 == 0 then
      addSlime()
    end
  end
end
```

`updateSlimes` moves each slime and checks the `hit` table returned by `cupid.move`. Flipping `vx` on a horizontal hit or `vy` on a vertical hit makes it bounce off walls:

```lua
local function updateSlimes(dt)
  for _, slime in ipairs(slimes) do
    local hit = cupid.move(slime, slime.vx * dt, slime.vy * dt, walls)
    -- Bounce: after hitting a wall, go back the other way.
    if hit.left or hit.right then
      slime.vx = -slime.vx
    end
    if hit.up or hit.down then
      slime.vy = -slime.vy
    end

    if hurtTime <= 0 and cupid.overlaps(player, slime) then
      hearts = hearts - 1
      hurtTime = 1.5
    end
  end
end
```

Count down `hurtTime` and call both functions in `love.update`:

```lua
function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)
  time = time + dt

  hurtTime = hurtTime - dt
  updatePlayer(dt)
  updateSlimes(dt)
end
```

Update `love.draw` to draw the slimes and hearts, and to blink the player while `hurtTime` is above `0`. `for i = 1, hearts do` counts `i` from `1` up to `hearts`, drawing one heart per pass:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawAnimated(images.coin, coin)
  for _, slime in ipairs(slimes) do
    drawSprite(images.slime, slime)
  end
  -- Just after a slime hits the player, the player blinks: it's only drawn
  -- in every other tenth of a second.
  if hurtTime <= 0 or math.floor(hurtTime * 10) % 2 == 0 then
    drawSprite(images.player, player)
  end

  -- The score, on the wall at the top.
  love.graphics.setFont(font)
  love.graphics.print("Coins: " .. score, 48, 9)
  for i = 1, hearts do
    drawSprite(images.heart, { x = WIDTH - 8 - 36 * i, y = 4, w = 32, h = 32 })
  end
end
```

![Three slimes in the room with one heart left](images/step-09.png)

Running out of hearts does nothing yet.

> **Try it:** Increase the slime speed, or start with one slime instead of two.

::: checkpoint

## Step 10: Title and game over screens

Add a `state` variable to track whether the game is on the title screen (`"title"`), running (`"play"`), or ended (`"over"`):

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Add a larger font for headings:

```lua
local images = {}
local font, bigFont
```

Add `startGame` under `addSlime` to reset everything for a new round. Assigning `slimes = {}` replaces the list with a fresh empty table:

```lua
-- Puts everything back the way it is at the start of a game.
local function startGame()
  state = "play"
  score = 0
  hearts = 3
  hurtTime = 0
  player.x, player.y = 384, 284
  slimes = {}
  addSlime()
  addSlime()
  placeCoin()
end
```

Load `bigFont` in `love.load`, remove the two `addSlime()` calls (since `startGame` handles them), and bind a `"start"` action with `cupid.input.bind`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(48)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")
  images.slime = love.graphics.newImage("sprites/slime.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  -- Space, Enter or a gamepad's A button starts a game.
  cupid.input.bind("start", { "space", "return", "pad:a" })

  -- A coin to show on the title screen.
  placeCoin()
end
```

End the round in `updateSlimes` when `hearts` reaches `0`:

```lua
local function updateSlimes(dt)
  for _, slime in ipairs(slimes) do
    local hit = cupid.move(slime, slime.vx * dt, slime.vy * dt, walls)
    -- Bounce: after hitting a wall, go back the other way.
    if hit.left or hit.right then
      slime.vx = -slime.vx
    end
    if hit.up or hit.down then
      slime.vy = -slime.vy
    end

    if hurtTime <= 0 and cupid.overlaps(player, slime) then
      hearts = hearts - 1
      hurtTime = 1.5
      if hearts == 0 then
        state = "over"
      end
    end
  end
end
```

Update `love.update` so movement only runs during `"play"`. Otherwise, `elseif` waits for `cupid.input.pressed("start")`, which is true only on the single frame the key goes down (so holding [[Space]] doesn't keep restarting):

```lua
function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)
  time = time + dt

  hurtTime = hurtTime - dt
  if state == "play" then
    updatePlayer(dt)
    updateSlimes(dt)
  elseif cupid.input.pressed("start") then
    startGame()
  end
end
```

Add `drawCentered` above `love.draw`. `love.graphics.printf` aligns text inside a width (`WIDTH`):

```lua
-- Writes a line of text in the middle of the screen, across.
local function drawCentered(text, y, f)
  love.graphics.setFont(f)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end
```

Update `love.draw` to draw an overlay box whenever `state ~= "play"` (`~=` means "not equal" in Lua):

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawAnimated(images.coin, coin)
  for _, slime in ipairs(slimes) do
    drawSprite(images.slime, slime)
  end
  -- Just after a slime hits the player, the player blinks: it's only drawn
  -- in every other tenth of a second.
  if hurtTime <= 0 or math.floor(hurtTime * 10) % 2 == 0 then
    drawSprite(images.player, player)
  end

  -- The score, on the wall at the top.
  love.graphics.setFont(font)
  love.graphics.print("Coins: " .. score, 48, 9)
  for i = 1, hearts do
    drawSprite(images.heart, { x = WIDTH - 8 - 36 * i, y = 4, w = 32, h = 32 })
  end

  -- The title and game over screens: a dark box with text on it.
  if state ~= "play" then
    love.graphics.setColor(0.12, 0.1, 0.18)
    love.graphics.rectangle("fill", 120, 160, WIDTH - 240, 240)
    love.graphics.setColor(1, 1, 1)
  end
  if state == "title" then
    drawCentered("Coin Chase", 190, bigFont)
    drawCentered("Collect the coins, and keep away from the slimes.", 270, font)
    drawCentered("Arrow keys or WASD to move. Press Space to start.", 300, font)
  elseif state == "over" then
    drawCentered("Game over", 190, bigFont)
    drawCentered("Coins: " .. score, 270, font)
    drawCentered("Press Space to play again.", 300, font)
  end
end
```

![The Coin Chase title screen](images/step-10.png)

::: checkpoint

## Step 11: Sound effects and music

In the file panel, click **+ Sound effect** and name it `coin.sfx`. Click the **Pickup / coin** preset until you find a sound you like, then adjust the sliders if you want. Saving writes `sfx/coin.wav`, which is what LÖVE plays. Create `hurt.sfx` the same way using **Hit / hurt**.

Click **+ Song** and name it `theme.song`. Press play to hear the starting tune and click the grid to edit notes; saving writes `music/theme.wav`.

Add `sounds` and `music` to the top variables:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
```

Add `play` under `drawSprite` so overlapping sound effects restart cleanly from the beginning:

```lua
-- Plays a sound from the start, even if it's still playing.
local function play(sound)
  sound:stop()
  sound:play()
end
```

Load the audio files in `love.load`. `"static"` keeps short effects in memory; `"stream"` reads longer tracks as they play:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(48)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")
  images.slime = love.graphics.newImage("sprites/slime.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  sounds.coin = love.audio.newSource("sfx/coin.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()

  -- Space, Enter or a gamepad's A button starts a game.
  cupid.input.bind("start", { "space", "return", "pad:a" })

  -- A coin to show on the title screen.
  placeCoin()
end
```

Play the coin and hurt effects inside `updatePlayer` and `updateSlimes`:

```lua
local function updatePlayer(dt)
  -- cupid.input.axis gives -1 while you hold left, 1 while you hold right,
  -- and 0 when you hold neither. It knows the arrow keys, WASD and gamepads.
  local dx = cupid.input.axis("left", "right") * player.speed * dt
  local dy = cupid.input.axis("up", "down") * player.speed * dt
  cupid.move(player, dx, dy, walls)

  if cupid.overlaps(player, coin) then
    score = score + 1
    play(sounds.coin)
    placeCoin()
    -- Every 5 coins, one more slime.
    if score % 5 == 0 then
      addSlime()
    end
  end
end
```

```lua
local function updateSlimes(dt)
  for _, slime in ipairs(slimes) do
    local hit = cupid.move(slime, slime.vx * dt, slime.vy * dt, walls)
    -- Bounce: after hitting a wall, go back the other way.
    if hit.left or hit.right then
      slime.vx = -slime.vx
    end
    if hit.up or hit.down then
      slime.vy = -slime.vy
    end

    if hurtTime <= 0 and cupid.overlaps(player, slime) then
      hearts = hearts - 1
      hurtTime = 1.5
      play(sounds.hurt)
      if hearts == 0 then
        state = "over"
      end
    end
  end
end
```

> **If it doesn't work:** Browsers block audio until you click the game window. If LÖVE reports a missing `.wav` file, open the `.sfx` or `.song` file and save it so the `.wav` is written.

::: checkpoint

## Step 12: Save the high score

`cupid.save` stores values that persist after the game closes, and `cupid.load` reads them back. Add `best` to the state variables:

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local best = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Load the saved score in `love.load`, defaulting to `0` when none exists yet:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(48)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")
  images.slime = love.graphics.newImage("sprites/slime.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  sounds.coin = love.audio.newSource("sfx/coin.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()

  -- Space, Enter or a gamepad's A button starts a game.
  cupid.input.bind("start", { "space", "return", "pad:a" })

  -- The best score from last time, or 0 if there isn't one yet.
  best = cupid.load("best", 0)

  -- A coin to show on the title screen.
  placeCoin()
end
```

Update and save `best` at game over when you beat it:

```lua
local function updateSlimes(dt)
  for _, slime in ipairs(slimes) do
    local hit = cupid.move(slime, slime.vx * dt, slime.vy * dt, walls)
    -- Bounce: after hitting a wall, go back the other way.
    if hit.left or hit.right then
      slime.vx = -slime.vx
    end
    if hit.up or hit.down then
      slime.vy = -slime.vy
    end

    if hurtTime <= 0 and cupid.overlaps(player, slime) then
      hearts = hearts - 1
      hurtTime = 1.5
      play(sounds.hurt)
      if hearts == 0 then
        state = "over"
        if score > best then
          best = score
          cupid.save("best", best)
        end
      end
    end
  end
end
```

Show `best` on the title and game over screens in `love.draw`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The walls
  love.graphics.setColor(0.25, 0.2, 0.35)
  for _, wall in ipairs(walls) do
    love.graphics.rectangle("fill", wall.x, wall.y, wall.w, wall.h)
  end

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawAnimated(images.coin, coin)
  for _, slime in ipairs(slimes) do
    drawSprite(images.slime, slime)
  end
  -- Just after a slime hits the player, the player blinks: it's only drawn
  -- in every other tenth of a second.
  if hurtTime <= 0 or math.floor(hurtTime * 10) % 2 == 0 then
    drawSprite(images.player, player)
  end

  -- The score, on the wall at the top.
  love.graphics.setFont(font)
  love.graphics.print("Coins: " .. score, 48, 9)
  for i = 1, hearts do
    drawSprite(images.heart, { x = WIDTH - 8 - 36 * i, y = 4, w = 32, h = 32 })
  end

  -- The title and game over screens: a dark box with text on it.
  if state ~= "play" then
    love.graphics.setColor(0.12, 0.1, 0.18)
    love.graphics.rectangle("fill", 120, 160, WIDTH - 240, 240)
    love.graphics.setColor(1, 1, 1)
  end
  if state == "title" then
    drawCentered("Coin Chase", 190, bigFont)
    drawCentered("Collect the coins, and keep away from the slimes.", 270, font)
    drawCentered("Arrow keys or WASD to move. Press Space to start.", 300, font)
    drawCentered("Best: " .. best, 350, font)
  elseif state == "over" then
    drawCentered("Game over", 190, bigFont)
    drawCentered("Coins: " .. score, 270, font)
    drawCentered("Press Space to play again.", 300, font)
    drawCentered("Best: " .. best, 350, font)
  end
end
```

Play a round, then press [[F5]] to restart: your best score stays saved. On the Cupid site, saves are stored in each player's browser.

::: checkpoint

## Next steps

Ways to build on Coin Chase:

- **Multiple rooms.** Rearrange `walls`, or keep several layouts in a list and pick one in `startGame`.
- **A chaser slime.** Add an enemy that steers toward `player.x` and `player.y` instead of bouncing.
- **A countdown.** Give the player 60 seconds to collect as many coins as possible.
- **Pickups.** Spawn an occasional extra heart or a short speed boost.

Reference: [cupid.lua](/docs/cupid) and the [LÖVE wiki](https://love2d.org/wiki/Main_Page).

When you have a game of your own ready, publish it from the editor, then click **Ship this version** on its page. The [FAQ](/#faq) covers what counts.
