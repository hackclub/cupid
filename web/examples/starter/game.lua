-- game.lua: the rules of Cupid's Descent, with no drawing or sound in it.
--
-- game.act(run, action) plays one turn: you move, shoot or wait, then every
-- monster takes its turn. What happened goes in run.events, which main.lua
-- turns into animations and sounds.
--
-- The rule that makes the game fair: before the monsters move, every monster
-- that can hit the tile you're standing on does. game.danger(run) gives those
-- tiles, and main.lua paints them red, so you can always see where a hit
-- will come from.

local dungeon = require("dungeon")

local game = {}
local key, open = dungeon.key, dungeon.open

-- The monsters.
--   hp      hits it takes to defeat
--   damage  hearts it takes from you
--   attack  "melee": the 4 tiles next to it.
--           "line": along its row and column, 2 to `range` tiles away. Only
--           pillars stop its shots: it shoots over other monsters.
--           "bomb": lights its fuse when it gets next to you, then blows up
--           the 3x3 square around it on its next turn, hurting monsters too.
--   slow    acts every other turn
--   from    the first floor where it shows up
--   weight  how often it shows up on a floor (more often deeper down)
game.KINDS = {
  blob = { name = "Blob", hp = 1, damage = 1, attack = "melee", from = 1,
    weight = function() return 6 end },
  skeleton = { name = "Skeleton", hp = 1, damage = 1, attack = "line", range = 5, from = 2,
    weight = function(depth) return math.min(5, 1.5 + depth * 0.35) end },
  bomb = { name = "Bomb", hp = 1, damage = 2, attack = "bomb", from = 3,
    weight = function(depth) return math.min(4, 1 + depth * 0.3) end },
  brute = { name = "Brute", hp = 3, damage = 2, attack = "melee", slow = true, from = 5,
    weight = function(depth) return math.min(3.5, depth * 0.25) end },
}

local function sign(n)
  if n > 0 then return 1 elseif n < 0 then return -1 end
  return 0
end

