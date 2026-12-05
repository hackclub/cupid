# Make your first game

For your first game, you're going to build **Coin Chase** in Lua using LÖVE. You play as a pink square dodging bouncing slimes and grabbing spinning coins in a walled room. Along the way you'll learn how drawing, movement, collisions, animated sprites, sound, and saving all fit together.

![Coin Chase mid-game: the pink player sprite on the left, a gold coin in the center, three green slimes, dark purple walls, "Coins: 8" on the top left, and two hearts on the top right](images/finished.png)

## Before you start

You don't need any coding experience to follow this guide. You can read it right inside the [editor](/editor/) under the **Guide** tab below the game screen (next to **Docs** and **Console**), or keep it open in a separate tab. Type the code yourself instead of copying it, since spotting your own typos is a big part of coding.

If you run into issues, ask in [#cupid-help](https://hackclub.enterprise.slack.com/archives/C0CPBU1H4P4) on the Hack Club Slack! You can also expand the checkpoint at the bottom of any step to compare your whole `main.lua`, or look up functions and terms on the [LÖVE wiki](https://love2d.org/wiki/Main_Page).

A few quick things about the editor:

- Press [[F5]] (or click **Run**) to save and run your game on the right. Click inside the game screen before pressing keys so it receives your input.
- Below the game screen you'll find **Docs** (the `cupid.lua` reference), **Guide** (this guide), and **Console**, which prints errors (with file and line number, like `main.lua:12`) and anything passed to `print()`.
- Your project saves in your browser automatically, so you can close the tab and come back anytime.
- Lines starting with `--` are **comments**, which Lua ignores. Use them for notes to yourself.

## Step 1: Draw a square

Open the [editor](/editor/) if it isn't open already. On the **Make a game** screen, pick **Blank**, name it Coin Chase, and click **Start**. Already have another project open? Click its name in the top bar, choose **Blank** under **New project**, name it Coin Chase, and click **Create**.

You'll start with two files in the left panel, `main.lua` and `conf.lua`. `conf.lua` runs before the window opens to configure settings like the title and window size. Open `conf.lua` and make sure it looks like this:

```lua conf.lua
function love.conf(t)
  t.window.title = "Coin Chase"
  t.window.width = 800
  t.window.height = 600
end
```

Now open `main.lua`, where your game code lives. Delete the starter code already in it and type:

```lua
-- Coin Chase
-- Collect the coins, and keep away from the slimes.

function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The player: a pink square, for now.
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.rectangle("fill", 384, 284, 32, 32)
end
```

Press [[F5]] (or click **Run**) to see it in action! LÖVE calls `love.draw` about 60 times a second to redraw the screen. Here, `clear` fills the background purple and `rectangle` draws a pink square in the center.

![A flat pink square centered on a purple screen](images/step-01.png)

In `love.graphics.rectangle("fill", 384, 284, 32, 32)`, the four numbers are `x`, `y` (the top-left corner), width, and height in pixels. LÖVE coordinates start at `(0, 0)` in the **top-left**, with `x` increasing right and `y` increasing *down*. In an 800×600 window, `(384, 284)` centers a 32×32 square (`800 / 2 - 32 / 2 = 384` and `600 / 2 - 32 / 2 = 284`).

`clear` and `setColor` take red, green, and blue values from `0` to `1` (`1, 0.36, 0.6` mixes into pink). Once set, a color applies to everything you draw until you call `setColor` again.

> **Try it:** Change the square to yellow (high red and green, zero blue) and make it `80` by `80`. Run the game to see it change, then put the numbers back before moving on.

::: checkpoint

## Step 2: Move the square

To make the square move, its coordinates can't stay hardcoded as `384` and `284`; they need to live in variables.

Put this line near the top of `main.lua`, right below the two comment lines:

```lua
local player = { x = 384, y = 284, w = 32, h = 32, speed = 200 }
```

`local` declares a **variable**. Instead of five separate variables (`playerX`, `playerY`, etc.), we group the player's fields into a Lua **table** (`{}`), accessed with dots: `player.x` and `player.y` for position, `player.w` and `player.h` for size, and `player.speed` in pixels per second.

Before each `love.draw`, LÖVE calls `love.update(dt)` to handle input and movement. Add `love.update` between `local player` and `love.draw`:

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

Each frame starts with `dx` and `dy` at `0`. Holding an arrow key sets `dx` or `dy` negative or positive, and the last two lines apply that offset to `player.x` and `player.y`.

`dt` (**delta time**) is the seconds since the last frame (about `0.016` at 60 FPS). Without it, a 144 Hz screen would run more than twice as fast as a 60 Hz screen. Multiplying `player.speed * dt` keeps movement at 200 pixels per second at any frame rate.

If you run now, the square won't move yet because `love.draw` still uses the fixed `384, 284`. Update `love.draw` to use `player`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- The player: a pink square, for now.
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.rectangle("fill", player.x, player.y, player.w, player.h)
end
```

Now hit [[F5]], click the game window, and try out the arrow keys. You can steer the square all around the screen (and straight off the edges, for now).

> **If it doesn't work:** An error like `attempt to index global 'player' (a nil value)` means `player` wasn't defined yet. Check your spelling and make sure `local player = ...` is **above** `love.update` and `love.draw`, since Lua reads top to bottom.

> **Try it:** Set `speed` to `600`, then down to `50`, running the game each time to feel the difference. Put it back at `200` when you're done.

::: checkpoint

## Step 3: Draw a sprite

Let's swap the plain rectangle for some actual pixel art using the built-in sprite editor.

In the left panel, click **+ Sprite** and name it `player.png` (created at `sprites/player.png`). Shrink the default 32×32 canvas to 16×16 by clicking **Size**, picking **16**, and clicking **Apply**.

Draw your character (ours is a shaded pink square). Fill most of the 16×16 grid, since our code will scale it to the player's 32×32 box. It saves automatically when you run.

In `main.lua`, add an empty `images` table right under `local player` to hold our sprites:

```lua
local images = {}
```

Add a `drawSprite` helper right under `local images = {}` to scale any sprite to fit its box:

```lua
-- Draws an image to fill a box, whatever size you drew it in the sprite
-- editor.
local function drawSprite(image, box)
  local scaleX = box.w / image:getWidth()
  local scaleY = box.h / image:getHeight()
  love.graphics.draw(image, box.x, box.y, 0, scaleX, scaleY)
end
```

`love.graphics.draw` takes the image, `x`, `y`, rotation in radians (`0` = upright), and X/Y scale. Dividing `box.w` (`32`) by `image:getWidth()` (`16`) scales the sprite by `2` (or `1` if you drew at 32×32).

We only want to load images once at startup, not 60 times a second in `love.draw`. That's what `love.load()` is for. Add it under `drawSprite`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.player = love.graphics.newImage("sprites/player.png")
end
```

The `"nearest"` filter disables smoothing when scaling so pixel art stays sharp.

Now replace the rectangle in `love.draw` with `drawSprite`:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.player, player)
end
```

Run the game with [[F5]] and your sprite should appear in the center of the purple screen, ready to move around!

![The pixel-art player sprite centered on the purple floor](images/step-03.png)

> **Why?** `setColor` tints images too. Setting it to white (`1, 1, 1`) draws your sprite in its original colors. Try changing it to pink for a second to see the tint effect.

> **If it doesn't work:** `Could not open file sprites/player.png` means the name, folder, or capitalization doesn't match. Check the file panel to make sure your file is lowercase `player.png` inside `sprites`.

::: checkpoint

## Step 4: Add walls

Right now your character floats in an empty void and can walk straight off the edge of the window. Let's build a room with walls around the border and a few blocks inside to weave around.

First, store the window size right above `local player` so we don't repeat `800` and `600`:

```lua
local WIDTH, HEIGHT = 800, 600
```

We write `WIDTH` and `HEIGHT` in ALL CAPS by convention because those variables are constant.

Each wall is an `{ x, y, w, h }` box like `player`. Put all ten into a **list** (an ordered table) right under `local player`:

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

The first four boxes form a 40-pixel border around the window (for example, `WIDTH - 40` puts the right wall flush against the right edge), and the remaining six are interior obstacles.

Loop through `walls` in `love.draw` to draw all ten at once:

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

`ipairs(walls)` yields each item's index (`1, 2, 3...`) and value (`wall`). Using `_` ignores the unused index. Notice why `setColor(1, 1, 1)` matters now: without resetting to white after the dark purple walls, your player sprite would get tinted dark purple too.

![The purple room surrounded by dark border walls, with six interior walls and the player sprite in the middle](images/step-04.png)

Run the game and walk into a wall: you'll pass right through, since drawing a box doesn't make it solid. Let's add collision next.

> **Try it:** Add an eleventh wall somewhere in the room. Make sure there's a comma after the closing `}` of the wall before it.

::: checkpoint

## Step 5: Stop at walls

To make walls solid, our game has to check whether the player's box overlaps any wall.

Two boxes (`box` and `wall`) overlap horizontally when `box` starts before `wall` ends (`box.x < wall.x + wall.w`) **and** `wall` starts before `box` ends (`wall.x < box.x + box.w`). Otherwise, one is completely beside the other.

Do the same check vertically with `y` and `h`. Add `hitsWall` right under `drawSprite` to test a box against every wall:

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

`return true` exits as soon as any wall overlaps `box`; if none do, it returns `false`. Using `<` instead of `<=` lets edges touch without counting as a collision.

Now use `hitsWall` in `love.update`: move on `x` and undo if it hits a wall, then repeat on `y`:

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

Press [[F5]] and walk into a wall. It blocks you! Hold two arrow keys diagonally against a wall and you'll slide smoothly along it.

> **Why?** Checking one axis at a time lets you slide along walls. Undoing both axes together would stop you dead on diagonal hits.

Look closely against a wall and you'll see a tiny purple gap. Each frame moves ~3 pixels, so stopping 2 pixels short cancels the whole next step. Try setting `speed` to `1000` to see the gap grow, then set it back to `200`.

::: checkpoint

## Step 6: Switch to cupid.lua

Fixing that wall gap and stopping fast objects from tunneling through thin walls takes a lot of extra collision math.

Instead of writing that by hand, use [cupid.lua](/docs/cupid), Cupid's built-in helper library (its full reference is in the editor's **Docs** tab). It handles movement, collision, input, animated sprites, and saving. Require it right below the top comments in `main.lua`:

```lua
local cupid = require("cupid")
```

Now delete `hitsWall` (you won't need it anymore) and replace `love.update` with:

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

`cupid.update(dt)` refreshes Cupid's input state each frame and belongs at the top of `love.update`. `cupid.input.axis("left", "right")` returns `-1`, `1`, or `0` for arrow keys, [[W]] [[A]] [[S]] [[D]], and gamepads.

[cupid.move](/docs/cupid#cupid-move-box-dx-dy-solids) handles wall collisions without gaps or tunneling, and returns which sides hit a wall (which we'll use in Step 9 to bounce slimes).

Hit [[F5]] and test moving around with [[W]] [[A]] [[S]] [[D]] or the arrow keys. You should slide cleanly right up against every wall.

> **Why?** Why write `hitsWall` first? So `cupid.move` isn't a black box. Knowing how box overlap and per-axis sliding work lets you build custom physics later (like pushing crates or one-way platforms).

::: checkpoint

## Step 7: Collect coins

Now that you can walk around a walled room properly, let's add coins to collect and a score counter at the top.

### Draw the coin and add variables

In the file panel, click **+ Sprite**, name it `coin.png`, resize it to **16** by **16**, and draw a gold circle. Just draw one frame for now; we'll animate it in the next step.

Back in `main.lua`, add `coin` and `score` right below `walls`:

```lua
local coin
local score = 0
```

`local coin` without an `=` defaults to `nil` (empty) until we spawn it in `love.load`.

We also need a font to print the score on screen, so add `font` right under `local images = {}`:

```lua
local images = {}
local font
```

### Pick a free spot for each coin

Add `freeSpot` right under `drawSprite` to pick a random position that doesn't overlap any wall:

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

`while true do` loops until `return box` exits with an open spot. `love.math.random(0, WIDTH - w)` keeps the box inside the screen, and `cupid.overlaps(box, wall)` runs the same box overlap check from Step 5.

Add `placeCoin` under `freeSpot` so new coins never spawn on top of the player:

```lua
-- Puts the coin somewhere new, but not on the player.
local function placeCoin()
  repeat
    coin = freeSpot(32, 32)
  until not cupid.overlaps(coin, player)
