# Make your first game

In this guide you make **Grumpy Clouds** from a blank project. Grumpy clouds fall from the sky, and Cupid shoots arrows at them to cheer them up before they reach the ground. It's a small game, but it has the parts that almost every game needs: drawing, moving, lists of things, timers, collisions, a score, game over, sound and saving.

![Grumpy Clouds: Cupid on the grass, shooting arrows up at grumpy clouds](images/finished.png)

Every step ends with a game that runs. You can stop after any step and come back later: the editor keeps your project in this browser.

## Before you start

You don't need to know how to code. You need about an hour and a half, a keyboard, and the [editor](/editor/).

**Type the code yourself** rather than copying it. Typing makes you read every line, and you'll learn to spot your own typos, which is a big part of programming. When something doesn't work, compare your code with the whole file at the end of the step: it shows what `main.lua` should look like by then.

A few things about the editor:

- [[F5]] (or the **Run** button) saves your files and runs the game on the right. Click the game before you press keys in it.
- The **console** under the game shows errors and anything that you `print`. Read the error: it names the file and the line, like `main.lua:12`.
- Lines that start with `--` are comments. Lua skips them, so they're notes for people. You can leave them out, but they help you remember what the code does.

## Step 1: A window with something in it

Open the editor, click your project's name at the top, and under **New project** choose **Blank**. Name it Grumpy Clouds and click **Create**.

A blank project has two files. `conf.lua` sets up the window before the game starts. Open it and change it to this:

```lua conf.lua
function love.conf(t)
  t.window.title = "Grumpy Clouds"
  t.window.width = 800
  t.window.height = 600
end
```

`main.lua` is the game itself. It already has a small example in it. Delete all of it, and type this:

```lua
-- Grumpy Clouds
-- Shoot the grumpy clouds with arrows to cheer them up
-- before they reach the ground.
```

```lua
function love.draw()
  -- The sky, the grass, and Cupid (a pink circle for now).
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, 570, 800, 30)
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.circle("fill", 400, 540, 24)
end
```

LÖVE calls `love.draw` about 60 times a second, and everything that it draws is what you see. Press [[F5]]: you get a sky, some grass, and a pink circle that stands in for Cupid until you draw one.

![A blue sky, a strip of green grass and a pink circle](images/step-01.png)

Positions on the screen are pixels. `x` counts from the left edge and `y` counts from the **top**, so a bigger `y` is lower down. The window is 800 pixels wide and 600 tall, so the grass starts at `y` = 570 and the circle sits on it at `x` = 400, the middle.

Colors are three numbers from 0 to 1: how much red, green and blue. `setColor(1, 0.36, 0.6)` is a lot of red, some blue and a little green, which makes pink. Each `setColor` stays in effect for everything drawn after it.

> **Try it:** Make the circle yellow (lots of red and green, no blue), then make it bigger. Put it back as it was before you go on.

::: checkpoint

## Step 2: Move Cupid

To move the circle, you need numbers that change. Put these lines under the comment at the top of `main.lua`:

```lua
local WIDTH, HEIGHT = 800, 600
local SIZE = 48 -- how big things are drawn, in pixels
```

```lua
local player = { x = 400, y = 540, speed = 300 }
```

`local` makes a **variable**: a name for a value. `WIDTH`, `HEIGHT` and `SIZE` are in capitals because they never change. `player` is a **table**: one value that holds several named ones. `player.x` is Cupid's position across the screen, and `player.speed` is how many pixels Cupid moves in one second.

Next, a function that moves Cupid when you hold a key. Put it under the variables:

```lua
local function updatePlayer(dt)
  if love.keyboard.isDown("left", "a") then
    player.x = player.x - player.speed * dt
  end
  if love.keyboard.isDown("right", "d") then
    player.x = player.x + player.speed * dt
  end
  -- Stay on the screen.
  player.x = math.max(SIZE / 2, math.min(WIDTH - SIZE / 2, player.x))
end
```

Then call it from `love.update`, which LÖVE calls once before each `love.draw`:

```lua
function love.update(dt)
  updatePlayer(dt)
end
```

`dt` is the time since the last update, in seconds: about 0.016. Moving by `speed * dt` each update adds up to `speed` pixels a second, whether the computer runs the game at 30 or 144 updates a second.

The last line of `updatePlayer` keeps Cupid on the screen. `math.min` gives the smaller of two numbers, so `player.x` can't go past the right edge; `math.max` gives the bigger one, so it can't go past the left edge either.

