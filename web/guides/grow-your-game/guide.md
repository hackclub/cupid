# Add to your game

Most of making a game is adding to one that already works: a new enemy, a new way to play, something that makes it feel better. In this guide you add four things to Grumpy Clouds, one at a time, and the game runs after each one.

![Storm clouds among the grumpy clouds, and hearts floating up](images/finished.png)

## Before you start

You need the Grumpy Clouds game from [Make your first game](/guides/first-game). If you made your own changes to it, that's fine: the steps say what to change and where, so you can fit them into your version.

If you didn't do the first guide, open the [editor](/editor/), click your project's name at the top, and under **New project** choose **Grumpy Clouds**. Read through its `main.lua` before you start, so you know where things are.

Each step only shows the parts of `main.lua` that change. As before, the end of each step shows the whole file.

## Step 1: Hearts that float up

When a cloud cheers up, it should leave a heart behind that floats up and fades. Like arrows and clouds, these hearts go in a list. Add it under `clouds`:

```lua
local player = { x = 400, y = 540, speed = 300 }
local arrows = {}
local clouds = {}
local cheers = {} -- hearts that float up where a cloud cheered up
```

A new game starts with no hearts floating, so `startGame` empties this list too:

```lua
local function startGame()
  player.x = WIDTH / 2
  arrows = {}
  clouds = {}
  cheers = {}
  score = 0
  hearts = 3
  spawnTimer = 0
  state = "play"
end
```

In `checkHits`, add a heart where the cloud was, **before** the cloud is removed from the list:

```lua
-- When an arrow touches a cloud, both go away and you get a point.
local function checkHits()
  for i = #clouds, 1, -1 do
    for j = #arrows, 1, -1 do
      if distance(clouds[i], arrows[j]) < SIZE / 2 then
        table.insert(cheers, { x = clouds[i].x, y = clouds[i].y, time = 0 })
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

Each heart keeps its own `time`. This function moves the hearts up, adds to their time, and removes them after a second. Put it under `checkHits`:

```lua
-- Each heart floats up for one second, then goes away.
local function updateCheers(dt)
  for i = #cheers, 1, -1 do
    local cheer = cheers[i]
    cheer.time = cheer.time + dt
    cheer.y = cheer.y - 60 * dt
    if cheer.time > 1 then
      table.remove(cheers, i)
    end
  end
end
```

Call it in `love.update`. It goes above the `state` check, so that the last hearts still float away after the game ends:

```lua
function love.update(dt)
  updateCheers(dt)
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

And draw the hearts, fading as their time goes from 0 to 1:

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
  -- The fourth number in setColor is how see-through to draw: 1 is solid,
  -- 0 is invisible. The hearts fade as their time goes from 0 to 1.
  for _, cheer in ipairs(cheers) do
    love.graphics.setColor(1, 1, 1, 1 - cheer.time)
    drawSprite(images.heart, cheer.x, cheer.y)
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

> **Try it:** Make the hearts float faster, or last two seconds instead of one. (Both the `1` in `updateCheers` and the `1 - cheer.time` in `love.draw` need to change for the second one.)

::: checkpoint

## Step 2: Storm clouds

A new kind of enemy keeps the game interesting. Storm clouds are slower, but they take three arrows to cheer up, and they're worth three points.

Draw `storm.png` with **+ Sprite**: a dark cloud with an angry face. Then make two sounds with **+ Sound effect**: `zap.sfx` for an arrow that hits a storm cloud (try **Hit / hurt**) and `thunder.sfx` for one that cheers up (try **Explosion**).