end
```

Unlike `while`, `repeat ... until` always runs once before checking its stop condition at the bottom.

### Load, collect, and draw

Now plug the coin into LÖVE's three callbacks. First, update `love.load` to create a 20-pixel font, load `sprites/coin.png`, and place the starting coin:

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

In `love.update`, check whether `player` and `coin` overlap. Whenever they touch, add `1` to `score` and move the coin somewhere new:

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

Finally, draw the coin and score in `love.draw`. Lua's `..` operator concatenates strings (turning `"Coins: "` and `2` into `"Coins: 2"`), and `(48, 9)` places it on the top wall:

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

Run the game and chase the coin around the room. Every pickup bumps your score and drops a new coin somewhere else.

![The walled room with "Coins: 2" on the top wall, the player sprite near the right, and a gold coin in the bottom-left corner](images/step-07.png)

> **Try it:** Make each coin worth `10` points instead of `1`.

::: checkpoint

## Step 8: Animate the coin

A spinning coin looks way nicer than a frozen circle, so let's turn `coin.png` into a 6-frame animation in the sprite editor.

Open `sprites/coin.png`. Click **Duplicate frame** below the canvas to make frame 2, then narrow the circle by a pixel or two on each side so it looks slightly turned.

Repeat twice more until frame 4 is a thin vertical edge, then duplicate frames 3 and 2 in reverse for 6 frames total (turn on **Onion skin** to see the previous frame underneath). Preview it and set the speed to `8` fps.

Animated sprites save as a single horizontal strip PNG, so `love.graphics.newImage` would squash all 6 frames together. [cupid.sprite](/docs/cupid#cupid-sprite-path) slices the strip into frames and reads your saved `fps`. Switch the coin line in `love.load`:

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

Add an elapsed `time` variable right under `local score = 0` so we know which animation frame to draw:

```lua
local time = 0 -- how long the game has run, in seconds
```

Then count `time` up by `dt` every frame in `love.update`:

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

Now add `drawAnimated` right under `drawSprite` so we can draw the right frame for the current `time`:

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

That `frame` line breaks down left to right:

- `math.floor(time * sprite.fps)` counts whole frames elapsed (`0, 1, 2, 3...`).
- `% sprite.frames` (**modulo**, the remainder after division) wraps that count into `0` through `5`.
- `+ 1` shifts it to `1` through `6`, since Lua lists are 1-indexed.

Passing `sprite.quads[frame]` to `love.graphics.draw` draws just that single frame from the strip.

Switch the coin line in `love.draw` from `drawSprite` to `drawAnimated`, then press [[F5]] to see your coin spin!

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

> **Try it:** Open `sprites/coin.png`, set the speed to `4` fps and run the game, then try `16` fps. You don't need to edit `main.lua` at all, because `cupid.sprite` reads the fps right out of the PNG.

::: checkpoint

## Step 9: Add bouncing slimes

Coins are fun, except nothing can actually hurt you yet! Let's add green slimes that bounce around the walls, along with three hearts so you can take a few hits.

### Draw the sprites and track health

Make two more **16** by **16** sprites with **+ Sprite**: `slime.png` (ours is a little green blob) and `heart.png`.

In `main.lua`, add a `slimes` list, a `hearts` counter (`3`), and an invincibility timer `hurtTime` (otherwise `love.update` running at 60 FPS would drain all three hearts on a single touch). Update the variables between `walls` and `local time = 0`:

```lua
local coin
local slimes = {}