Last, draw the circle where the player is, instead of at 400, 540:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.circle("fill", player.x, player.y, SIZE / 2)
end
```

Press [[F5]], click the game, and hold the arrow keys (or [[A]] and [[D]]).

> **If it doesn't work:** An error like `attempt to index global 'player' (a nil value)` means that Lua doesn't know `player` where you used it. Check the spelling, and check that the `local player` line is **above** the functions that use it: Lua reads the file from top to bottom.

> **Try it:** Change `speed` to 600, then to 50. Which feels best?

::: checkpoint

## Step 3: Draw Cupid

Time for some art. In the file panel, click **+ Sprite** and name the file `cupid.png`. The editor makes `sprites/cupid.png` and opens the sprite editor. Draw Cupid facing right, as simply as you like: a face, wings and a bow is plenty. You can use the whole 32 by 32 grid or just part of it. Your drawing saves when you run the game.

Add a table for images with the other variables at the top:

```lua
local images = {}
```

LÖVE calls `love.load` once, when the game starts. It's where you load files. Put it under the variables:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.cupid = love.graphics.newImage("sprites/cupid.png")
end
```

Now a function that draws any image `SIZE` pixels wide, centered on a spot. Put it under `love.load`:

```lua
-- Draws an image SIZE pixels wide with its middle at x, y, whatever size
-- you drew it in the sprite editor.
local function drawSprite(image, x, y)
  local scale = SIZE / image:getWidth()
  love.graphics.draw(image, x, y, 0, scale, scale, image:getWidth() / 2, image:getHeight() / 2)
end
```

`love.graphics.draw` takes the image, where to draw it, how much to turn it, how much to scale it across and down, and which point of the image goes on `x`, `y`. Half the width and half the height is the middle of the image.

Then draw Cupid instead of the circle:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.cupid, player.x, player.y)
end
```

![Cupid standing on the grass](images/step-03.png)

> **Why?** `setColor(1, 1, 1)` comes before the sprite because the color also tints images. White leaves them as you drew them; try pink to see the difference.

> **If it doesn't work:** `Could not open file sprites/cupid.png` means that the file has a different name or folder. It must be `cupid.png` inside `sprites`, all lowercase.

::: checkpoint

## Step 4: Shoot arrows

Draw an arrow: click **+ Sprite** again, name it `arrow.png`, and draw an arrow that points **up**.

There can be many arrows in the air at once, so they go in a **list**: a table that holds things in order. Add it under `player`:

```lua
local player = { x = 400, y = 540, speed = 300 }
local arrows = {}
```

Load the arrow's image in `love.load`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
end
```

Each arrow is a small table with an `x` and a `y`. `love.keypressed` runs once each time a key goes down, so each press of [[Space]] adds one arrow just above Cupid. Put this under `love.update`:

```lua
function love.keypressed(key)
  if key == "space" then
    table.insert(arrows, { x = player.x, y = player.y - SIZE / 2 })
  end
end
```

`table.insert` adds something to the end of a list. Next, a function that moves every arrow up and removes the ones that have left the screen. Put it under `updatePlayer`:

```lua
local function updateArrows(dt)
  -- Go through the list backwards: then removing an arrow doesn't skip
  -- the one after it.
  for i = #arrows, 1, -1 do
    local arrow = arrows[i]
    arrow.y = arrow.y - 500 * dt
    if arrow.y < -SIZE then
      table.remove(arrows, i)
    end
  end
end
```

`#arrows` is how many arrows the list has. The loop counts from the last one down to the first. `table.remove(arrows, i)` takes an arrow out, and the arrows after it move down a place, so going backwards means none of them gets skipped.

Call it from `love.update`:

```lua
function love.update(dt)
  updatePlayer(dt)
  updateArrows(dt)
end
```

And draw every arrow. `ipairs` goes through a list from the start:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)
end
```

![Arrows flying up from Cupid](images/step-04.png)

> **Try it:** Make the arrows faster. Then make each press shoot two arrows side by side (hint: two `table.insert` lines with different `x`).

::: checkpoint

## Step 5: Grumpy clouds

Draw a grumpy cloud: **+ Sprite**, name it `cloud.png`. Frowning eyebrows help.

Clouds go in a list too, and a **timer** says when the next one comes. Add the list under `arrows`:

```lua
local player = { x = 400, y = 540, speed = 300 }
local arrows = {}
local clouds = {}
```

And the timer under that, with an empty line between them:

```lua
local spawnTimer = 0 -- seconds until the next cloud
```

Load the cloud's image:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
end
```

This function counts the timer down, adds a cloud when it reaches 0 and starts it again, then moves every cloud down at its own speed. Put it under `updateArrows`:

```lua
local function updateClouds(dt)
  -- A new cloud every 1.2 seconds, somewhere along the top.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    table.insert(clouds, { x = love.math.random(SIZE, WIDTH - SIZE), y = -SIZE, speed = love.math.random(60, 120) })
    spawnTimer = 1.2
  end
  for i = #clouds, 1, -1 do
    local cloud = clouds[i]
    cloud.y = cloud.y + cloud.speed * dt
    if cloud.y > HEIGHT + SIZE then
      table.remove(clouds, i)
    end
  end
end
```

`love.math.random(60, 120)` is a random whole number from 60 to 120, so some clouds fall faster than others. They start above the top of the screen (`y = -SIZE`), so they drift in instead of popping up.

Call it from `love.update`, and draw the clouds first, so that arrows and Cupid show on top of them:

```lua
function love.update(dt)
  updatePlayer(dt)
  updateArrows(dt)
  updateClouds(dt)
end
```

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    drawSprite(images.cloud, cloud.x, cloud.y)
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)
end
```

![Grumpy clouds falling toward Cupid](images/step-05.png)

::: checkpoint

## Step 6: Cheer them up

When an arrow touches a cloud, both should go away and you should get a point. To know if they touch, you need the distance between them. Put this function under `drawSprite`:

```lua
-- How far apart two things are. Each one needs an x and a y.
local function distance(a, b)
  local dx = a.x - b.x
  local dy = a.y - b.y
  return math.sqrt(dx * dx + dy * dy)
end
```

`dx` and `dy` are how far apart they are across and down. Together they make a right triangle, and the distance is its long side: the square root of `dx * dx + dy * dy`.

Add `score` and `font` to the variables at the top, so that they look like this:

```lua
local score = 0
local spawnTimer = 0 -- seconds until the next cloud
```

```lua
local images = {}
local font
```

Make the font in `love.load`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
end
```

Now check every cloud against every arrow. Put this under `updateClouds`:

```lua
-- When an arrow touches a cloud, both go away and you get a point.
local function checkHits()
  for i = #clouds, 1, -1 do
    for j = #arrows, 1, -1 do
      if distance(clouds[i], arrows[j]) < SIZE / 2 then
        table.remove(clouds, i)
        table.remove(arrows, j)
        score = score + 1
        break
      end
    end
  end
end
```

When a cloud and an arrow are closer than half of `SIZE`, they touch. `break` stops checking that cloud against the other arrows, since it's gone.

Call it last in `love.update`, and show the score in `love.draw`. `printf` lines text up: this puts it at the right edge, 20 pixels in.

```lua
function love.update(dt)
  updatePlayer(dt)
  updateArrows(dt)
  updateClouds(dt)
  checkHits()
end
```

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    drawSprite(images.cloud, cloud.x, cloud.y)
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)

  love.graphics.setColor(0.2, 0.12, 0.35)
  love.graphics.setFont(font)
  love.graphics.printf("Score: " .. score, 0, 20, WIDTH - 20, "right")
end
```

![The score at the top right as clouds cheer up](images/step-06.png)

> **Try it:** Change `SIZE / 2` in `checkHits` to `SIZE`. Is the game easier or harder? Which feels fair?

::: checkpoint

## Step 7: Hearts and game over

Right now nothing bad happens. Let's give Cupid three hearts, and take one away for each cloud that reaches the grass. Draw a heart: **+ Sprite**, name it `heart.png`.

Change the variables to these. `state` says what the game is doing: playing, or over.

```lua
local state = "play" -- "play" or "over"
local score = 0
local hearts = 3
local spawnTimer = 0 -- seconds until the next cloud
```

```lua
local images = {}
local font, bigFont
```

Load the heart and a big font:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(56)

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
  images.heart = love.graphics.newImage("sprites/heart.png")
end
```

A function that ends the game. Put it under `distance`:

```lua
local function endGame()
  state = "over"
end
```

Then update `updateClouds`: a cloud that reaches the grass now costs a heart, and at 0 hearts the game ends.

```lua
local function updateClouds(dt)
  -- A new cloud every 1.2 seconds, somewhere along the top.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    table.insert(clouds, { x = love.math.random(SIZE, WIDTH - SIZE), y = -SIZE, speed = love.math.random(60, 120) })
    spawnTimer = 1.2
  end
  for i = #clouds, 1, -1 do
    local cloud = clouds[i]
    cloud.y = cloud.y + cloud.speed * dt
    -- A cloud that reaches the grass costs a heart.
    if cloud.y > HEIGHT - 30 then
      table.remove(clouds, i)
      hearts = hearts - 1
      if hearts <= 0 then
        endGame()
      end
    end
  end
end
```

