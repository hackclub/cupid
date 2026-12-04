# Make your first game

For your first game, you're going to build **Coin Chase** in Lua using LÖVE. You play as a pink square dodging bouncing slimes and grabbing spinning coins in a walled room. Along the way you'll learn how drawing, movement, collisions, animated sprites, sound, and saving all fit together.

![Coin Chase mid-game: the pink player sprite on the left, a gold coin in the center, three green slimes, dark purple walls, "Coins: 8" on the top left, and two hearts on the top right](images/finished.png)

Every step leaves you with a runnable game, and the editor saves your project in your browser automatically, so you can take a break whenever you want and come back later.

## Before you start

You don't need any coding experience to follow this guide. Open the [editor](/editor/) in another tab if it isn't open already, and type the code yourself instead of trying to copy it. Typing forces you to actually read every line, and learning to spot your own typos is a big part of coding.

If you run into issues, don't be afraid to ask in [#cupid-help](https://hackclub.enterprise.slack.com/archives/C0CPBU1H4P4) on the Hack Club Slack! You can also expand the checkpoint at the bottom of any step to compare your whole `main.lua`, or search up any functions and terms you don't recognize on the [LÖVE wiki](https://love2d.org/wiki/Main_Page).

A few quick things about the editor:

- Press [[F5]] (or click **Run**) to save and run your game on the right. Once it's running, click inside the game screen before pressing keys so it picks up your input.
- The **console** below the game prints errors (with the file and line number, like `main.lua:12`) along with anything you pass to `print()`.
- Lines starting with `--` are **comments**. Lua skips them completely, so they don't run any code. Feel free to write your own comments as notes to make your code easier to read later.

## Step 1: Draw a square

If you clicked **Follow the first guide** inside the editor, your blank **Coin Chase** project is already open. If not, open the [editor](/editor/), choose **Blank game** on the **Make a game** screen, name it Coin Chase, and click **Start**. Already have another project open? Click its name in the top bar, choose **Blank** under **New project**, name it Coin Chase, and click **Create**.

You'll start with two files in the left panel, `main.lua` and `conf.lua`. `conf.lua` is LÖVE configuration that runs before the game window opens, letting you set things like the title and window size. Open `conf.lua` and make sure it looks like this:

```lua conf.lua
function love.conf(t)
  t.window.title = "Coin Chase"
  t.window.width = 800
  t.window.height = 600
end
```

Now open `main.lua`, which is where your game code lives. Delete the starter code already in it and type:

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

Press [[F5]] (or click **Run**) to see it in action! While your game runs, LÖVE automatically calls `love.draw` about 60 times a second to repaint the screen. Inside `love.draw`, `clear` paints the entire background purple, and `rectangle` draws a pink square on top of it right in the middle.

![A flat pink square centered on a purple screen](images/step-01.png)

Those four numbers in `love.graphics.rectangle("fill", 384, 284, 32, 32)` are the square's `x` and `y` position (its top-left corner) followed by its width and height (`32` by `32`). In LÖVE, coordinates are measured in pixels starting from `(0, 0)` at the **top-left** corner of the window, so `x` goes up as you move right and `y` goes up as you move *down*. Since our window is 800 by 600, placing a 32-pixel square at `(384, 284)` puts it dead center (`800 / 2 - 32 / 2 = 384`, and `600 / 2 - 32 / 2 = 284`).

The three numbers inside `clear` and `setColor` are red, green, and blue values between `0` (none) and `1` (full brightness). Full red (`1`), a little green (`0.36`), and some blue (`0.6`) mix together into pink. Once you call `setColor`, that color stays active for everything you draw afterward until you call `setColor` again.

> **Try it:** Change the square to yellow (high red and green, zero blue) and make it bigger, say `80` by `80`. Run the game to see it change, then put the numbers back before moving on.

::: checkpoint

## Step 2: Move the square

To make the square move, we can't leave its coordinates hardcoded as `384` and `284`. Those numbers need to change while the game is running, which means storing them in a variable.

Put this line near the top of `main.lua`, right below the two comment lines:

```lua
local player = { x = 384, y = 284, w = 32, h = 32, speed = 200 }
```

`local` creates a **variable**, a named place to store a value. Instead of making five separate variables (`playerX`, `playerY`, and so on), we put all of the player's data inside a Lua **table** using curly braces `{}`. That lets us read or update any piece of it with a dot: `player.x` and `player.y` for its position, `player.w` and `player.h` for its size, and `player.speed` for how many pixels it moves per second.

Next, we need to update `player.x` and `player.y` whenever you hold an arrow key. Just like LÖVE calls `love.draw` every frame to paint the screen, it calls `love.update(dt)` right before each `love.draw` so you can check input and move things around. Add `love.update` between `local player` and `love.draw`:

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

Every frame, `dx` and `dy` start at `0` so the player stays still unless a key is held. Each `if` asks LÖVE whether an arrow key is pressed: left makes `dx` negative (heading toward `0` on the left edge), right makes it positive, and up and down do the same for `dy`. At the end, we add `dx` and `dy` onto `player.x` and `player.y`.

What's `dt`? It stands for **delta time**, the fraction of a second since the last update (around `0.016` at 60 FPS). If we just added `3` pixels per frame without `dt`, someone with a 144 Hz monitor would zoom around more than twice as fast as someone on a 60 Hz laptop. Multiplying `player.speed * dt` ties movement to real time so the square always moves 200 pixels per second on any screen.

If you run the game right now, though, the square still won't move! `player.x` and `player.y` are changing, but `love.draw` is still drawing the square at the fixed numbers `384, 284`. Change `love.draw` to use `player`'s fields instead:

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

> **If it doesn't work:** An error like `attempt to index global 'player' (a nil value)` means Lua hit a line that uses `player` before `player` existed. Check your spelling, and make sure `local player = ...` sits **above** `love.update` and `love.draw`, since Lua reads your file from top to bottom.

> **Try it:** Set `speed` to `600`, then down to `50`, running the game each time to feel the difference. Put it back at `200` when you're done.

::: checkpoint

## Step 3: Draw a sprite

Let's swap the plain rectangle for some actual pixel art using the built-in sprite editor.

In the file panel on the left, click **+ Sprite** and name it `player.png`. The editor makes `sprites/player.png` and opens the sprite canvas. A new sprite starts at 32 by 32 pixels, which takes a while to fill in, so shrink it to 16 by 16 by clicking **Size**, picking **16**, and clicking **Apply**.

Draw whatever you want for your character. Ours is just a pink square with a bright corner pixel and darker shading on the bottom-right edges, so keep it as simple as you like. Fill most of the 16 by 16 grid, because our code is going to scale it to match the player's 32 by 32 box. Your drawing saves automatically when you run the game.

To load `sprites/player.png` in `main.lua`, start by adding an empty `images` table right under `local player` so we have one place to store all our sprites as the game grows:

```lua
local images = {}
```

Since our sprite is 16 by 16 pixels and the player box is 32 by 32, we need to scale the image up when drawing it. Add a `drawSprite` function right under `local images = {}` so we don't have to repeat that scaling math every time we draw a sprite:

```lua
-- Draws an image to fill a box, whatever size you drew it in the sprite
-- editor.
local function drawSprite(image, box)
  local scaleX = box.w / image:getWidth()
  local scaleY = box.h / image:getHeight()
  love.graphics.draw(image, box.x, box.y, 0, scaleX, scaleY)
end
```

`love.graphics.draw` takes the image, its `x` and `y` position, rotation in radians (`0` means upright), and horizontal and vertical scale. Dividing `box.w` (`32`) by `image:getWidth()` (`16`) gives a `scaleX` of `2`, doubling the sprite to fit the box. If you ever keep a 32 by 32 canvas instead, it calculates `1` and still fits.

Next we have to load the PNG file. We only want to load images once at startup rather than 60 times a second inside `love.draw`, and that's what LÖVE's third main callback, `love.load()`, is for. Put it under `drawSprite`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.player = love.graphics.newImage("sprites/player.png")
end
```

Setting the default filter to `"nearest"` tells LÖVE not to blur pixels together when scaling images up, keeping pixel art sharp.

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

> **Why?** `setColor` tints images too by multiplying each pixel's color with whatever color is active. Setting it to white (`1, 1, 1`) leaves your sprite in its original colors. Try changing it to pink for a second if you want to see the tint effect.

> **If it doesn't work:** `Could not open file sprites/player.png` means the name, folder, or capitalization doesn't match. Check the file panel to make sure your file is lowercase `player.png` inside `sprites`.

::: checkpoint

## Step 4: Add walls

Right now your character floats in an empty void and can walk straight off the edge of the window. Let's build a room with walls around the border and a few blocks inside to weave around.

First, put the window size in two variables right above `local player` so we don't have to keep repeating `800` and `600` when positioning the outer walls:

```lua
local WIDTH, HEIGHT = 800, 600
```

We write `WIDTH` and `HEIGHT` in ALL CAPS by convention because those values never change while the game runs.

Each wall is a rectangle with `x`, `y`, `w`, and `h`, just like `player`. Because we want ten walls, we can put all ten boxes into a **list** (a table of unnamed values in order). Add `walls` right under `local player`:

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

The first four boxes make a 40-pixel border around the edges of the window. For instance, placing the right wall at `WIDTH - 40` with a width of `40` lines it up flush against the right edge. The other six boxes create obstacles inside the room.

To draw all ten walls without repeating `love.graphics.rectangle` ten times, we can loop through `walls` with a `for` loop inside `love.draw`:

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

On each pass of the loop, `ipairs(walls)` gives us two values, the wall's index number (`1`, `2`, `3`, and so on) and the `wall` table itself. Since we don't need the index here, we put `_` as a placeholder name. And this is where `setColor(1, 1, 1)` really earns its keep: without resetting to white after drawing the dark purple walls, your player sprite would get tinted dark purple too!

![The purple room surrounded by dark border walls, with six interior walls and the player sprite in the middle](images/step-04.png)

Try running the game and walking into a wall. You pass straight through it because drawing a rectangle only puts pixels on the screen; LÖVE doesn't know those boxes are supposed to be solid. Let's fix that next.

> **Try it:** Add an eleventh wall somewhere in the room. Make sure there's a comma after the closing `}` of the wall before it.

::: checkpoint

## Step 5: Stop at walls

To make walls solid, our game has to check whether the player's box overlaps any wall.

Picture two rectangles on screen, `box` and `wall`. Horizontally, they overlap when `box` starts to the left of where `wall` ends (`box.x < wall.x + wall.w`) **and** `wall` starts to the left of where `box` ends (`wall.x < box.x + box.w`). If either of those is false, one box is completely off to the left or right of the other, so they can't be touching.

The vertical check is the exact same idea with `y` and `h`. When all four checks are true at once, the two boxes overlap. Add a `hitsWall` function right under `drawSprite` to test a box against every wall in the room:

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

As soon as the loop finds one wall overlapping `box`, `return true` exits `hitsWall` immediately. If it checks every wall without a hit, it reaches the bottom and returns `false`. Using `<` instead of `<=` means touching edges don't count as being *inside* a wall, so you can stand right up against one without getting stuck.

Now we can use `hitsWall` in `love.update`. Move the player horizontally first, and if that lands inside a wall, undo the horizontal move. Then do the exact same thing vertically:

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

> **Why?** Checking horizontal and vertical movement one axis at a time is what lets you slide. If we moved both `x` and `y` at once and undid both on a hit, pressing diagonally into a wall would stop you dead instead of letting you keep moving along the open axis.

Look really closely where you stop against a wall, though, and you'll spot a tiny sliver of purple gap. Each frame moves you roughly 3 pixels, so if you're only 2 pixels away from a wall, the next 3-pixel step enters the wall and gets completely canceled, leaving you stuck 2 pixels short. Try setting `speed` to `1000` for a moment to see that gap get huge, then change it back to `200`.

::: checkpoint

## Step 6: Switch to cupid.lua

Writing `hitsWall` by hand works, and it also shows why collision code gets tricky fast. Fixing that leftover gap against walls (plus stopping really fast objects from skipping clean through thin walls in one frame) takes a bunch of extra math.

Instead of doing all that by hand, you can use [cupid.lua](/docs/cupid), our LÖVE helper library! It's automatically bundled into every Cupid project and simplifies tedious stuff like movement, collision, input, animated sprites, and saving. Import it near the top of `main.lua`, right below the two comment lines:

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

`cupid.update(dt)` refreshes Cupid's input state every frame, so it always goes at the top of `love.update`. After that, `cupid.input.axis("left", "right")` replaces our old `if` checks by returning `-1` while you hold left, `1` while you hold right, and `0` when you hold neither. It works with arrow keys, [[W]] [[A]] [[S]] [[D]], and a gamepad d-pad automatically.

Then [cupid.move](/docs/cupid#cupid-move-box-dx-dy-solids) moves `player` against `walls` the same way your code did, except it pushes you right up flush against each wall (no more gap!) and steps in small increments so fast objects can't skip through thin walls. It also returns a table telling you which sides bumped into a wall, which we'll use in Step 9 to make slimes bounce.

Hit [[F5]] and test moving around with [[W]] [[A]] [[S]] [[D]] or the arrow keys. You should slide cleanly right up against every wall.

> **Why?** Why write `hitsWall` first if `cupid.move` was here all along? Because now `cupid.move` isn't a mystery box. You already know how box overlap and separate-axis sliding work underneath, so if you ever want behavior it doesn't include (like pushing crates or one-way platforms), you know how to code it yourself.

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

Writing `local coin` without an `=` sets it to `nil`, Lua's value for "nothing." That's fine because we'll spawn the first coin inside `love.load`.

We also need a font to print the score on screen, so add `font` right under `local images = {}`:

```lua
local images = {}
local font
```

### Pick a free spot for each coin

When a coin spawns, it should land somewhere random in the room, never stuck inside a wall where you couldn't reach it. Add `freeSpot` right under `drawSprite` to keep trying random positions until it finds one that doesn't touch any wall:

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

`while true do` loops forever until `return box` breaks out of both the loop and the function as soon as an open spot turns up. Inside the loop, `love.math.random(0, WIDTH - w)` picks a random whole number that keeps the whole box inside the window, and `cupid.overlaps(box, wall)` runs the same box overlap check you wrote in Step 5. If the box hits any wall, `free` becomes `false` and the loop rolls a new spot.

We also don't want a brand-new coin spawning right on top of the player. Add `placeCoin` right under `freeSpot` to keep asking for a 32 by 32 spot until it lands away from `player`:

```lua
-- Puts the coin somewhere new, but not on the player.
local function placeCoin()
  repeat
    coin = freeSpot(32, 32)
  until not cupid.overlaps(coin, player)