local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

### Spawn slimes safely

Add `addSlime` under `placeCoin` to spawn a slime at least 250 pixels away with a random diagonal velocity (`vx`, `vy`) of `120` pixels per second:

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

`math.abs` drops any minus sign to get positive distance, `love.math.random(2)` acts like a coin flip to pick each axis's direction, and `table.insert(slimes, slime)` appends the slime to `slimes`.

Now load both new sprites in `love.load` and spawn two slimes at the start:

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

### Move the player and bounce the slimes

To keep `love.update` readable, split the player and slime logic into two helper functions below `love.load`.

`updatePlayer` handles movement, coin pickups, and spawning a new slime every 5 coins (`score % 5 == 0`):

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

Put `updateSlimes` under `updatePlayer`. Using the collision table returned by `cupid.move`, it flips `vx` or `vy` on wall hits to bounce and checks for player damage once `hurtTime` expires:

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

Now `love.update` just ticks the timers and calls both functions:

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

### Draw slimes, hearts, and hurt blinking

Update `love.draw` to draw the slimes, show your hearts on the top-right wall, and blink the player during the 1.5-second grace period after a hit so you can tell you're briefly safe:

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

While `hurtTime > 0`, `math.floor(hurtTime * 10) % 2 == 0` is true on alternating tenths of a second, making the player blink.