When the game is over, nothing should move, and Space shouldn't shoot. `return` leaves a function early:

```lua
function love.update(dt)
  -- Nothing moves unless you're playing.
  if state ~= "play" then
    return
  end
  updatePlayer(dt)
  updateArrows(dt)
  updateClouds(dt)
  checkHits()
end
```

```lua
function love.keypressed(key)
  if key == "space" and state == "play" then
    table.insert(arrows, { x = player.x, y = player.y - SIZE / 2 })
  end
end
```

Last, a function that writes a line of text in the middle of the screen. Put it above `love.draw`:

```lua
-- Writes a line of text in the middle of the screen.
local function drawText(text, y, chosenFont)
  love.graphics.setFont(chosenFont)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end
```

And draw the hearts and the game over text:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    drawSprite(images.cloud, cloud.x, cloud.y)
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)
  for i = 1, hearts do
    drawSprite(images.heart, 40 + (i - 1) * 50, 40)
  end

  love.graphics.setColor(0.2, 0.12, 0.35)
  love.graphics.setFont(font)
  love.graphics.printf("Score: " .. score, 0, 20, WIDTH - 20, "right")
  if state == "over" then
    drawText("The clouds got through!", 200, bigFont)
    drawText("Score: " .. score, 290, font)
  end
end
```

![Three hearts at the top left](images/step-07.png)

::: checkpoint

## Step 8: Start and play again

The game should start on a title screen, and Space should start it again after game over. The game should also get harder as you score.

`state` now starts as `"title"`, and `best` keeps your best score:

```lua
local state = "title" -- "title", "play" or "over"
local score = 0
local best = 0
local hearts = 3
local spawnTimer = 0 -- seconds until the next cloud
```

A function that puts everything back the way it was at the start. Put it above `endGame`:

```lua
local function startGame()
  player.x = WIDTH / 2
  arrows = {}
  clouds = {}
  score = 0
  hearts = 3
  spawnTimer = 0
  state = "play"
end
```

`arrows = {}` makes a new, empty list, and the old one is forgotten. `endGame` now keeps the best score:

```lua
local function endGame()
  state = "over"
  if score > best then
    best = score
  end
end
```

Space shoots while you're playing, and starts a new game otherwise:

```lua
function love.keypressed(key)
  if key == "space" then
    if state == "play" then
      table.insert(arrows, { x = player.x, y = player.y - SIZE / 2 })
    else
      startGame()
    end
  end
end
```

To make the game harder, the time between clouds shrinks as your score grows. `math.max(0.4, ...)` keeps it from going below 0.4 seconds:

```lua
local function updateClouds(dt)
  -- A new cloud every so often, and sooner as your score goes up.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    table.insert(clouds, { x = love.math.random(SIZE, WIDTH - SIZE), y = -SIZE, speed = love.math.random(60, 120) })
    spawnTimer = math.max(0.4, 1.2 - score * 0.03)
  end
  for i = #clouds, 1, -1 do
    local cloud = clouds[i]
    cloud.y = cloud.y + cloud.speed * dt
    -- A cloud that reaches the grass costs a heart.
    if cloud.y > HEIGHT - 30 then
      table.remove(clouds, i)
      hearts = hearts - 1
      if hearts <= 0 then
        endGame()
      end
    end
  end
end
```

And the title screen:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    drawSprite(images.cloud, cloud.x, cloud.y)
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)
  for i = 1, hearts do
    drawSprite(images.heart, 40 + (i - 1) * 50, 40)
  end

  love.graphics.setColor(0.2, 0.12, 0.35)
  love.graphics.setFont(font)
  love.graphics.printf("Score: " .. score, 0, 20, WIDTH - 20, "right")
  if state == "title" then
    drawText("Grumpy Clouds", 200, bigFont)
    drawText("Arrow keys to move, Space to shoot", 290, font)
    drawText("Press Space to start. Best: " .. best, 330, font)
  elseif state == "over" then
    drawText("The clouds got through!", 200, bigFont)
    drawText("Score: " .. score .. "    Best: " .. best, 290, font)
    drawText("Press Space to play again", 330, font)
  end
end
```

![The title screen](images/step-08.png)

You have a whole game now. The last two steps add sound and keep your best score.

::: checkpoint

## Step 9: Sound and music

In the file panel, click **+ Sound effect** and name it `shoot.sfx`. In the sound editor, click the **Laser / shoot** preset until you like what you hear, and play with the sliders. When the editor saves a sound, it also writes `sfx/shoot.wav` next to it, and that's the file that the game plays.