end
```

Unlike `while`, a `repeat ... until` loop always runs its body once first, then checks the condition at the bottom and keeps repeating until that condition becomes true.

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

Finally, draw the coin and the score counter inside `love.draw`. In `"Coins: " .. score`, Lua's `..` operator glues text and numbers together, turning `"Coins: "` and `2` into `"Coins: 2"`. Drawing it at `(48, 9)` puts the text right on top of the dark upper wall:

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

Open `sprites/coin.png` from the file panel. An animation is just a row of same-sized frames shown one after another. Below the canvas, click **Duplicate frame** to copy your circle into frame 2, then erase a pixel or two from the left and right sides so it looks slightly turned.

Repeat that twice more until frame 4 is a thin vertical edge seen from the side. To make the spin loop smoothly back to face-on, duplicate frame 3 and frame 2 in reverse order so you end up with 6 frames total. Turn on **Onion skin** if you want to see a faint outline of the previous frame behind the current one while you edit. Hit play to preview it, and set the speed to `8` fps.

When the sprite editor saves an animated sprite, it packs all 6 frames side by side into one wide PNG. That means `love.graphics.newImage` would squash all 6 frames together into one box! Instead, [cupid.sprite](/docs/cupid#cupid-sprite-path) splits the strip into separate frames and reads the `fps` speed you saved in the file. Switch the coin line in `love.load` to use `cupid.sprite`:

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

To figure out *which* frame of the spin to draw at any moment, the game needs to know how long it has been running. Add a `time` variable right under `local score = 0`:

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

That `frame` line is doing three small calculations from left to right:

- `time * sprite.fps` counts how many animation frames have passed since the game started, and `math.floor(...)` drops the decimal part to give a whole number (`0, 1, 2, 3...`).
- `% sprite.frames` (the **modulo** operator) takes the remainder after dividing by the number of frames. With 6 frames, that loops endlessly through `0, 1, 2, 3, 4, 5, 0, 1...`.
- `+ 1` shifts that range to `1` through `6`, because Lua lists start counting at `1` instead of `0`.

Passing `sprite.quads[frame]` to `love.graphics.draw` tells LÖVE to cut out and draw just that single frame from the PNG strip.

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

Back in `main.lua`, we need a list to store our slimes (just like `walls`), a `hearts` counter starting at `3`, and a short grace timer called `hurtTime`. Without `hurtTime`, remember that `love.update` runs 60 times a second, so touching a slime for even a split second would wipe out all three hearts instantly. Update the variables between `walls` and `local time = 0`:

```lua
local coin
local slimes = {}