At the bottom, `for i = 1, hearts do` draws each heart 36 pixels further left along the top wall.

![Two green slimes bouncing in the room, a spinning coin on the left, "Coins: 4", and two hearts left](images/step-09.png)

Try running the game and dodging the slimes while grabbing coins. If you lose all three hearts, though, nothing actually stops you yet. Let's add a title screen and a game over screen next.

> **Try it:** Make the slimes faster than `120`, or change `love.load` to start with one slime (or four) instead of two.

::: checkpoint

## Step 10: Title and game over screens

Track which screen is active with a **state** variable: `"title"`, `"play"`, or `"over"`.

Add `state` right above `score`:

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

We'll also want a bigger font for the "Coin Chase" and "Game over" headings, so add `bigFont` right next to `font`:

```lua
local images = {}
local font, bigFont
```

### Resetting for a new round

Put the round reset logic in one `startGame` function under `addSlime` so both starting and restarting share it:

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

`slimes = {}` resets the list to an empty table before spawning two fresh slimes.

In `love.load`, create `bigFont` (size `48`), remove the two `addSlime()` calls (now handled by `startGame`), and bind [[Space]], [[Enter]], and gamepad A to a `"start"` action:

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

### Switching states during gameplay

Inside `updateSlimes`, switch `state` to `"over"` as soon as `hearts` drops to `0`:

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

