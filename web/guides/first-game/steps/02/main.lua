-- Grumpy Clouds
-- Shoot the grumpy clouds with arrows to cheer them up
-- before they reach the ground.

local WIDTH, HEIGHT = 800, 600
local SIZE = 48 -- how big things are drawn, in pixels

local player = { x = 400, y = 540, speed = 300 }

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
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.circle("fill", player.x, player.y, SIZE / 2)
end