Load them in `love.load`:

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
  images.storm = love.graphics.newImage("sprites/storm.png")

  sounds.shoot = love.audio.newSource("sfx/shoot.wav", "static")
  sounds.cheer = love.audio.newSource("sfx/cheer.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")
  sounds.zap = love.audio.newSource("sfx/zap.wav", "static")
  sounds.thunder = love.audio.newSource("sfx/thunder.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()

  -- The best score from the last time you played (0 the first time).
  best = cupid.load("best", 0)
end
```

Every cloud now gets `hp`, short for hit points: how many arrows it takes. A grumpy cloud has 1. From a score of 10, `updateClouds` makes one cloud in four a storm cloud with 3:

```lua
local function updateClouds(dt)
  -- A new cloud every so often, and sooner as your score goes up.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    local cloud = { x = love.math.random(SIZE, WIDTH - SIZE), y = -SIZE, speed = love.math.random(60, 120), hp = 1 }
    -- From a score of 10, one cloud in four is a storm cloud.
    if score >= 10 and love.math.random(1, 4) == 1 then
      cloud.storm = true
      cloud.hp = 3
      cloud.speed = 45
    end
    table.insert(clouds, cloud)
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

`checkHits` changes the most. An arrow now takes away one hit point, and the cloud only goes away at 0:

```lua
-- When an arrow touches a cloud, the arrow goes away and the cloud loses
-- a hit point (hp). At 0 hp, the cloud cheers up and you get points.
local function checkHits()
  for i = #clouds, 1, -1 do
    local cloud = clouds[i]
    for j = #arrows, 1, -1 do
      if distance(cloud, arrows[j]) < SIZE / 2 then
        table.remove(arrows, j)
        cloud.hp = cloud.hp - 1
        if cloud.hp > 0 then
          play(sounds.zap)
        else
          table.insert(cheers, { x = cloud.x, y = cloud.y, time = 0 })
          table.remove(clouds, i)
          if cloud.storm then
            score = score + 3
            play(sounds.thunder)
          else
            score = score + 1
            play(sounds.cheer)
          end
        end
        break
      end
    end
  end
end
```

Last, draw storm clouds with their own image:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    if cloud.storm then
      drawSprite(images.storm, cloud.x, cloud.y)
    else
      drawSprite(images.cloud, cloud.x, cloud.y)
    end
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawSprite(images.cupid, player.x, player.y)
  for i = 1, hearts do
    drawSprite(images.heart, 40 + (i - 1) * 50, 40)
  end
  -- The fourth number in setColor is how see-through to draw: 1 is solid,
  -- 0 is invisible. The hearts fade as their time goes from 0 to 1.
  for _, cheer in ipairs(cheers) do
    love.graphics.setColor(1, 1, 1, 1 - cheer.time)
    drawSprite(images.heart, cheer.x, cheer.y)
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

> **Why?** Storm clouds are the same as other clouds, with a few different values (`storm`, `hp`, `speed`). That's why the rest of the code, like moving and losing hearts, works for them without any changes.

> **Try it:** Show how many hit points a storm cloud has left: in `love.draw`, after drawing a storm cloud, `love.graphics.print(cloud.hp, cloud.x, cloud.y)`.

::: checkpoint

## Step 3: Cupid flaps its wings

Open `cupid.png` in the sprite editor and click **Duplicate frame**. Now the sprite has two frames. In the second one, move Cupid's wings up a little. Play the animation in the editor to check it, and set it to 3 or 4 frames a second.

The frames sit side by side in one image, so `love.graphics.newImage` would draw them both. [cupid.sprite](/docs/cupid#cupid-sprite-path) from the helper library reads the frames that you made in the sprite editor. Add a variable for it, and one that counts the time:

```lua
local images = {}
local sounds = {}
local music
local font, bigFont
local cupidSprite -- Cupid's frames, from cupid.sprite
local time = 0 -- seconds since the game started, for the animation
```

Load Cupid with `cupid.sprite` instead of `love.graphics.newImage`:

```lua
function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)
  bigFont = love.graphics.newFont(56)

  cupidSprite = cupid.sprite("sprites/cupid.png")
  images.arrow = love.graphics.newImage("sprites/arrow.png")
  images.cloud = love.graphics.newImage("sprites/cloud.png")
  images.heart = love.graphics.newImage("sprites/heart.png")
  images.storm = love.graphics.newImage("sprites/storm.png")

  sounds.shoot = love.audio.newSource("sfx/shoot.wav", "static")
  sounds.cheer = love.audio.newSource("sfx/cheer.wav", "static")
  sounds.hurt = love.audio.newSource("sfx/hurt.wav", "static")
  sounds.zap = love.audio.newSource("sfx/zap.wav", "static")
  sounds.thunder = love.audio.newSource("sfx/thunder.wav", "static")

  music = love.audio.newSource("music/theme.wav", "stream")
  music:setLooping(true)
  music:setVolume(0.5)
  music:play()

  -- The best score from the last time you played (0 the first time).
  best = cupid.load("best", 0)
end
```

Count the time at the top of `love.update`:

```lua
function love.update(dt)
  time = time + dt
  updateCheers(dt)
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

A function that draws the right frame for the time. Put it under `drawSprite`:

```lua
-- Draws one frame of Cupid's animation. The frame changes `fps` times a
-- second, and % (the remainder) starts it over after the last frame.
local function drawCupid(x, y)
  local frame = math.floor(time * cupidSprite.fps) % cupidSprite.frames + 1
  local scale = SIZE / cupidSprite.width
  love.graphics.draw(cupidSprite.image, cupidSprite.quads[frame], x, y, 0, scale, scale, cupidSprite.width / 2, cupidSprite.height / 2)
end
```

`time * cupidSprite.fps` grows by `fps` every second, so `math.floor` of it counts frames. `%` gives the remainder after dividing by the number of frames, so with 2 frames it goes 0, 1, 0, 1… Adding 1 makes it 1, 2, 1, 2…, because Lua lists start at 1.

In `love.draw`, draw Cupid with it:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    if cloud.storm then
      drawSprite(images.storm, cloud.x, cloud.y)
    else
      drawSprite(images.cloud, cloud.x, cloud.y)
    end
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y)
  end
  drawCupid(player.x, player.y)
  for i = 1, hearts do
    drawSprite(images.heart, 40 + (i - 1) * 50, 40)
  end
  -- The fourth number in setColor is how see-through to draw: 1 is solid,
  -- 0 is invisible. The hearts fade as their time goes from 0 to 1.
  for _, cheer in ipairs(cheers) do
    love.graphics.setColor(1, 1, 1, 1 - cheer.time)
    drawSprite(images.heart, cheer.x, cheer.y)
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

::: checkpoint

## Step 4: Aim with the mouse

Shooting straight up is easy. Aiming with the mouse lets you shoot any way, and it needs some math with angles.

`drawSprite` gets a fourth value, `angle`, so that it can turn arrows. `angle or 0` uses 0 when you leave it out, so the other images still draw the same:

```lua
-- Draws an image SIZE pixels wide with its middle at x, y, whatever size
-- you drew it in the sprite editor, turned by `angle` (0 if you leave it out).
local function drawSprite(image, x, y, angle)
  local scale = SIZE / image:getWidth()
  love.graphics.draw(image, x, y, angle or 0, scale, scale, image:getWidth() / 2, image:getHeight() / 2)
end
```

Each arrow now has a direction: `dx` and `dy` say how far it moves across and down for each pixel that it travels. Put this under `updateArrows`:

```lua
-- Shoots an arrow from Cupid toward the mouse. dx and dy say how far it
-- moves sideways and up or down for each step forward: together they
-- always make a step of 1, whichever way it points.
local function shoot()
  local mouseX, mouseY = love.mouse.getPosition()
  local angle = math.atan2(mouseY - player.y, mouseX - player.x)
  table.insert(arrows, { x = player.x, y = player.y, dx = math.cos(angle), dy = math.sin(angle), angle = angle + math.pi / 2 })
  play(sounds.shoot)
end
```

`math.atan2` takes how far the mouse is across and down from Cupid, and gives the angle to it in radians (a full turn is `2 * math.pi`). `math.cos` and `math.sin` turn that angle back into `dx` and `dy`. The arrow image points up, but an angle of 0 points right, so the arrow turns by a quarter turn more (`math.pi / 2`) when it's drawn.

Arrows now move both ways, and they can leave the screen on any side:

```lua
local function updateArrows(dt)
  -- Go through the list backwards: then removing an arrow doesn't skip
  -- the one after it.
  for i = #arrows, 1, -1 do
    local arrow = arrows[i]
    arrow.x = arrow.x + arrow.dx * 500 * dt
    arrow.y = arrow.y + arrow.dy * 500 * dt
    -- Gone once it's off any side of the screen.
    if arrow.x < -SIZE or arrow.x > WIDTH + SIZE or arrow.y < -SIZE or arrow.y > HEIGHT + SIZE then
      table.remove(arrows, i)
    end
  end
end
```

Space and the left mouse button both shoot:

```lua
function love.keypressed(key)
  if key == "space" then
    if state == "play" then
      shoot()
    else
      startGame()
    end
  end
end

-- A click shoots too: button 1 is the left mouse button.
function love.mousepressed(x, y, button)
  if button == 1 and state == "play" then
    shoot()
  end
end
```

And `love.draw` turns each arrow, and says how to play:

```lua
function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  for _, cloud in ipairs(clouds) do
    if cloud.storm then
      drawSprite(images.storm, cloud.x, cloud.y)
    else
      drawSprite(images.cloud, cloud.x, cloud.y)
    end
  end
  for _, arrow in ipairs(arrows) do
    drawSprite(images.arrow, arrow.x, arrow.y, arrow.angle)
  end
  drawCupid(player.x, player.y)
  for i = 1, hearts do
    drawSprite(images.heart, 40 + (i - 1) * 50, 40)
  end
  -- The fourth number in setColor is how see-through to draw: 1 is solid,
  -- 0 is invisible. The hearts fade as their time goes from 0 to 1.
  for _, cheer in ipairs(cheers) do
    love.graphics.setColor(1, 1, 1, 1 - cheer.time)
    drawSprite(images.heart, cheer.x, cheer.y)
  end

  love.graphics.setColor(0.2, 0.12, 0.35)
  love.graphics.setFont(font)
  love.graphics.printf("Score: " .. score, 0, 20, WIDTH - 20, "right")
  if state == "title" then
    drawText("Grumpy Clouds", 200, bigFont)
    drawText("Arrow keys to move. Aim with the mouse, click to shoot", 290, font)
    drawText("Press Space to start. Best: " .. best, 330, font)
  elseif state == "over" then
    drawText("The clouds got through!", 200, bigFont)
    drawText("Score: " .. score .. "    Best: " .. best, 290, font)
    drawText("Press Space to play again", 330, font)
  end
end
```

> **If it doesn't work:** If the arrows fly the wrong way, check the order in `math.atan2(mouseY - player.y, mouseX - player.x)`: the `y` difference comes first.

::: checkpoint

## Your turn

You've added a new effect, a new enemy, an animation and a new way to play. Here are some ideas to try on your own. There's no code for these: that's the fun part.

- **Power-ups.** Now and then, a cheered-up cloud drops a heart that gives you a heart back when Cupid touches it.
- **A boss.** At a score of 50, a giant cloud with 30 hit points.
- **Combos.** Cheer up clouds quickly, one after another, for bonus points.
- **Movement.** Let Cupid move up and down too, or dash for a moment.
- **Your own game.** Start a blank project and make something new. You know how to draw things, move them, keep them in lists, check if they touch, and keep score: that's most of what a game needs.

When it's ready, ship it: put your code on GitHub and press **Publish** in the editor. [How it works](/#how) explains what happens next.