Update `love.update` so gameplay only runs when `state == "play"`, and otherwise wait for `cupid.input.pressed("start")`. Unlike `down`, `pressed` only fires on the frame a key goes down, so holding [[Space]] won't immediately restart:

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

### Drawing the title and game over overlays

Add a `drawCentered` helper above `love.draw` using `love.graphics.printf` (which wraps and aligns text within a given width):

```lua
-- Writes a line of text in the middle of the screen, across.
local function drawCentered(text, y, f)
  love.graphics.setFont(f)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end
```

Add the overlay to the bottom of `love.draw`. When `state ~= "play"` (`~=` is "not equal" in Lua), draw a dark box and the title or game over text:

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

![The Coin Chase title screen box drawn over the room, showing the controls and a gold coin on the right](images/step-10.png)

Hit [[F5]], click the game, and press [[Space]] to play through a full round! You have a complete playable game now, and the last two steps add audio and a saved high score.

::: checkpoint

## Step 11: Sound effects and music

Adding a chime for coins, a hit sound for slimes, and a looping tune makes the whole game feel way more alive. You can make all three right inside the editor.

### Make two sound effects and a song

Click **+ Sound effect** and name it `coin.sfx`. Pick the **Pickup / coin** preset, tweak the sliders if you want, and save (this also exports `sfx/coin.wav`, which LÖVE loads). Make `hurt.sfx` the same way with the **Hit / hurt** preset.

