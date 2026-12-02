-- dungeon.lua: one floor of the dungeon. A room of W by H tiles with some
-- pillars in it, the tile where you start, and the stairs down. It also
-- counts the steps from one tile to every other, which is how the monsters
-- find their way to you.

local dungeon = {}

dungeon.W, dungeon.H = 11, 9
dungeon.DIRS = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }

-- One number for a pair of coordinates, to use as a key in tables.
function dungeon.key(x, y)
  return y * 64 + x
end

function dungeon.inside(x, y)
  return x >= 1 and y >= 1 and x <= dungeon.W and y <= dungeon.H
end

-- Can anything stand on this tile? (It's in the room and not a pillar.)
function dungeon.open(map, x, y)
  return dungeon.inside(x, y) and not map.solid[dungeon.key(x, y)]
end

-- How many steps it takes to walk from x, y to each open tile: a table of
-- key -> steps. Tiles that you can't reach aren't in it.
function dungeon.distances(map, x, y)
  local dist = { [dungeon.key(x, y)] = 0 }
  local queue, head = { { x, y } }, 1
  while queue[head] do
    local cx, cy = queue[head][1], queue[head][2]
    head = head + 1
    local d = dist[dungeon.key(cx, cy)]
    for _, dir in ipairs(dungeon.DIRS) do
      local nx, ny = cx + dir[1], cy + dir[2]
      local k = dungeon.key(nx, ny)
      if dist[k] == nil and dungeon.open(map, nx, ny) then
        dist[k] = d + 1
        queue[#queue + 1] = { nx, ny }
      end
    end
  end
  return dist
end

-- Every open tile, as a list of { x =, y = }.
function dungeon.tiles(map)
  local list = {}
  for y = 1, dungeon.H do
    for x = 1, dungeon.W do
      if dungeon.open(map, x, y) then list[#list + 1] = { x = x, y = y } end
    end
  end
  return list
end

-- Pillars come in three shapes: one block, two side by side, two stacked.
local SHAPES = { { { 0, 0 } }, { { 0, 0 }, { 1, 0 } }, { { 0, 0 }, { 0, 1 } } }

-- A new floor. rand(n) gives a random whole number from 1 to n.
function dungeon.generate(rand)
  for _ = 1, 500 do
    local map = { solid = {} }
    for _ = 1, 3 + rand(5) do
      local shape = SHAPES[rand(#SHAPES)]
      -- Not on the outer ring of tiles, so that you can always walk around.
      local x, y = 1 + rand(dungeon.W - 3), 1 + rand(dungeon.H - 3)
      for _, c in ipairs(shape) do
        map.solid[dungeon.key(x + c[1], y + c[2])] = true
      end
    end
    local tiles = dungeon.tiles(map)
    local start = tiles[rand(#tiles)]
    local dist = dungeon.distances(map, start.x, start.y)
    -- Every open tile has to be reachable, and the stairs far from the start.
    local reachable, far, farthest = 0, {}, 0
    for _, t in ipairs(tiles) do
      local d = dist[dungeon.key(t.x, t.y)]
      if d then
        reachable = reachable + 1
        if d > farthest then
          farthest, far = d, { t }
        elseif d == farthest then
          far[#far + 1] = t
        end
      end
    end
    if reachable == #tiles and farthest >= 8 then
      map.start = start
      map.stairs = far[rand(#far)]
      return map
    end
  end
  error("couldn't build a floor")
end

return dungeon
