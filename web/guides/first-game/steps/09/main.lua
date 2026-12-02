-- Coin Chase
-- Collect the coins, and keep away from the slimes.

local cupid = require("cupid")

local WIDTH, HEIGHT = 800, 600

local player = { x = 384, y = 284, w = 32, h = 32, speed = 200 }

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

local coin
local slimes = {}

local score = 0
local hearts = 3
local hurtTime = 0 -- while this is above 0, slimes can't hurt the player

local time = 0 -- how long the game has run, in seconds

local images = {}
local font

-- Draws an image to fill a box, whatever size you drew it in the sprite
-- editor.
local function drawSprite(image, box)
  local scaleX = box.w / image:getWidth()
  local scaleY = box.h / image:getHeight()
  love.graphics.draw(image, box.x, box.y, 0, scaleX, scaleY)
end

-- Draws a sprite from cupid.sprite to fill a box. Its frames play one
-- after another, fps of them a second, over and over.
local function drawAnimated(sprite, box)
  local frame = math.floor(time * sprite.fps) % sprite.frames + 1
  local scaleX = box.w / sprite.width
  local scaleY = box.h / sprite.height
  love.graphics.draw(sprite.image, sprite.quads[frame], box.x, box.y, 0, scaleX, scaleY)
end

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

-- Puts the coin somewhere new, but not on the player.
local function placeCoin()
  repeat
    coin = freeSpot(32, 32)
  until not cupid.overlaps(coin, player)
end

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

function love.update(dt)
  -- cupid.update reads the keys for cupid.input, so it comes first.
  cupid.update(dt)
  time = time + dt

  hurtTime = hurtTime - dt
  updatePlayer(dt)
  updateSlimes(dt)
end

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