For background music, click **+ Song** and name it `theme.song`. A new song starts with a short tune already filled in. Hit play to listen, click squares on the grid to add or remove notes, and save to write `music/theme.wav`.

### Load and play the audio

Back in `main.lua`, add `sounds` and `music` next to `images` and `font`:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
```

LÖVE ignores `sound:play()` if that sound is already playing. Add a `play` helper under `drawAnimated` that stops the sound first so rapid pickups restart cleanly:

```lua
-- Plays a sound from the start, even if it's still playing.
local function play(sound)
  sound:stop()
  sound:play()
end
```

Load the audio in `love.load` and loop the music at `0.5` volume. Use `"static"` for short effects (loaded into memory) and `"stream"` for longer music tracks (read in chunks):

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

Trigger `play(sounds.coin)` inside `updatePlayer` when you grab a coin, and `play(sounds.hurt)` inside `updateSlimes` when a slime hits you:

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

Run the game, click the game window, and try a round with the sound on!

> **If it doesn't work:** Browsers block audio until you click inside the game window, so click the canvas if everything stays quiet. If LÖVE complains about a missing `.wav` file, reopen your `.sfx` or `.song` file and save it so the editor writes the `.wav`.

::: checkpoint

## Step 12: Save the high score

Right now your high score resets on reload. `cupid.save(name, value)` and `cupid.load(name, default)` persist data between sessions.

Add `best` right under `score`:

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local best = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Load the saved score in `love.load`, passing `0` as the default when nothing is saved yet:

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

In `updateSlimes`, update and save `best` whenever a finished round beats it:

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

Finally, print `"Best: " .. best` on both the title screen and the game over screen in `love.draw`:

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

Play a round, grab a few coins, let the slimes finish you off, and press [[F5]] to restart the whole game. Your best score is still sitting there on the title screen! On Cupid, saves are stored in each player's browser, so everyone who plays your published game keeps their own high score.

::: checkpoint

## Next steps

Once you've got Coin Chase working, try messing with it before starting your own game! Tweaking code you already understand is one of the fastest ways to learn. A few ideas to try:

- **Redesign the arena.** Move the boxes in `walls` around to build a maze, or keep a few room layouts in a list and pick one randomly in `startGame`.
- **Add a chaser slime.** Instead of bouncing in straight lines, make a second slime type that steers toward `player.x` and `player.y`.
- **Add a countdown timer.** Turn it into a 60-second coin rush by counting a timer down in `love.update` and switching `state = "over"` when it hits `0`.
- **Drop power-ups.** Spawn an occasional extra heart or a short speed boost (you can use `cupid.after` from [cupid.lua](/docs/cupid) to reset the speed after a few seconds).

Keep the [cupid.lua reference](/docs/cupid) (also in the editor's **Docs** tab) and the [LÖVE wiki](https://love2d.org/wiki/Main_Page) handy while you experiment, and drop by [#cupid-help](https://hackclub.enterprise.slack.com/archives/C0CPBU1H4P4) on Slack whenever you want help or feedback.

When you have a game of your own ready, publish it from the editor, then click **Ship this version** on its page to earn coins toward prizes. Check the [FAQ](/#faq) for what counts.