local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player
```

### Spawn slimes safely

Just like coins, slimes shouldn't spawn right on top of you, otherwise you'd get hit before you could react. Add `addSlime` right under `placeCoin` to find a free spot at least 250 pixels away, pick a random diagonal velocity at `120` pixels per second (`vx` and `vy`), and add the new slime to `slimes`:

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

In the `until` line, `math.abs` drops any minus sign so `math.abs(slime.x - player.x)` gives the horizontal distance between the slime and the player no matter which side it's on. After that, `love.math.random(2)` rolls either `1` or `2` like a coin flip to randomly flip `vx` or `vy` negative, and `table.insert(slimes, slime)` appends the slime to the end of the `slimes` list.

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

Putting player movement, coins, slime bouncing, and damage all directly inside `love.update` would get cramped fast, so let's split the player and slime code into two helper functions right below `love.load`.

First, `updatePlayer` keeps our existing movement and coin pickup code, plus one twist to make the game harder over time: every 5 coins (`score % 5 == 0`, true at 5, 10, 15, and so on), another slime spawns:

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

Next, put `updateSlimes` right under `updatePlayer`. Remember in Step 6 how `cupid.move` returns which sides bumped a wall? If a slime hits a wall on its left or right, flipping `slime.vx` makes it bounce back horizontally, and flipping `slime.vy` on an up or down hit bounces it vertically. After moving each slime, we also check if it touched the player while `hurtTime` is up:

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

While `hurtTime` is above `0`, `math.floor(hurtTime * 10)` counts tenths of a second, and `% 2 == 0` is only true on even tenths. Skipping `drawSprite` on the odd tenths makes the player blink like a classic arcade game.

At the bottom, `for i = 1, hearts do` is a numeric `for` loop that counts `i` from `1` up to `hearts`, stepping 36 pixels further left along the top wall for each heart.

![Two green slimes bouncing in the room, a spinning coin on the left, "Coins: 4", and two hearts left](images/step-09.png)

Try running the game and dodging the slimes while grabbing coins. If you lose all three hearts, though, nothing actually stops you yet. Let's add a title screen and a game over screen next.

> **Try it:** Make the slimes faster than `120`, or change `love.load` to start with one slime (or four) instead of two.

::: checkpoint

## Step 10: Title and game over screens

Games usually keep track of which screen you're on with a **state** variable, just a short string saying what the game is doing right now. For Coin Chase, we want `"title"` before you start, `"play"` during a round, and `"over"` once your hearts hit `0`.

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

Because players start a round from the title screen and restart again from game over, it makes sense to keep all the reset code in one function. Add `startGame` right under `addSlime`:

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

Assigning `slimes = {}` clears out all the slimes from the last round by replacing the list with a fresh empty table before spawning two new ones.

Update `love.load` to load `bigFont` at size `48` and remove the two `addSlime()` calls (since `startGame` spawns them when you start playing). We'll also use `cupid.input.bind` to map [[Space]], [[Enter]], and a gamepad's A button onto one `"start"` action:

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

Then update `love.update` so the player and slimes only move while `state == "play"`. On the title and game over screens, `elseif` waits for `cupid.input.pressed("start")` instead. Using `pressed` (which is only true on the exact frame a key goes down) stops holding [[Space]] from restarting round after round:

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

To center lines of text horizontally without repeating the alignment arguments, add a small `drawCentered` helper right above `love.draw`. `love.graphics.printf` works like `print`, except it wraps and aligns text inside a width (`WIDTH`):

```lua
-- Writes a line of text in the middle of the screen, across.
local function drawCentered(text, y, f)
  love.graphics.setFont(f)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end
