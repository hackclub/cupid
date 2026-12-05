-- Coin Chase

function love.draw()
  -- clear fills the whole screen with one color.
  love.graphics.clear(0.55, 0.5, 0.7)

  -- create a pink square (which will soon be the player!)
  love.graphics.setColor(1, 0.36, 0.6)
  love.graphics.rectangle("fill", 384, 284, 32, 32)
end