Make two more the same way: `cheer.sfx` (try **Pickup / coin**) and `hurt.sfx` (try **Hit / hurt**).

For music, click **+ Song** and name it `theme.song`. A new song starts with a short tune on four channels: lead, bass, drums and pad. Press play to hear it, and click the grid to add or remove notes. A few bars that loop are enough. It saves as `music/theme.wav`.

Add `sounds` and `music` to the variables at the top, so that they look like this:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
```

A function that plays a sound from the start, even if it's still playing from last time. Put it under `distance`:

```lua
-- Plays a sound from the start, even if it's already playing.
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
  bigFont = love.graphics.newFont(56)

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  sounds.shoot = love.audio.newSource("sfx/shoot.wav", "static")
  sounds.cheer = love.audio.newSource("sfx/cheer.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()
end
```

Then play the sounds where things happen: when you shoot, when a cloud cheers up, and when one reaches the grass.

```lua
function love.keypressed(key)
  if key == "space" then
    if state == "play" then
      table.insert(arrows, { x = player.x, y = player.y - SIZE / 2 })
      play(sounds.shoot)
    else
      startGame()
    end
  end
end
```

```lua
-- When an arrow touches a cloud, both go away and you get a point.
local function checkHits()
  for i = #clouds, 1, -1 do
    for j = #arrows, 1, -1 do
      if distance(clouds[i], arrows[j]) < SIZE / 2 then
        table.remove(clouds, i)
        table.remove(arrows, j)
        score = score + 1
        play(sounds.cheer)
        break
      end
    end
  end
end
```

```lua
local function updateClouds(dt)
  -- A new cloud every so often, and sooner as your score goes up.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    table.insert(clouds, { x = love.math.random(SIZE, WIDTH - SIZE), y = -SIZE, speed = love.math.random(60, 120) })
    spawnTimer = math.max(0.4, 1.2 - score * 0.03)
  end
  for i = #clouds, 1, -1 do
    local cloud = clouds[i]
    cloud.y = cloud.y + cloud.speed * dt
    -- A cloud that reaches the grass costs a heart.
    if cloud.y > HEIGHT - 30 then
      table.remove(clouds, i)
      hearts = hearts - 1
      play(sounds.hurt)
      if hearts <= 0 then
        endGame()
      end
    end
  end
end
```

> **If it doesn't work:** Browsers only play sound after you click the page, so click the game if it's quiet. If a sound file is missing, check the file panel: you need the `.wav` files, which the editor writes when it saves each `.sfx` and `.song`.

::: checkpoint

## Step 10: Remember the best score

The best score is gone each time the game starts again. Cupid comes with a small helper library, [cupid.lua](/docs/cupid), and it can keep values between runs. Put this line at the very top of `main.lua`, under the comment:

```lua
local cupid = require("cupid")
```

Load the best score when the game starts. `cupid.load("best", 0)` gives the value that you saved as `"best"`, or 0 if there isn't one yet:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(56)

  images.cupid = love.graphics.newImage("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
  images.heart = love.graphics.newImage("sprites/heart.png")

  sounds.shoot = love.audio.newSource("sfx/shoot.wav", "static")
  sounds.cheer = love.audio.newSource("sfx/cheer.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()

  -- The best score from the last time you played (0 the first time).
  best = cupid.load("best", 0)
end
```

And save it whenever you beat it:

```lua
local function endGame()
  state = "over"
  if score > best then
    best = score
    cupid.save("best", best)
  end
end
```

Play a round, then press [[F5]] to run the game again: your best score is still there. On the Cupid site, scores are kept in the browser of whoever plays your game.

![The finished game](images/finished.png)

::: checkpoint

## You made a game

From a blank project, you made a game with sprites, sound and music. Along the way you used:

- `love.load`, `love.update` and `love.draw`, the three functions that every LÖVE game is built on
- variables, tables, and lists of tables
- `if`, `for` loops, and your own functions
- timers, random numbers and collisions
- game states, and saving with `cupid.save`

Now make it yours. Change the art, the colors and the speeds. Maybe clouds should zigzag, or Cupid should move up and down too. When you're stuck, the [LÖVE wiki](https://love2d.org/wiki/Main_Page) lists everything that LÖVE can do.

Ready for more? [Add to your game](/guides/grow-your-game) shows how to add new features to Grumpy Clouds, like storm clouds and aiming with the mouse. The [cupid.lua reference](/docs/cupid) lists everything else that the helper library can do, like named input actions and smooth movement. If you'd rather compare your game with ours, the editor has the finished Grumpy Clouds under **New project**.
