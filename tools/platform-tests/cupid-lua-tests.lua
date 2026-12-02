-- Tests for cupid.lua (platform/app/editor/lua/cupid.lua), mostly its
-- collision and cupid.move. They run two ways:
--   * as a game's main.lua in Cupid's player: guide-run.mjs does that, and
--     reads the last line that they print
--   * with plain Lua 5.1, from the repo's root:
--       lua tools/platform-tests/cupid-lua-tests.lua
--     (LÖVE isn't there, so a small stand-in is made below)

if not love then
  package.path = "platform/app/editor/lua/?.lua;" .. package.path
  local files = {}
  love = {
    filesystem = {
      read = function(p) return files[p] end,
      write = function(p, d) files[p] = d return true end,
      getInfo = function(p) return files[p] and { type = "file" } or nil end,
    },
  }
end

local cupid = require("cupid")
local passed, failed = 0, 0

local function test(name, fn)
  local ok, err = pcall(fn)
  if ok then
    passed = passed + 1
  else
    failed = failed + 1
    print("FAIL " .. name .. ": " .. tostring(err))
  end
end

local function same(a, b, what)
  if math.abs(a - b) > 1e-9 then error(("%s: expected %s, got %s"):format(what, tostring(b), tostring(a)), 2) end
end

local function yes(v, what)
  if not v then error(what, 2) end
end

-- cupid.move ------------------------------------------------------------------

test("moving with nothing in the way goes the whole way", function()
  local box = { x = 10, y = 20, w = 16, h = 16 }
  local hit = cupid.move(box, 5, -3, {})
  same(box.x, 15, "x")
  same(box.y, 17, "y")
  yes(not (hit.left or hit.right or hit.up or hit.down) and #hit.solids == 0, "nothing was hit")
end)

test("a wall to the right stops the box flush against it", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local wall = { x = 20, y = -50, w = 10, h = 100 }
  local hit = cupid.move(box, 30, 0, { wall })
  same(box.x, 10, "x")
  yes(hit.right and not hit.left, "hit.right")
  yes(hit.solids[1] == wall and #hit.solids == 1, "hit.solids is the wall")
end)

test("walls stop the box on every side", function()
  local function try(dx, dy, wall, side, x, y)
    local box = { x = 0, y = 0, w = 10, h = 10 }
    local hit = cupid.move(box, dx, dy, { wall })
    yes(hit[side], "hit." .. side)
    same(box.x, x, side .. " x")
    same(box.y, y, side .. " y")
  end
  try(-30, 0, { x = -25, y = -50, w = 10, h = 100 }, "left", -15, 0)
  try(0, -30, { x = -50, y = -25, w = 100, h = 10 }, "up", 0, -15)
  try(0, 30, { x = -50, y = 20, w = 100, h = 10 }, "down", 0, 10)
end)

test("moving into a wall at an angle slides along it", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local floor = { x = -100, y = 12, w = 300, h = 10 }
  local hit = cupid.move(box, 20, 8, { floor })
  same(box.x, 20, "it keeps going across")
  same(box.y, 2, "it stops on the floor")
  yes(hit.down and not hit.right, "only hit.down")
end)

test("a fast box doesn't go through a thin wall", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local thin = { x = 40, y = -10, w = 2, h = 30 }
  local hit = cupid.move(box, 500, 0, { thin })
  same(box.x, 30, "x")
  yes(hit.right, "hit.right")
end)

test("falling lands on the floor, and the next fall says it's still standing", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local floor = { x = -50, y = 50, w = 100, h = 10 }
  local hit = cupid.move(box, 0, 100, { floor })
  same(box.y, 40, "y")
  yes(hit.down, "landed")
  hit = cupid.move(box, 0, 0.5, { floor })
  same(box.y, 40, "y after a little more gravity")
  yes(hit.down, "still standing")
end)

test("into a corner, both walls stop it", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local right = { x = 15, y = -50, w = 10, h = 100 }
  local below = { x = -50, y = 15, w = 100, h = 10 }
  local hit = cupid.move(box, 20, 20, { right, below })
  same(box.x, 5, "x")
  same(box.y, 5, "y")
  yes(hit.right and hit.down and #hit.solids == 2, "hit.right and hit.down")
end)

test("a box that starts inside a solid can walk out of it", function()
  local box = { x = 5, y = 5, w = 10, h = 10 }
  local block = { x = 0, y = 0, w = 20, h = 20 }
  local hit = cupid.move(box, 30, 0, { block })
  same(box.x, 35, "x")
  yes(not hit.right and #hit.solids == 0, "the block didn't stop it")
end)

test("a box in its own list of solids doesn't stop itself", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  cupid.move(box, 5, 0, { box })
  same(box.x, 5, "x")
end)

test("width and height work as well as w and h", function()
  local box = { x = 0, y = 0, width = 10, height = 10 }
  local wall = { x = 15, y = 0, width = 5, height = 10 }
  cupid.move(box, 20, 0, { wall })
  same(box.x, 5, "x")
end)

test("moving apart from a wall that it touches isn't a hit", function()
  local box = { x = 0, y = 0, w = 10, h = 10 }
  local wall = { x = 10, y = 0, w = 10, h = 10 }
  local hit = cupid.move(box, -5, 0, { wall })
  same(box.x, -5, "x")
  yes(not hit.right and not hit.left, "no hit")
end)

-- The other collision helpers ---------------------------------------------------

test("cupid.overlaps, cupid.pointInside and cupid.circlesOverlap", function()
  local a = { x = 0, y = 0, w = 10, h = 10 }
  yes(cupid.overlaps(a, { x = 5, y = 5, w = 10, h = 10 }), "overlapping boxes")
  yes(not cupid.overlaps(a, { x = 10, y = 0, w = 10, h = 10 }), "boxes that only touch don't overlap")
  yes(not cupid.overlaps(a, a) and not cupid.overlaps(a, nil), "a box and itself, or nil")
  yes(cupid.pointInside(a, 0, 0) and not cupid.pointInside(a, 10, 10), "pointInside's edges")
  yes(cupid.circlesOverlap(0, 0, 5, 9, 0, 5) and not cupid.circlesOverlap(0, 0, 5, 10, 0, 5), "circles")
end)

-- Timers and tweens -------------------------------------------------------------

test("tweens end at their goal and call onDone", function()
  local t = { x = 0 }
  local done = false
  cupid.tween(t, 1, { x = 10 }, "outQuad", function() done = true end)
  for _ = 1, 70 do cupid.update(1 / 60) end
  same(t.x, 10, "x")
  yes(done, "onDone")
end)

test("cupid.every runs count times", function()
  local n = 0
  cupid.every(0.1, function() n = n + 1 end, 3)
  for _ = 1, 60 do cupid.update(1 / 60) end
  same(n, 3, "times")
end)

print(("cupid.lua tests: %d passed, %d failed"):format(passed, failed))
if failed > 0 and not love.graphics then os.exit(1) end

-- In LÖVE: show the result on the screen too.
if love.graphics then
  function love.draw()
    love.graphics.print(("cupid.lua tests: %d passed, %d failed"):format(passed, failed), 20, 20)
  end
end
