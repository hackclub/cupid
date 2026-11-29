-- The script for the hearts in scenes/main.scene. All three hearts use this
-- one script, and in each one, self is that heart.

local cupid = require("cupid")

local heart = {}

-- Runs once for each heart, when the scene starts.
function heart.load(self)
  -- Float up and down: a tween 10 pixels up, then one back down, again and
  -- again. Each heart starts at a different moment.
  local startY = self.y
  local up, down
  function up()
    cupid.tween(self, 0.7, { y = startY - 10 }, "inOutSine", down)
  end
  function down()
    cupid.tween(self, 0.7, { y = startY }, "inOutSine", up)
  end
  cupid.after(love.math.random() * 0.7, up)
end

-- The player calls heart:catch() when it touches a heart.
function heart.catch(self)
  if self.caught then return end
  self.caught = true
  -- Grow and fade out, then leave the scene.
  cupid.tween(self, 0.25, { scale = self.scale * 2, alpha = 0 }, "outQuad", function()
    self:remove()
  end)
end

return heart
