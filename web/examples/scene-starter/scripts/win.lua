-- The script for "bigHeart" in scenes/win.scene.

local cupid = require("cupid")

local win = {}

function win.load(self)
  self.font = love.graphics.newFont(22)
  -- Grow from nothing to the size that the scene editor gave the heart.
  local size = self.scale
  self.scale = 0
  cupid.tween(self, 0.8, { scale = size }, "outBack")
end

function win.update(self, dt)
  -- Rock from side to side.
  self.rotation = math.sin(love.timer.getTime() * 3) * 8
  if cupid.input.pressed("jump") then
    cupid.scene.go("main")
  end
end

-- Runs after the sprite is drawn, so the text goes on top.
function win.draw(self)
  local font = love.graphics.getFont()
  love.graphics.setFont(self.font)
  love.graphics.printf("You caught every heart!\nPress Space to play again.", 0, self.y + 90, love.graphics.getWidth(), "center")
  love.graphics.setFont(font)
end

return win
