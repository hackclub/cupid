-- Scene starter: a game made in the scene editor.
--
-- How it fits together:
--   scenes/main.scene   Open it to see the stage. Drag sprites onto it,
--                       move them, and give them scripts.
--   scenes/win.scene    The scene that shows when you catch every heart.
--   scripts/*.lua       Each script gives an object its own code. The
--                       player's script moves it, and each heart's script
--                       makes it float.
--   cupid.lua           Cupid's helper library. It loads the scenes, runs
--                       the scripts, and has collisions, input and tweens.
--
-- Press F5 to run the game. Then change something in the scene and run it
-- again.

local cupid = require("cupid")

function love.load()
  -- Space, the up arrow, W and the A button on a gamepad all jump.
  cupid.input.bind("jump", { "space", "up", "w", "pad:a" })
  cupid.scene.go("main")   -- loads scenes/main.scene
end

function love.update(dt)
  cupid.update(dt)   -- runs update(self, dt) in each object's script
end

function love.draw()
  cupid.draw()   -- draws the scene, from back to front
end
