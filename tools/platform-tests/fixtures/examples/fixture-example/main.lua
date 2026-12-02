-- A heart that moves with the arrow keys.
local x, y = 400, 300
local speed = 200

function love.update(dt)
  if love.keyboard.isDown("left") then
    x = x - speed * dt
  end
  if love.keyboard.isDown("right") then
    x = x + speed * dt
  end
end

function love.draw()
  love.graphics.setColor(1, 0.3, 0.5)
  love.graphics.circle("fill", x, y, 20)
end
