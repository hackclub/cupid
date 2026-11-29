-- The script for "player" in scenes/main.scene.
--
-- self is the player. self.x and self.y are the middle of its sprite, so
-- when you change them, the player moves. You can also change self.scale,
-- self.rotation (in degrees), self.flipX, self.flipY, self.alpha (0 to 1),
-- self.visible and self.animate.

local cupid = require("cupid")

local player = {}

-- Runs once, when the scene starts.
function player.load(self)
  self.speed = 220     -- pixels per second
  self.vy = 0          -- how fast the player falls (below 0, it rises)
  self.floor = self.y  -- the player starts on the ground
end

-- Runs every frame. dt is the time since the last frame, in seconds.
function player.update(self, dt)
  -- Walk with the arrow keys or with A and D. axis gives -1, 0 or 1.
  local move = cupid.input.axis("left", "right")
  self.x = self.x + move * self.speed * dt
  if move ~= 0 then
    self.flipX = move < 0   -- face the way that the player walks
  end
  -- The walk animation plays only while the player walks.
  self.animate = move ~= 0
  if move == 0 then self.frame = 1 end

  -- Jump. main.lua says which keys mean "jump".
  if cupid.input.pressed("jump") and self.y >= self.floor then
    self.vy = -560
  end
  self.vy = self.vy + 1400 * dt   -- gravity pulls the player down
  self.y = self.y + self.vy * dt
  if self.y >= self.floor then
    self.y, self.vy = self.floor, 0
  end

  -- Stay on the screen.
  self.x = math.max(24, math.min(love.graphics.getWidth() - 24, self.x))

  -- Catch each heart that the player touches. scripts/heart.lua has the
  -- catch function.
  for _, heart in ipairs(cupid.scene.all("heart")) do
    if self:overlaps(heart) then
      heart:catch()
    end
  end

  -- When no hearts are left, go to scenes/win.scene.
  if #cupid.scene.all("heart") == 0 and not self.won then
    self.won = true
    cupid.after(0.6, function()
      cupid.scene.go("win")
    end)
  end
end

return player
