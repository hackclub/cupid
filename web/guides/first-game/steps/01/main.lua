-- Grumpy Clouds
-- Shoot the grumpy clouds with arrows to cheer them up
-- before they reach the ground.

function love.draw()
  -- The sky, the grass, and Cupid (a pink circle for now).
  love.graphics.clear(0.62, 0.82, 1)
  love.graphics.setColor(0.45, 0.78, 0.4)
  love.graphics.rectangle("fill", 0, 570, 800, 30)
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.circle("fill", 400, 540, 24)
end
