-- Grumpy Clouds
-- Shoot the grumpy clouds with arrows to cheer them up
-- before they reach the ground.

local cupid = require("cupid")

local WIDTH, HEIGHT = 800, 600
local SIZE = 48 -- how big things are drawn, in pixels

local player = { x = 400, y = 540, speed = 300 }
local arrows = {}
local clouds = {}
local cheers = {} -- hearts that float up where a cloud cheered up

local state = "title" -- "title", "play" or "over"
local score = 0
local best = 0
local hearts = 3
local spawnTimer = 0 -- seconds until the next cloud

local images = {}
local sounds = {}
local music
local font, bigFont
local cupidSprite -- Cupid's frames, from cupid.sprite
local time = 0 -- seconds since the game started, for the animation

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

-- Draws an image SIZE pixels wide with its middle at x, y, whatever size
-- you drew it in the sprite editor, turned by `angle` (0 if you leave it out).
local function drawSprite(image, x, y, angle)
  local scale = SIZE / image:getWidth()
  love.graphics.draw(image, x, y, angle or 0, scale, scale, image:getWidth() / 2, image:getHeight() / 2)
end

-- Draws one frame of Cupid's animation. The frame changes `fps` times a
-- second, and % (the remainder) starts it over after the last frame.
local function drawCupid(x, y)
  local frame = math.floor(time * cupidSprite.fps) % cupidSprite.frames + 1
  local scale = SIZE / cupidSprite.width
  love.graphics.draw(cupidSprite.image, cupidSprite.quads[frame], x, y, 0, scale, scale, cupidSprite.width / 2, cupidSprite.height / 2)
end

-- How far apart two things are. Each one needs an x and a y.
local function distance(a, b)
  local dx = a.x - b.x
  local dy = a.y - b.y
  return math.sqrt(dx * dx + dy * dy)
end

-- Plays a sound from the start, even if it's already playing.
local function play(sound)
  sound:stop()
  sound:play()
end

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

local function endGame()
  state = "over"
  if score > best then
    best = score
    cupid.save("best", best)
  end
end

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

-- Shoots an arrow from Cupid toward the mouse. dx and dy say how far it
-- moves sideways and up or down for each step forward: together they
-- always make a step of 1, whichever way it points.
local function shoot()
  local mouseX, mouseY = love.mouse.getPosition()
  local angle = math.atan2(mouseY - player.y, mouseX - player.x)
  table.insert(arrows, { x = player.x, y = player.y, dx = math.cos(angle), dy = math.sin(angle), angle = angle + math.pi / 2 })
  play(sounds.shoot)
end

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

-- Writes a line of text in the middle of the screen.
local function drawText(text, y, chosenFont)
  love.graphics.setFont(chosenFont)
  love.graphics.printf(text, 0, y, WIDTH, "center")
end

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
