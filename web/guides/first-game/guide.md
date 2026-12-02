# Make your first game

In this guide you make **Coin Chase** from a blank project. You move around a room, collect coins, and keep away from the slimes that bounce off the walls. It's a small game, but it has the parts that most games need: drawing, moving, walls and collisions, lists, a score, game over, sound and saving.

![Coin Chase: a pink square, a coin and two slimes in a room with walls](images/finished.png)

Every step ends with a game that runs. You can stop after any step and come back later: the editor keeps your project in this browser.

## Before you start

You don't need to know how to code. You need about an hour and a half, a keyboard, and the [editor](/editor/).

**Type the code yourself** rather than copying it. Typing makes you read every line, and you'll learn to spot your own typos, which is a big part of programming. When something doesn't work, compare your code with the whole file at the end of the step: it shows what `main.lua` should look like by then.

A few things about the editor:

- [[F5]] (or the **Run** button) saves your files and runs the game on the right. Click the game before you press keys in it.
- The **console** under the game shows errors and anything that you `print`. Read the error: it names the file and the line, like `main.lua:12`.
- Lines that start with `--` are comments. Lua skips them, so they're notes for people. You can leave them out, but they help you remember what the code does.

## Step 1: A window with something in it

Open the editor, click your project's name at the top, and under **New project** choose **Blank**. Name it Coin Chase and click **Create**.

A blank project has two files. `conf.lua` sets up the window before the game starts. Open it and change it to this:

```lua conf.lua
function love.conf(t)
  t.window.title = "Coin Chase"
  t.window.width = 800
  t.window.height = 600
end
```

`main.lua` is the game itself. It already has a small example in it. Delete all of it, and type this:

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

LÖVE calls `love.draw` about 60 times a second, and what it draws is what you see. Press [[F5]]: you get a purple floor with a pink square in the middle. The square stands in for the player until you draw one.

![A pink square in the middle of a purple screen](images/step-01.png)

Positions on the screen are in pixels. `x` counts from the left edge and `y` counts from the **top**, so a bigger `y` is lower down. The window is 800 pixels wide and 600 tall. `rectangle` takes the top left corner of the box, then its width and height, so a 32-pixel square at 384, 284 sits in the middle: 384 is half of 800, minus half of 32.

Colors are three numbers from 0 to 1: how much red, green and blue. `setColor(1, 0.36, 0.6)` is all the red, some blue and a little green, which makes pink. Each `setColor` stays in effect for everything that's drawn after it.

> **Try it:** Make the square yellow (lots of red and green, no blue), then make it bigger. Put it back as it was before you go on.

::: checkpoint

## Step 2: Move the square

To move the square, you need numbers that change. Put this line under the comment at the top of `main.lua`:

```lua
local player = { x = 384, y = 284, w = 32, h = 32, speed = 200 }
```

`local` makes a **variable**: a name for a value. `player` is a **table**: one value that holds several named ones. `player.x` and `player.y` are where the square is, `player.w` and `player.h` are its width and height, and `player.speed` is how many pixels it moves in a second.

LÖVE calls `love.update` before each `love.draw`. Put this between the `player` line and `love.draw`:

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

`dt` is the time since the last update, in seconds: about 0.016. Moving by `speed * dt` in each update adds up to `speed` pixels a second, whether the computer runs the game at 30 or 144 updates a second.

`dx` and `dy` are how far to move across and down in this update. They start at 0, and each `if` changes one of them while its arrow key is held: left is a negative `dx`, and up is a negative `dy`.

Last, draw the square where the player is:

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

> **If it doesn't work:** An error like `attempt to index global 'player' (a nil value)` means that Lua doesn't know `player` where you used it. Check the spelling, and check that the `local player` line is **above** the functions that use it: Lua reads the file from top to bottom.

> **Try it:** Change `speed` to 600, then to 50. Which feels best?

::: checkpoint

## Step 3: Draw the player

Time for some art. In the file panel, click **+ Sprite** and name the file `player.png`. The editor makes `sprites/player.png` and opens the sprite editor. A new sprite is 32 by 32 pixels. Ours are 16 by 16, which is less to draw: click **Size**, pick **16** and click **Apply**.

Draw the player as simply as you like. Ours is just a pink square, a little lighter at the top left corner and darker along the right and bottom edges. Fill the whole grid, or most of it, since the drawing is stretched to the size of the player's box. Your drawing saves when you run the game.

Add a table for images under `player`:

```lua
local images = {}
```

This function draws an image so that it fills a box. Put it under `images`:

```lua
-- Draws an image to fill a box, whatever size you drew it in the sprite
-- editor.
local function drawSprite(image, box)
  local scaleX = box.w / image:getWidth()
  local scaleY = box.h / image:getHeight()
  love.graphics.draw(image, box.x, box.y, 0, scaleX, scaleY)
end
```

`love.graphics.draw` takes the image, where to put its top left corner, how much to turn it, and how much to stretch it across and down. The box is 32 pixels wide, so a 16-pixel sprite gets a `scaleX` of 2. If you drew a 32-pixel sprite after all, it's 1, and it still fits.

LÖVE calls `love.load` once, when the game starts. It's where you load files. Put it under `drawSprite`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.player = love.graphics.newImage("sprites/player.png")
end
```

Then draw the sprite instead of the square:

```lua
function love.draw()
  -- The floor: clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.player, player)
end
```

![The player's sprite on the floor](images/step-03.png)

> **Why?** `setColor(1, 1, 1)` comes before the sprite because the color also tints images. White leaves them as you drew them; try pink to see the difference.

> **If it doesn't work:** `Could not open file sprites/player.png` means that the file has a different name or folder. It must be `player.png` inside `sprites`, all lowercase.

::: checkpoint

## Step 4: Walls

A room needs walls. Each wall is a box, just like the player: `x`, `y`, `w` and `h`. There are ten of them, so they go in a **list**: a table that holds things in order.

Put the size of the screen under the comment at the top, above `player`:

```lua
local WIDTH, HEIGHT = 800, 600
```

And the walls under `player`:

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

`WIDTH` and `HEIGHT` are in capitals because they never change. The first four walls are 40 pixels thick and go around the edges of the screen; `WIDTH - 40` is 40 pixels in from the right edge.

To draw them, `love.draw` goes through the list with a `for` loop. `ipairs(walls)` gives each wall in turn, and the code inside the loop runs once for each one:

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

![A room with walls around it and six walls inside](images/step-04.png)

Run the game and walk into a wall: you go right through it. Drawing a wall doesn't make it solid. That's the next step.

> **Try it:** Add an eleventh wall to the list. Remember the comma between walls.

::: checkpoint

## Step 5: Bump into walls

To stop at a wall, the game has to know when the player is **in** one. Two boxes overlap when each one starts before the other one ends, both across and down. Across, that's two checks:

- the player's left edge (`box.x`) is left of the wall's right edge (`wall.x + wall.w`)
- the wall's left edge (`wall.x`) is left of the player's right edge (`box.x + box.w`)

Down is the same with `y` and `h`. When all four are true, the boxes overlap. This function checks the player against every wall. Put it under `drawSprite`:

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

`return` ends the function and gives back a value: `true` as soon as one wall overlaps, or `false` after the loop if none did. The checks use `<` rather than `<=`, so a box that only touches a wall doesn't count, and the player can stand right next to one.

Now `love.update` moves the player across, and if that puts it in a wall, moves it back. Then it does the same up and down:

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

Run it and walk into the walls: they stop you. Hold right and up against a wall, and you slide along it.

> **Why?** Across and down are checked one at a time so that you can slide. If the code moved both ways at once and then moved back, holding right and up against a wall above you would stop you dead, instead of letting you keep going right.

Look closely when you stop at a wall: there's a small gap. Each update moves the player about 3 pixels, and if those 3 pixels would put it in the wall, it doesn't move at all. Set `speed` to 1000 to see it better, then set it back.

::: checkpoint

## Step 6: Let cupid.lua do it

Every Cupid game comes with [cupid.lua](/docs/cupid), a small helper library, and it can move things and stop them at walls for you. Put this line under the comment at the top of `main.lua`:

```lua
local cupid = require("cupid")
```

Then change `love.update` to this, and delete the `hitsWall` function, since nothing uses it now:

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

[cupid.move](/docs/cupid#cupid-move-box-dx-dy-solids) does what your code did: it moves the box across, then down, and stops it at the walls in the list. It also moves the box right up to a wall, so there's no gap, and it moves in small steps, so that something fast can't skip through a thin wall. It also tells you which sides bumped into something, which the slimes use in step 9.

`cupid.input.axis("left", "right")` is -1 while you hold left, 1 while you hold right, and 0 otherwise. It knows the arrow keys, [[W]] [[A]] [[S]] [[D]], and a gamepad's d-pad. `cupid.update(dt)` is what reads those keys, so it comes first in `love.update`.

> **Why?** Why write the collision yourself first? Now you know what `cupid.move` does. When you need something that it doesn't do, like pushing a box across the floor, you know how to write it.

::: checkpoint

## Step 7: Coins

Draw a coin: **+ Sprite**, name it `coin.png`, and make it 16 by 16 like the player. A gold circle is plenty. Draw just one frame for now: the coin starts to spin in the next step.

There's one coin at a time, and a score. Put these under the walls:

```lua
local coin
local score = 0
```

`local coin` makes the variable without a value yet: it's `nil`, Lua's word for nothing. Add a font under `images`:

```lua
local images = {}
local font
```

A coin should appear at a random place, but not in a wall. This function picks random places until it finds a free one. Put it under `drawSprite`:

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

`love.math.random(0, WIDTH - w)` is a random whole number from 0 to `WIDTH - w`. `while true do` repeats forever, but `return` ends the function, and the loop with it, as soon as it finds a free spot. `cupid.overlaps` is the same check that your `hitsWall` did, for two boxes.

This one puts the coin in a free spot, and tries again if that spot is on the player. `repeat ... until` runs the code inside, then checks the line at the end, and stops once it's true. Put it under `freeSpot`:

```lua
-- Puts the coin somewhere new, but not on the player.
local function placeCoin()
  repeat
    coin = freeSpot(32, 32)
  until not cupid.overlaps(coin, player)