local function emit(run, event)
  event.phase = run.phase
  run.events[#run.events + 1] = event
end

-- The monster standing on a tile, if any.
function game.enemyAt(run, x, y)
  for _, e in ipairs(run.enemies) do
    if not e.dead and e.x == x and e.y == y then return e end
  end
end

local function isStairs(run, x, y)
  return run.map.stairs.x == x and run.map.stairs.y == y
end

-- Would monster e hit tile x, y on its next turn?
function game.threatens(run, e, x, y)
  if e.dead or e.tired then return false end
  local kind = game.KINDS[e.kind]
  local dx, dy = x - e.x, y - e.y
  if kind.attack == "melee" then
    return math.abs(dx) + math.abs(dy) == 1
  elseif kind.attack == "bomb" then
    return e.lit and math.abs(dx) <= 1 and math.abs(dy) <= 1
  elseif kind.attack == "line" then
    if dx ~= 0 and dy ~= 0 then return false end
    local d = math.abs(dx) + math.abs(dy)
    if d < 2 or d > kind.range then return false end
    local sx, sy = sign(dx), sign(dy)
    for i = 1, d - 1 do
      if not open(run.map, e.x + sx * i, e.y + sy * i) then return false end
    end
    return true
  end
  return false
end

-- The tiles that some monster would hit next turn: key -> true. A blast
-- sets off every bomb in it, so those bombs' squares count too.
function game.danger(run)
  local tiles = {}
  local blasting, queue = {}, {}
  for _, e in ipairs(run.enemies) do
    if e.kind == "bomb" and e.lit and not e.dead then blasting[e] = true; queue[#queue + 1] = e end
  end
  local head = 1
  while queue[head] do
    local b = queue[head]
    head = head + 1
    for oy = -1, 1 do
      for ox = -1, 1 do
        local x, y = b.x + ox, b.y + oy
        if open(run.map, x, y) then tiles[key(x, y)] = true end
        local other = game.enemyAt(run, x, y)
        if other and other.kind == "bomb" and not blasting[other] then
          blasting[other] = true
          queue[#queue + 1] = other
        end
      end
    end
  end
  for y = 1, dungeon.H do
    for x = 1, dungeon.W do
      if open(run.map, x, y) then
        for _, e in ipairs(run.enemies) do
          if game.threatens(run, e, x, y) then
            tiles[key(x, y)] = true
            break
          end
        end
      end
    end
  end
  return tiles
end

-- Where an arrow shot from where you stand would go: the monsters it would
-- hit (in order) and the tile where it would land.
function game.arrowPath(run, dx, dy)
  local p = run.player
  local x, y = p.x, p.y
  local hits = {}
  while true do
    local nx, ny = x + dx, y + dy
    if not open(run.map, nx, ny) then break end
    x, y = nx, ny
    local e = game.enemyAt(run, x, y)
    if e then
      hits[#hits + 1] = e
      if not p.perks.pierce then break end
    end
  end
  return hits, x, y
end

-------------------------------------------------------------------------------
-- Damage

local explode -- below: damage and explosions call each other

local function damageEnemy(run, e, amount, cause)
  if e.dead then return end
  e.hp = e.hp - amount
  emit(run, { type = "hit", id = e.id, kind = e.kind, x = e.x, y = e.y, hp = math.max(e.hp, 0), dead = e.hp <= 0, cause = cause })
  if e.hp > 0 then return end
  e.dead = true
  run.kills = run.kills + 1
  local p = run.player
  if p.perks.feast then
    p.feast = p.feast + 1
    if p.feast >= 4 then
      p.feast = 0
      if p.hp > 0 and p.hp < p.maxhp then
        p.hp = p.hp + 1
        emit(run, { type = "heal" })
      end
    end
  end
  -- A lit bomb goes off when it's defeated, and so does any bomb caught in
  -- a blast.
  if e.kind == "bomb" and (e.lit or cause == "blast") then explode(run, e) end
end

local function hurt(run, amount, source)
  local p = run.player
  if p.hp <= 0 then return end
  p.hp = p.hp - amount
  local saved = false
  if p.hp <= 0 and p.perks.angel then
    p.hp, p.perks.angel, saved = 1, nil, true
  end
  emit(run, { type = "hurt", damage = amount, by = source and source.kind, saved = saved })
  if source and p.perks.thorns and game.KINDS[source.kind].attack == "melee" then
    damageEnemy(run, source, 1, "thorns")
  end
end

function explode(run, bomb)
  emit(run, { type = "blast", x = bomb.x, y = bomb.y })
  local p = run.player
  for oy = -1, 1 do
    for ox = -1, 1 do
      local x, y = bomb.x + ox, bomb.y + oy
      if p.x == x and p.y == y then hurt(run, 2, nil) end
      local other = game.enemyAt(run, x, y)
      if other and other ~= bomb then damageEnemy(run, other, 2, "blast") end
    end
  end
end

local function removeDead(run)
  local alive = {}
  for _, e in ipairs(run.enemies) do
    if not e.dead then alive[#alive + 1] = e end
  end
  run.enemies = alive
end

-------------------------------------------------------------------------------
-- You

local function pickUp(run)
  local p = run.player
  local k = key(p.x, p.y)
  local item = run.items[k]
  if not item then return end
  if item.arrows > 0 then
    local n = math.min(item.arrows, p.quiver - p.arrows)
    if n > 0 then
      p.arrows, item.arrows = p.arrows + n, item.arrows - n
      emit(run, { type = "pickup", what = "arrow", n = n, x = p.x, y = p.y })
    end
  end
  if item.heart and p.hp < p.maxhp then
    p.hp, item.heart = p.hp + 1, false
    emit(run, { type = "pickup", what = "heart", x = p.x, y = p.y })
  end
  if item.arrows == 0 and not item.heart then run.items[k] = nil end
end

local function dropArrow(run, x, y)
  local k = key(x, y)
  run.items[k] = run.items[k] or { arrows = 0, heart = false }
  run.items[k].arrows = run.items[k].arrows + 1
  local p = run.player
  if p.x == x and p.y == y then pickUp(run) end
end

-- A melee hit on monster e, from the direction dx, dy.
local function strike(run, e, dx, dy)
  local ex, ey = e.x, e.y
  damageEnemy(run, e, 1, "melee")
  if run.player.perks.cleave then
    for _, side in ipairs({ { dy, dx }, { -dy, -dx } }) do
      local other = game.enemyAt(run, ex + side[1], ey + side[2])
      if other then damageEnemy(run, other, 1, "melee") end
    end
  end
end

local function move(run, dx, dy)
  local p = run.player
  if dx ~= 0 then p.facing = dx end
  local tx, ty = p.x + dx, p.y + dy
  if not open(run.map, tx, ty) then return "blocked" end
  local e = game.enemyAt(run, tx, ty)
  if e then
    emit(run, { type = "bump", id = "player", dx = dx, dy = dy })
    strike(run, e, dx, dy)
    return "turn"
  end
  local lungeAt = p.perks.lunge and game.enemyAt(run, tx + dx, ty + dy)
  p.x, p.y = tx, ty
  emit(run, { type = "move", id = "player", x = tx, y = ty })
  if isStairs(run, tx, ty) then return "stairs" end
  pickUp(run)
  if lungeAt then
    emit(run, { type = "bump", id = "player", dx = dx, dy = dy })
    strike(run, lungeAt, dx, dy)
  end
  return "turn"
end

local function shoot(run, dx, dy)
  local p = run.player
  if p.arrows <= 0 then return "blocked" end
  if dx ~= 0 then p.facing = dx end
  local hits, x, y = game.arrowPath(run, dx, dy)
  p.arrows = p.arrows - 1
  emit(run, { type = "arrow", fromX = p.x, fromY = p.y, x = x, y = y, dx = dx, dy = dy })
  local damage = p.perks.strong and 2 or 1
  for _, e in ipairs(hits) do damageEnemy(run, e, damage, "arrow") end
  dropArrow(run, x, y)
  return "turn"
end

-------------------------------------------------------------------------------
-- The monsters' turn

-- How much a monster wants to stand on x, y: lower is better.
local function preference(run, e, x, y, toYou)
  local d = toYou[key(x, y)] or 99
  if game.KINDS[e.kind].attack == "line" then
    -- Skeletons want a clear shot from 2 to 5 tiles away, and hate being
    -- right next to you.
    local p = run.player
    local ox, oy = e.x, e.y
    e.x, e.y = x, y
    local shot = game.threatens(run, e, p.x, p.y)
    e.x, e.y = ox, oy
    if shot then return 0 end
    if d == 1 then return 50 end
    return 10 + d
  end
  return d
end

local function step(run, e, x, y)
  if x ~= e.x then e.facing = sign(x - e.x) end
  e.x, e.y = x, y
  emit(run, { type = "move", id = e.id, x = x, y = y })
end

local function moveEnemy(run, e, toYou)
  local p = run.player
  local best, bestScore = nil, preference(run, e, e.x, e.y, toYou)
  for _, d in ipairs(dungeon.DIRS) do
    local x, y = e.x + d[1], e.y + d[2]
    if open(run.map, x, y) and not game.enemyAt(run, x, y) and not (p.x == x and p.y == y) then
      -- A tiny random amount breaks ties, so monsters don't all walk alike.
      local score = preference(run, e, x, y, toYou) + run.rand(100) / 1000
      if score < bestScore then best, bestScore = { x = x, y = y }, score end
    end
  end
  if best then step(run, e, best.x, best.y) end
  -- A bomb lights its fuse as soon as it gets next to you.
  if e.kind == "bomb" and not e.lit and math.abs(p.x - e.x) + math.abs(p.y - e.y) == 1 then
    e.lit = true
    emit(run, { type = "lit", id = e.id })
  end
end

local function monstersTurn(run)
  local p = run.player
  -- First, every monster that can hit you where you stand does. Which ones
  -- is decided before any of them acts, so it matches the red tiles.
  local acts = {}
  for _, e in ipairs(run.enemies) do
    if e.dead or e.tired then
      -- nothing
    elseif e.kind == "bomb" and e.lit then
      acts[#acts + 1] = { e = e, what = "blow" }
    elseif game.threatens(run, e, p.x, p.y) then
      acts[#acts + 1] = { e = e, what = "attack" }
    elseif e.kind == "bomb" and math.abs(p.x - e.x) + math.abs(p.y - e.y) == 1 then
      acts[#acts + 1] = { e = e, what = "light" }
    end
  end
  local acted = {}
  for _, a in ipairs(acts) do
    local e = a.e
    acted[e] = true
    if not e.dead then
      if a.what == "blow" then
        e.dead = true
        emit(run, { type = "hit", id = e.id, kind = e.kind, x = e.x, y = e.y, hp = 0, dead = true, cause = "fuse" })
        explode(run, e)
      elseif a.what == "light" then
        e.lit = true
        emit(run, { type = "lit", id = e.id })
      else
        local kind = game.KINDS[e.kind]
        if p.x ~= e.x then e.facing = sign(p.x - e.x) end
        if kind.attack == "line" then
          emit(run, { type = "shot", id = e.id, fromX = e.x, fromY = e.y, x = p.x, y = p.y })
        else
          emit(run, { type = "bump", id = e.id, dx = sign(p.x - e.x), dy = sign(p.y - e.y) })
        end
        hurt(run, kind.damage, e)
      end
    end
  end
  if p.hp <= 0 then return end
  -- Then the others move one step.
  local toYou = dungeon.distances(run.map, p.x, p.y)
  for _, e in ipairs(run.enemies) do
    if not e.dead then
      local slow = game.KINDS[e.kind].slow
      if e.tired then
        e.tired = false
        emit(run, { type = "rested", id = e.id })
      else
        if not acted[e] then moveEnemy(run, e, toYou) end
        if slow then
          e.tired = true
          emit(run, { type = "tired", id = e.id })
        end
      end
    end
  end
end

-------------------------------------------------------------------------------
-- Runs and floors

local function pickKind(run)
  local total, options = 0, {}
  for name, kind in pairs(game.KINDS) do
    if run.depth >= kind.from then
      local w = kind.weight(run.depth)
      if w > 0 then
        total = total + w
        options[#options + 1] = { name = name, w = w }
      end
    end
  end
  -- pairs() has no order: sort, so a seed always gives the same floors.
  table.sort(options, function(a, b) return a.name < b.name end)
  local r = run.rand(1000) / 1000 * total
  for _, o in ipairs(options) do
    r = r - o.w
    if r <= 0 then return o.name end
  end
  return options[#options].name
end

local function newEnemy(run, kindName, x, y)
  local kind = game.KINDS[kindName]
  local e = { id = run.nextId, kind = kindName, x = x, y = y, hp = kind.hp, maxhp = kind.hp, facing = -1, lit = false, tired = false }
  run.nextId = run.nextId + 1
  -- From floor 7 on, some monsters wear armor: one more hit to defeat.
  local armorChance = math.min(50, math.max(0, (run.depth - 6) * 6))
  if run.rand(100) <= armorChance then
    e.armor, e.hp, e.maxhp = true, e.hp + 1, e.maxhp + 1
  end
  return e
end

-- How many monsters a floor has.
function game.monsterCount(depth)
  return math.min(2 + math.floor(depth * 0.6), 11)
end

function game.nextFloor(run)
  run.depth = run.depth + 1
  run.events, run.phase = {}, "player"
  local map = dungeon.generate(run.rand)
  run.map = map
  local p = run.player
  p.x, p.y = map.start.x, map.start.y
  p.arrows = p.quiver -- arrows left on the floor come back with you
  run.items = {}
  run.enemies = {}
  local dist = dungeon.distances(map, p.x, p.y)
  local spots = {}
  for _, t in ipairs(dungeon.tiles(map)) do
    local d = dist[key(t.x, t.y)]
    if d and d >= 4 and not isStairs(run, t.x, t.y) then spots[#spots + 1] = t end
  end
  for _ = 1, game.monsterCount(run.depth) do
    -- Nothing may threaten the tile where you start.
    for _ = 1, 20 do
      if #spots == 0 then break end
      local i = run.rand(#spots)
      local e = newEnemy(run, pickKind(run), spots[i].x, spots[i].y)
      if not game.threatens(run, e, p.x, p.y) then
        table.remove(spots, i)
        run.enemies[#run.enemies + 1] = e
        break
      end
    end
  end
  -- Sometimes a heart lies on the floor.
  if run.depth >= 2 and #spots > 0 and run.rand(100) <= 40 then
    local t = spots[run.rand(#spots)]
    run.items[key(t.x, t.y)] = { arrows = 0, heart = true }
  end
  run.cleared = #run.enemies == 0
end

-- A new run. rand(n) gives a random whole number from 1 to n.
function game.newRun(rand)
  local run = {
    rand = rand,
    depth = 0,
    kills = 0,
    nextId = 1,
    player = { hp = 3, maxhp = 3, arrows = 3, quiver = 3, perks = {}, feast = 0, facing = 1 },
  }
  game.nextFloor(run)
  return run
end

-- One turn. action is { kind = "move" or "shoot", dx =, dy = } or
-- { kind = "wait" }. Returns:
--   "blocked"  nothing happened (a wall, or no arrows): it's still your turn
--   "turn"     you and the monsters moved
--   "stairs"   you went down the stairs (the monsters didn't move)
--   "dead"     your run is over
function game.act(run, action)
  run.events, run.phase = {}, "player"
  local p = run.player
  local result
  if action.kind == "move" then
    result = move(run, action.dx, action.dy)
  elseif action.kind == "shoot" then
    result = shoot(run, action.dx, action.dy)
  elseif action.kind == "wait" then
    result = "turn"
  else
    error("unknown action " .. tostring(action.kind))
  end
  if result ~= "turn" then return result end
  removeDead(run)
  if p.hp > 0 then
    run.phase = "monsters"
    monstersTurn(run)
    removeDead(run)
  end
  if p.hp <= 0 then return "dead" end
  if not run.cleared and #run.enemies == 0 then
    run.cleared = true
    emit(run, { type = "cleared" })
  end
  return "turn"
end

return game
