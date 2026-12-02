-- Grumpy Clouds
-- Shoot the grumpy clouds with arrows to cheer them up
-- before they reach the ground.

local WIDTH, HEIGHT = 800, 600
local SIZE = 48 -- how big things are drawn, in pixels

local player = { x = 400, y = 540, speed = 300 }

local images = {}

function love.load()
  -- Keeps pixel art sharp when it's drawn bigger.
  love.graphics.setDefaultFilter("nearest", "nearest")

  images.cupid = love.graphics.newImage("sprites/cupid.png")
end

-- Draws an image SIZE pixels wide with its middle at x, y, whatever size
-- you drew it in the sprite editor.
local function drawSprite(image, x, y)
  local scale = SIZE / image:getWidth()
  love.graphics.draw(image, x, y, 0, scale, scale, image:getWidth() / 2, image:getHeight() / 2)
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

function love.update(dt)
  updatePlayer(dt)
end

function love.draw()
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, HEIGHT - 30, WIDTH, 30)

  -- White draws images in their own colors.
  love.graphics.setColor(1, 1, 1)
  drawSprite(images.cupid, player.x, player.y)
end