end
```

Load the coin's image and the font, and place the first coin:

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

In `love.update`, when the player touches the coin, add a point and move the coin:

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

Last, draw the coin and the score. `..` joins two pieces of text: `"Coins: " .. 3` is `"Coins: 3"`.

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

![The score on the top wall, and a coin in the room](images/step-07.png)

> **Try it:** Make each coin worth 10 points.

::: checkpoint

## Step 8: Make the coin spin

In the sprite editor, an animation is a few **frames** of the same size, shown one after another. Open `coin.png` and click **Duplicate frame**, under the drawing. In the copy, make the coin a little narrower, as if it had turned. Duplicate that frame and make it narrower again, and once more, until it's a thin line seen from the side. Then add copies of the narrow frames in the opposite order, so that it turns back. **Onion skin** shows the frame before the one that you're drawing, which helps. Press play to watch it, and set it to 8 fps (frames a second).

The frames sit side by side in one image, so `love.graphics.newImage` would draw all of them at once, squeezed into one box. [cupid.sprite](/docs/cupid#cupid-sprite-path) reads the frames, and the fps that you set in the sprite editor. Load the coin with it:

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

To pick a frame, the game needs to know how long it has been running. Add this under the other variables:

```lua
local time = 0 -- how long the game has run, in seconds
```

And count it up in `love.update`:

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

This function draws the frame for the time now. Put it under `drawSprite`:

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

`time * sprite.fps` grows by `fps` every second, so `math.floor` of it counts frames: 0, 1, 2 and so on. `%` gives the remainder after dividing by the number of frames, so with 6 frames it goes 0, 1, 2, 3, 4, 5, 0, 1… Adding 1 makes it go from 1 to 6, because Lua lists start at 1. `sprite.quads[frame]` is the part of the image that holds that frame, and `love.graphics.draw` draws only that part when you give it one.

Last, draw the coin with it:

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

> **Try it:** Set the fps to 4 in the sprite editor, then to 16, and run the game each time. The code doesn't change: `cupid.sprite` reads the fps from the image.

::: checkpoint

## Step 9: Slimes

Draw two more sprites, 16 by 16: `slime.png` (ours is a green blob) and `heart.png`.

Slimes go in a list, like walls. The player gets three hearts, and `hurtTime` stops a slime from taking them all at once: after a hit, the player is safe until it reaches 0. Change the variables under the walls to these:

```lua
local coin
local slimes = {}

local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Each slime is a box with a speed across (`vx`) and down (`vy`). This function adds one somewhere free, at least 250 pixels from the player, so that it can't hit you right away. Put it under `placeCoin`:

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

`math.abs` drops the minus sign from a number, so `math.abs(slime.x - player.x)` is how far apart they are across, whichever one is further left. Each slime starts out moving 120 pixels a second, and each `if` flips one direction at random. `table.insert` adds the slime to the end of the list.

Load the new images, and add two slimes:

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

`love.update` would get long with slimes in it, so its parts go in their own functions, with names that say what they do. Put both of these under `love.load`. The first one is the player's code from `love.update`, plus one new thing: every 5 coins, a new slime. `score % 5` is the remainder after dividing by 5, so it's 0 at 5, 10, 15 and so on:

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

The second one moves every slime with `cupid.move`, and uses what it gives back. When a slime bumps a wall on its left or right, it turns around across; on its top or bottom, it turns around up and down. That makes it bounce:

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

Now `love.update` counts `hurtTime` down and calls the two functions:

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

And `love.draw` draws the slimes and the hearts. The player blinks while `hurtTime` is above 0: `math.floor(hurtTime * 10)` counts tenths of a second, and the player is only drawn when that count is even.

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