```

Now add the overlay box to the bottom of `love.draw`. Whenever `state ~= "play"` (`~=` means "not equal to" in Lua), we paint a dark rectangle over the middle of the room, reset the color to white, and print either the title screen or the game over screen:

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

In the file panel, click **+ Sound effect** and name it `coin.sfx`. Click the **Pickup / coin** preset until you hear something you like, and play with the sliders if you want to tweak it. When you save `coin.sfx`, the editor also exports `sfx/coin.wav` right next to it, which is the file LÖVE loads. Create a second sound effect named `hurt.sfx` the same way using the **Hit / hurt** preset.

For background music, click **+ Song** and name it `theme.song`. A new song starts with a short tune already filled in. Hit play to listen, click squares on the grid to add or remove notes, and save to write `music/theme.wav`.

### Load and play the audio

Back in `main.lua`, add `sounds` and `music` next to `images` and `font`:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
```

If you call `sound:play()` while a sound is still playing (for example, when you grab two coins back to back), LÖVE ignores the second call until the first one finishes. Add a tiny `play` helper right under `drawAnimated` that stops the sound first so rapid effects always restart cleanly:

```lua
-- Plays a sound from the start, even if it's still playing.
local function play(sound)
  sound:stop()
  sound:play()
end
```

Now load the audio files in `love.load` and start the music looping at half volume (`0.5`) so your sound effects stand out over it. Passing `"static"` keeps short effects in memory so they play with no delay, while `"stream"` reads a longer track in chunks as it plays:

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

Every time you press [[F5]] or reload the page, your best score disappears. `cupid.lua` includes two functions for keeping data across sessions (meaning you can leave the game, come back later, and it'll still be there): `cupid.save(name, value)` stores a value, and `cupid.load(name, default)` reads it back.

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

Load the saved high score inside `love.load`. The second argument (`0`) is the default value returned the first time someone plays, before anything has been saved under `"best"`:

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

When a round ends in `updateSlimes`, check whether `score` beat `best`. If it did, update `best` and save it right away:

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

Keep the [cupid.lua reference](/docs/cupid) and the [LÖVE wiki](https://love2d.org/wiki/Main_Page) handy while you experiment, and drop by [#cupid-help](https://hackclub.enterprise.slack.com/archives/C0CPBU1H4P4) on Slack whenever you want help or feedback.

When you have a game of your own ready, publish it from the editor, then click **Ship this version** on its page to earn coins toward prizes. Check the [FAQ](/#faq) for what counts.
