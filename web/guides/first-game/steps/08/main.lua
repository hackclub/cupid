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
local score = 0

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

function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")
  font = love.graphics.newFont(20)

  images.player = love.graphics.newImage("sprites/player.png")
  -- The coin has frames: cupid.sprite reads them.
  images.coin = cupid.sprite("sprites/coin.png")

  placeCoin()
end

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