![Three slimes in the room, and one heart left](images/step-09.png)

At 0 hearts, nothing happens yet. That's the next step.

> **Try it:** Make the slimes faster, or start with one slime instead of two.

::: checkpoint

## Step 10: Start and game over

The game should start on a title screen, end at 0 hearts, and start again when you press [[Space]]. `state` says which of those it's doing. Add it to the variables:

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

And a bigger font for titles:

```lua
local images = {}
local font, bigFont
```

A function that puts everything back the way it is at the start. Put it under `addSlime`:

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

`slimes = {}` makes a new, empty list, and the old slimes are gone.

In `love.load`, load the big font, and take out the two slimes, since `startGame` adds them now. `cupid.input.bind` makes a new action called `"start"`, for [[Space]], [[Enter]] or a gamepad's A button:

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

When the last heart goes, the game is over:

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

`love.update` only moves things while you play. On the title and game over screens, it waits for the start action instead. `cupid.input.pressed` is only true in the update when the key goes down, so holding [[Space]] doesn't start game after game.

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

A function that writes a line of text in the middle of the screen. `printf` lines text up in a space that's `WIDTH` pixels wide. Put it above `love.draw`:

```lua
-- Writes a line of text in the middle of the screen, across.
local function drawCentered(text, y, f)
  love.graphics.setFont(f)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end
```

And `love.draw` draws a box with text on it when you aren't playing:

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

![The title screen](images/step-10.png)

You have a whole game now. The last two steps add sound and keep your best score.

::: checkpoint

## Step 11: Sound and music

In the file panel, click **+ Sound effect** and name it `coin.sfx`. In the sound editor, click the **Pickup / coin** preset until you like what you hear, and play with the sliders. When the editor saves a sound, it also writes `sfx/coin.wav` next to it, and that's the file that the game plays. Make one more the same way: `hurt.sfx` (try **Hit / hurt**).

For music, click **+ Song** and name it `theme.song`. A new song starts with a short tune. Press play to hear it, and click the grid to add or take away notes. A few bars that loop are enough. It saves as `music/theme.wav`.

Add `sounds` and `music` to the variables:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
```

A function that plays a sound from the start, even if it's still playing from last time. Put it under `drawSprite`:

```lua
-- Plays a sound from the start, even if it's still playing.
local function play(sound)
  sound:stop()
  sound:play()
end
```

Load the sounds and start the music in `love.load`. `"static"` loads a short sound into memory; `"stream"` reads a long one bit by bit while it plays.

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

Then play the sounds when you get a coin, and when a slime hits you:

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

> **If it doesn't work:** Browsers only play sound after you click the page, so click the game if it's quiet. If a sound file is missing, check the file panel: you need the `.wav` files, which the editor writes when it saves each `.sfx` and `.song`.

::: checkpoint

## Step 12: Remember the best score

`cupid.save` keeps a value after the game closes, and `cupid.load` gets it back the next time. Add `best` to the variables:

```lua
local coin
local slimes = {}

local state = "title" -- "title", "play" or "over"
local score = 0
local best = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

Load it when the game starts. `cupid.load("best", 0)` gives the value that you saved as `"best"`, or 0 if there isn't one yet:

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

Save it at game over, when you beat it:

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

And show it on the title and game over screens:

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

Play a round, then press [[F5]] to run the game again: your best score is still there. On the Cupid site, scores are kept in the browser of whoever plays your game.

::: checkpoint

## You made a game

From a blank project, you made a game with sprites, sound and music. Along the way you used:

- `love.load`, `love.update` and `love.draw`, the three functions that every LÖVE game is built on
- variables, tables, and lists of tables
- `if`, `for` and `while` loops, and your own functions
- animation, with frames from the sprite editor and `cupid.sprite`
- collisions, both written yourself and with `cupid.move`
- random numbers, a timer, game states, and saving with `cupid.save`

Now make it yours. Here are some ideas, without the code: that's the fun part.

- **Your own room.** Move the walls around, or make a few rooms and pick one at random in `startGame`.
- **A chaser.** A slime that moves toward the player instead of bouncing.
- **A clock.** 60 seconds to get as many coins as you can.
- **Power-ups.** Now and then, a heart to pick up, or a few seconds of extra speed.

When you're stuck, the [cupid.lua reference](/docs/cupid) lists everything that the helper library can do, and the [LÖVE wiki](https://love2d.org/wiki/Main_Page) lists everything that LÖVE can do. To compare your game with ours, the editor has the finished Coin Chase under **New project**.

When it's ready, ship it: put your code on GitHub and press **Publish** in the editor. [How it works](/#how) explains what happens next.
