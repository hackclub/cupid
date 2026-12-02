-- A heart in the middle of the window.
local x, y = 400, 300

function love.draw()
  love.graphics.setColor(1, 0.3, 0.5)
  love.graphics.circle("fill", x, y, 20)
end
