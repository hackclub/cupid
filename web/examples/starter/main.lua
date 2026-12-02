-- Cupid's Descent: a dungeon that goes down forever.
--
-- Each floor is a small room of monsters. You move one tile at a time, and
-- after each of your moves, every monster moves too. Red tiles show where a
-- monster would hit you next turn, so you can always step out of the way.
-- Defeat every monster on a floor and the stairs give you a blessing; or
-- take the stairs early and skip it. How deep can you go?
--
-- The files:
--   main.lua       this file: the screens, drawing, animation and sound
--   game.lua       the rules: your moves, the monsters, damage
--   dungeon.lua    builds each floor and finds paths through it
--   blessings.lua  what you can choose after you clear a floor
--   sprites/       the pictures. Open one to change it in the sprite editor.
--   sfx/           sound effects. Open a .sfx file to change it.
--   music/         the song. Open depths.song to change it.

local cupid = require("cupid")
local game = require("game")
local dungeon = require("dungeon")
local blessings = require("blessings")

-- The game is drawn at this size, then scaled up to fit the window.
local VW, VH = 384, 216
local TILE = 16
local MAP_W, MAP_H = dungeon.W * TILE, dungeon.H * TILE
local MAP_X, MAP_Y = (VW - MAP_W) / 2, 38

local function hex(s)
  return { tonumber(s:sub(1, 2), 16) / 255, tonumber(s:sub(3, 4), 16) / 255, tonumber(s:sub(5, 6), 16) / 255 }
end

local C = {
  bg = hex("140c1c"),
  outline = hex("0d0716"),
  floorA = hex("2a2140"),
  floorB = hex("2d2344"),
  speck = hex("3a2f55"),
  wallTop = hex("6b5a96"),
  wallLine = hex("8b79bd"),
  wallFace = hex("3e3163"),
  wallDark = hex("2c2249"),
  hole = hex("0d0716"),
  danger = hex("e8434d"),
  pink = hex("ff5c9a"),
  lilac = hex("b39af0"),
  text = hex("f4eeff"),
  dim = hex("9d92b8"),
  gold = hex("ffc94d"),
  card = hex("251a3c"),
  cardOn = hex("35265a"),
}

-- The color of each monster's pieces when it's defeated.
local BITS = {
  blob = { hex("62d483"), hex("2c9a63") },
  skeleton = { hex("ddd3bb"), hex("9e947d") },
  bomb = { hex("4b4763"), hex("ff9a3d") },
  brute = { hex("7f62cf"), hex("4f3796") },
}

-- "title", "play", "aim" (picking a direction to shoot), "bless" (choosing
-- a blessing), "over" (your last hit plays out) and "dead".
local screen = "title"
local run              -- the current run (game.lua)
local best = 0         -- the deepest floor you've reached, kept with cupid.save
local newBest = false
local offers, choice = {}, 1
local sprites, sounds, music, whiteShader, canvas = {}, {}, nil, nil, nil
local scale, offsetX, offsetY = 1, 0, 0
local fonts = {}
local labels = {}      -- text to draw sharp, after the pixel art is scaled up
local time = 0
local danger = {}      -- the red tiles, worked out once per turn
local queued           -- a move pressed while the last turn still played out
local message, messageTime = nil, 0
local musicOn = true
local seen = {}        -- the monsters you've met this run
local lastHit          -- what took your last heart

-- What the status line says the first time you meet each monster.
local INTRO = {
  blob = "Bump into a monster to hit it. Red tiles show where monsters will hit you.",
  skeleton = "New: skeletons shoot along their row and column, 2 to 5 tiles away.",
  bomb = "New: a bomb lights up next to you, then blows up everything around it.",
  brute = "New: brutes take 3 hits and hit for 2, but they rest every other turn.",
}

-- What's on screen right now: where each character is drawn (it slides to
-- its tile), flying arrows, particles, and the events still to show.
local view = {
  actors = {}, shots = {}, particles = {}, timeline = {},
  clock = 0, busyUntil = 0, hidden = {},
  shake = 0, shakeTime = 0, red = 0, fade = 0, fading = false,
  dangerDirty = true, dangerAlpha = 0,
}

-------------------------------------------------------------------------------
-- Loading

local SOUNDS = { "shoot", "hit", "kill", "hurt", "pickup", "blast", "fuse", "stairs", "bless", "select" }

local function loadSound(path)
  local ok, source = pcall(love.audio.newSource, path, "static")
  if not ok then return nil end
  -- A few copies, so the same sound can play over itself.
  return { source, source:clone(), source:clone(), i = 1 }
end

function love.load()
  love.graphics.setDefaultFilter("nearest", "nearest")
  canvas = love.graphics.newCanvas(VW, VH)
  for _, name in ipairs({ "cupid", "blob", "skeleton", "bomb", "brute", "arrow", "heart", "icons" }) do
    sprites[name] = cupid.sprite("sprites/" .. name .. ".png")
  end
  for _, name in ipairs(SOUNDS) do sounds[name] = loadSound("sfx/" .. name .. ".wav") end
  local ok, source = pcall(love.audio.newSource, "music/depths.wav", "stream")
  if ok then
    music = source
    music:setLooping(true)
    music:setVolume(0.45)
  end
  -- Draws a sprite in one flat color: the white flash when something is hit.
  local okShader, shader = pcall(love.graphics.newShader, [[
    vec4 effect(vec4 color, Image tex, vec2 tc, vec2 sc) {
      return vec4(color.rgb, Texel(tex, tc).a * color.a);
    }
  ]])
  if okShader then whiteShader = shader end

  cupid.input.bind("shoot", { "space", "x", "pad:a" })
  cupid.input.bind("wait", { "z", "pad:y" })
  cupid.input.bind("confirm", { "space", "return", "pad:a" })
  cupid.input.bind("cancel", { "escape", "pad:b" })
  cupid.input.bind("music", { "m" })
  cupid.input.bind("one", { "1" })
  cupid.input.bind("two", { "2" })
  cupid.input.bind("three", { "3" })

  best = cupid.load("best", 0)
  musicOn = cupid.load("music", true)
  if music and musicOn then music:play() end
  love.resize()
end

-- The biggest whole-number scale that fits, so the pixels stay square.
function love.resize()
  local w, h = love.graphics.getDimensions()
  local s = math.min(w / VW, h / VH)
  if s >= 1 then s = math.floor(s) end
  scale = s
  offsetX = math.floor((w - VW * s) / 2)
  offsetY = math.floor((h - VH * s) / 2)
  fonts = {}
end

local function play(name, pitch)
  local list = sounds[name]
  if not list then return end
  list.i = list.i % 3 + 1
  local s = list[list.i]
  s:stop()
  s:setPitch(pitch or 1)
  s:play()
end

local function say(text, seconds)
  message, messageTime = text, seconds or 2
end

-------------------------------------------------------------------------------
-- The view: characters, events and effects

local function tilePos(x, y)
  return MAP_X + (x - 1) * TILE, MAP_Y + (y - 1) * TILE
end

local function newActor(kind, x, y)
  local px, py = tilePos(x, y)
  return { kind = kind, x = px, y = py, tx = px, ty = py, flash = 0, bump = 0, bdx = 0, bdy = 0, facing = 1, seed = love.math.random() * 4 }
end

local function resetView()
  view.actors = { player = newActor("cupid", run.player.x, run.player.y) }
  for _, e in ipairs(run.enemies) do view.actors[e.id] = newActor(e.kind, e.x, e.y) end
  view.shots, view.particles, view.timeline, view.hidden = {}, {}, {}, {}
  view.busyUntil = view.clock
  view.dangerDirty, view.dangerAlpha = true, 0
  queued = nil
end

local function busy()
  return #view.timeline > 0 or view.clock < view.busyUntil
end

local function shake(amount, seconds)
  if amount >= view.shake or view.shakeTime <= 0 then
    view.shake, view.shakeTime, view.shakeLength = amount, seconds, seconds
  end
end

local function particle(x, y, color, speed, life, size)
  local a = love.math.random() * math.pi * 2
  local v = speed * (0.4 + love.math.random() * 0.6)
  view.particles[#view.particles + 1] = {
    x = x, y = y, vx = math.cos(a) * v, vy = math.sin(a) * v - speed * 0.3,
    life = life, max = life, color = color, size = size or 1,
  }
end

local function burst(x, y, colors, n, speed)
  for i = 1, n do particle(x, y, colors[i % #colors + 1], speed or 70, 0.35 + love.math.random() * 0.25, love.math.random() < 0.3 and 2 or 1) end
end

local function enemyById(id)
  for _, e in ipairs(run.enemies) do
    if e.id == id then return e end
  end
end

-- Shows one event from game.lua.
local function show(e)
  local t = e.type
  if t == "move" then
    local a = view.actors[e.id]
    if a then a.tx, a.ty = tilePos(e.x, e.y) end
  elseif t == "bump" then
    local a = view.actors[e.id]
    if a then a.bump, a.bdx, a.bdy = 1, e.dx, e.dy end
  elseif t == "arrow" or t == "shot" then
    local fx, fy = tilePos(e.fromX, e.fromY)
    local tx, ty = tilePos(e.x, e.y)
    view.shots[#view.shots + 1] = {
      fx = fx, fy = fy, tx = tx, ty = ty, t = 0, length = e.flight,
      angle = math.atan2(e.y - e.fromY, e.x - e.fromX), enemy = t == "shot",
      land = t == "arrow" and dungeon.key(e.x, e.y) or nil,
    }
    play("shoot", t == "shot" and 0.75 or 1)
  elseif t == "hit" then
    local a = view.actors[e.id]
    local px, py = tilePos(e.x, e.y)
    if a then a.flash = 0.15 end
    if e.dead then
      if e.cause ~= "fuse" then play("kill", 0.95 + love.math.random() * 0.1) end
      burst(px + 8, py + 9, BITS[e.kind], 16)
      view.actors[e.id] = nil
      shake(1.5, 0.12)
    else
      play("hit")
      burst(px + 8, py + 8, { C.text, C.pink }, 5, 50)
      shake(1, 0.08)
    end
  elseif t == "hurt" then
    lastHit = e.by or "blast"
    play("hurt")
    view.actors.player.flash = 0.22
    view.red = 0.5
    shake(3, 0.25)
    if e.saved then
      say("Second Chance kept you going!", 3)
      play("bless")
    end
  elseif t == "blast" then
    local px, py = tilePos(e.x, e.y)
    play("blast")
    shake(4, 0.3)
    view.particles[#view.particles + 1] = { ring = true, x = px + 8, y = py + 8, life = 0.25, max = 0.25 }
    burst(px + 8, py + 8, { C.gold, hex("ff9a3d"), hex("e8434d"), hex("4b4763") }, 34, 110)
  elseif t == "lit" then
    play("fuse")
  elseif t == "pickup" then
    play("pickup")
    local px, py = tilePos(e.x, e.y)
    burst(px + 8, py + 8, e.what == "heart" and { C.pink, C.text } or { C.gold, C.text }, 8, 40)
    if e.what == "heart" then say("+1 heart", 1.2) else say(e.n == 1 and "+1 arrow" or ("+" .. e.n .. " arrows"), 1.2) end
  elseif t == "heal" then
    play("pickup", 1.25)
    local a = view.actors.player
    burst(a.x + 8, a.y + 6, { C.pink, C.text }, 10, 45)
    say("Feast: +1 heart", 1.5)
  elseif t == "cleared" then
    play("bless")
    say("Floor clear! The stairs will give you a blessing.", 3.5)
  end
end

-- Lines up a turn's events in time: yours first, then the monsters'. An
-- arrow has to land before what it hits reacts.
local function schedule(events)
  local t, monsters = 0, false
  for _, e in ipairs(events) do
    if e.phase == "monsters" and not monsters then
      monsters = true
      t = math.max(t, 0.1)
    end
    view.timeline[#view.timeline + 1] = { at = view.clock + t, event = e }
    if e.type == "arrow" or e.type == "shot" then
      local tiles = math.abs(e.x - e.fromX) + math.abs(e.y - e.fromY)
      e.flight = math.max(0.05, tiles * 0.03)
      t = t + e.flight
      if e.type == "arrow" then
        local k = dungeon.key(e.x, e.y)
        view.hidden[k] = (view.hidden[k] or 0) + 1
      end
    elseif e.type == "bump" then
      t = t + 0.05
    elseif e.type == "blast" then
      t = t + 0.08
    end
  end
  view.busyUntil = view.clock + t + 0.08
  view.dangerDirty, view.dangerAlpha = true, 0
end

local function updateView(dt)
  view.clock = view.clock + dt
  while view.timeline[1] and view.timeline[1].at <= view.clock do
    show(table.remove(view.timeline, 1).event)
  end
  for _, a in pairs(view.actors) do
    local k = math.min(1, dt * 22)
    a.x, a.y = a.x + (a.tx - a.x) * k, a.y + (a.ty - a.y) * k
    if math.abs(a.tx - a.x) < 0.3 then a.x = a.tx end
    if math.abs(a.ty - a.y) < 0.3 then a.y = a.ty end
    a.flash = math.max(0, a.flash - dt)
    a.bump = math.max(0, a.bump - dt / 0.15)
  end
  for i = #view.shots, 1, -1 do
    local s = view.shots[i]
    s.t = s.t + dt
    if s.t >= s.length then
      if s.land then view.hidden[s.land] = math.max(0, (view.hidden[s.land] or 1) - 1) end
      table.remove(view.shots, i)
    end
  end
  for i = #view.particles, 1, -1 do
    local p = view.particles[i]
    p.life = p.life - dt
    if p.life <= 0 then
      table.remove(view.particles, i)
    elseif p.float then
      p.y = p.y + p.vy * dt
    elseif not p.ring then
      p.x, p.y = p.x + p.vx * dt, p.y + p.vy * dt
      p.vx, p.vy = p.vx * (1 - dt * 4), p.vy * (1 - dt * 4) + 160 * dt
    end
  end
  view.shakeTime = math.max(0, view.shakeTime - dt)
  view.red = math.max(0, view.red - dt * 1.6)
  -- Sparks from lit fuses, and from the stairs once they're open.
  if run and screen ~= "title" then
    for _, e in ipairs(run.enemies) do
      local a = view.actors[e.id]
      if e.lit and a and love.math.random() < dt * 30 then
        particle(a.x + 10, a.y + 2, love.math.random() < 0.5 and C.gold or hex("ff9a3d"), 25, 0.25)
      end
    end
    if run.cleared and love.math.random() < dt * 8 then
      local sx, sy = tilePos(run.map.stairs.x, run.map.stairs.y)
      view.particles[#view.particles + 1] = { x = sx + 3 + love.math.random() * 10, y = sy + 12, vx = 0, vy = -22, life = 0.8, max = 0.8, color = C.pink, size = 1, float = true }
    end
  end
  -- The red tiles: worked out again once a turn has played out.
  if run and not busy() then
    if view.dangerDirty then
      danger, view.dangerDirty = game.danger(run), false
    end
    view.dangerAlpha = math.min(1, view.dangerAlpha + dt * 8)
  end
end

-------------------------------------------------------------------------------
-- Playing

-- Says how a monster fights the first time you meet it in a run.
local function introduce()
  for _, kind in ipairs({ "blob", "skeleton", "bomb", "brute" }) do
    for _, e in ipairs(run.enemies) do
      if e.kind == kind and not seen[kind] then
        seen[kind] = true
        say(INTRO[kind], 6)
        return true
      end
    end
  end
  return false
end

local function startRun()
  run = game.newRun(function(n) return love.math.random(n) end)
  newBest, seen, lastHit = false, {}, nil
  resetView()
  screen = "play"
  introduce()
end

local function fadeThen(fn)
  view.fading = true
  cupid.tween(view, 0.22, { fade = 1 }, "inQuad", function()
    fn()
    cupid.tween(view, 0.3, { fade = 0 }, "outQuad", function() view.fading = false end)
  end)
end

-- A new monster's introduction comes first, then a message that's still
-- showing (the blessing you took), then the floor's number.
local function nextFloor()
  game.nextFloor(run)
  resetView()
  screen = "play"
  if not introduce() and messageTime <= 0 then say(("Floor %d"):format(run.depth), 2) end
end

local function takeStairs()
  play("stairs")
  local cleared = run.cleared
  fadeThen(function()
    offers = cleared and blessings.offer(run.player, function(n) return love.math.random(n) end) or {}
    if #offers > 0 then
      choice = 1
      screen = "bless"
    else
      if not cleared then say("You left monsters behind, so no blessing this time.", 3) end
      nextFloor()
    end
  end)
end

local function endRun()
  messageTime = 0
  if run.depth > best then
    best, newBest = run.depth, true
    cupid.save("best", best)
  end
  screen = "dead"
end

local function perform(action)
  local result = game.act(run, action)
  if result == "blocked" then
    if action.kind == "shoot" then
      say("You're out of arrows. Walk over them to pick them up.", 2.5)
    else
      -- A little nudge toward the wall, so the key press shows.
      local a = view.actors.player
      a.bump, a.bdx, a.bdy = 0.45, action.dx, action.dy
    end
    return
  end
  if screen == "aim" then screen = "play" end
  schedule(run.events)
  if result == "stairs" then
    takeStairs()
  elseif result == "dead" then
    screen = "over"
    cupid.after(1, endRun)
  end
end

local DIRECTIONS = { left = { -1, 0 }, right = { 1, 0 }, up = { 0, -1 }, down = { 0, 1 } }

local function playInput()
  local input = cupid.input
  if input.pressed("cancel") and screen == "aim" then
    screen = "play"
    return
  end
  if input.pressed("shoot") then
    if screen == "aim" then
      screen = "play"
    elseif run.player.arrows > 0 then
      screen = "aim"
    else
      say("You're out of arrows. Walk over them to pick them up.", 2.5)
    end
    return
  end
  local action
  for name, d in pairs(DIRECTIONS) do
    if input.pressed(name) then
      action = { kind = screen == "aim" and "shoot" or "move", dx = d[1], dy = d[2] }
    end
  end
  if not action and input.pressed("wait") and screen == "play" then action = { kind = "wait" } end
  if action then
    if busy() or view.fading then queued = action else perform(action) end
  end
end

local function blessInput()
  local input = cupid.input
  local picked
  if input.pressed("left") then choice = (choice - 2) % #offers + 1; play("select") end
  if input.pressed("right") then choice = choice % #offers + 1; play("select") end
  if input.pressed("one") and offers[1] then choice, picked = 1, true end
  if input.pressed("two") and offers[2] then choice, picked = 2, true end
  if input.pressed("three") and offers[3] then choice, picked = 3, true end
  if input.pressed("confirm") then picked = true end
  if picked and not view.fading then
    offers[choice].take(run.player)
    play("bless")
    say(offers[choice].name .. ": " .. offers[choice].text, 3.5)
    fadeThen(nextFloor)
  end
end

function love.update(dt)
  time = time + dt
  cupid.update(dt)
  if cupid.input.pressed("music") and music then
    musicOn = not musicOn
    cupid.save("music", musicOn)
    if musicOn then music:play() else music:pause() end
  end
  messageTime = math.max(0, messageTime - dt)
  if screen == "title" then
    if cupid.input.pressed("confirm") and not view.fading then
      play("select")
      fadeThen(startRun)
    end
  elseif screen == "play" or screen == "aim" then
    if not view.fading then playInput() end
    if queued and not busy() and not view.fading and (screen == "play" or screen == "aim") then
      local action = queued
      queued = nil
      perform(action)
    end
  elseif screen == "bless" then
    blessInput()
  elseif screen == "dead" then
    if cupid.input.pressed("confirm") and not view.fading then
      play("select")
      fadeThen(startRun)
    end
  end
  updateView(dt)
end

-------------------------------------------------------------------------------
-- Drawing

local function color(c, a)
  love.graphics.setColor(c[1], c[2], c[3], a or 1)
end

local function rect(x, y, w, h)
  love.graphics.rectangle("fill", x, y, w, h)
end

-- Text is drawn after the pixel art is scaled up, so that it stays sharp.
-- x, y and width are in the game's pixels; size is the font's height in them.
local function label(text, x, y, size, c, align, width, alpha)
  labels[#labels + 1] = { text = text, x = x, y = y, size = size, color = c or C.text, align = align, width = width, alpha = alpha or 1 }
end

local function font(size)
  local px = math.max(8, math.floor(size * scale + 0.5))
  if not fonts[px] then fonts[px] = love.graphics.newFont(px) end
  return fonts[px]
end

local function drawLabels()
  for _, l in ipairs(labels) do
    love.graphics.setFont(font(l.size))
    local x, y = offsetX + l.x * scale, offsetY + l.y * scale
    local shadow = math.max(1, math.floor(scale * 0.6))
    for pass = 1, 2 do
      if pass == 1 then love.graphics.setColor(0.04, 0.02, 0.08, 0.85 * l.alpha) else color(l.color, l.alpha) end
      local o = pass == 1 and shadow or 0
      if l.align then
        love.graphics.printf(l.text, x + o, y + o, (l.width or VW) * scale, l.align)
      else
        love.graphics.print(l.text, x + o, y + o)
      end
    end
  end
end

local function icon(frame, x, y, alpha)
  local s = sprites.icons
  if not s then return end
  love.graphics.setColor(1, 1, 1, alpha or 1)
  love.graphics.draw(s.image, s.quads[frame], x, y)
end

-- A little pseudo-random number for each tile, so the floor looks worn.
local function noise(x, y, n)
  return (x * 7919 + y * 6271 + (run and run.depth or 0) * 3301 + n * 104729) % 97
end

local function drawPillar(px, py)
  -- A block that rises 4 pixels out of the floor: its top, then its front.
  color(C.outline)
  rect(px, py - 5, TILE, TILE + 5)
  color(C.wallTop)
  rect(px + 1, py - 4, TILE - 2, 10)
  color(C.wallLine)
  rect(px + 1, py - 4, TILE - 2, 1)
  color(C.wallFace)
  rect(px + 1, py + 6, TILE - 2, 9)
  color(C.wallDark)
  rect(px + 1, py + 10, TILE - 2, 1)
  rect(px + 7, py + 6, 1, 4)
  rect(px + 4, py + 11, 1, 4)
  rect(px + 11, py + 11, 1, 4)
end

local function drawRoom()
  -- The walls around the room, and the back wall's face.
  color(C.outline)
  rect(MAP_X - 8, MAP_Y - 17, MAP_W + 16, MAP_H + 25)
  color(C.wallTop)
  rect(MAP_X - 7, MAP_Y - 16, MAP_W + 14, MAP_H + 23)
  color(C.wallLine)
  rect(MAP_X - 7, MAP_Y - 16, MAP_W + 14, 1)
  color(C.wallFace)
  rect(MAP_X, MAP_Y - 10, MAP_W, 10)
  color(C.wallDark)
  for row = 0, 1 do
    rect(MAP_X, MAP_Y - 10 + row * 5 + 4, MAP_W, 1)
    for bx = (row * 8), MAP_W - 1, 16 do rect(MAP_X + bx, MAP_Y - 10 + row * 5, 1, 4) end
  end
  color(C.outline)
  rect(MAP_X - 1, MAP_Y - 1, MAP_W + 2, MAP_H + 2)
  -- The floor.
  for y = 1, dungeon.H do
    for x = 1, dungeon.W do
      local px, py = tilePos(x, y)
      color((x + y) % 2 == 0 and C.floorA or C.floorB)
      rect(px, py, TILE, TILE)
      color(C.speck)
      for n = 1, 2 do
        local h = noise(x, y, n)
        if h % 3 == 0 then rect(px + h % 14 + 1, py + (h * 7) % 14 + 1, 1, 1) end
      end
    end
  end
  -- The back wall's shadow on the floor.
  love.graphics.setColor(0, 0, 0, 0.25)
  rect(MAP_X, MAP_Y, MAP_W, 3)
  -- The stairs: steps going down into the dark.
  local sx, sy = tilePos(run.map.stairs.x, run.map.stairs.y)
  color(C.hole)
  rect(sx + 1, sy + 1, TILE - 2, TILE - 2)
  for i = 0, 3 do
    local shade = 0.85 - i * 0.2
    love.graphics.setColor(C.wallTop[1] * shade, C.wallTop[2] * shade, C.wallTop[3] * shade)
    rect(sx + 2 + i, sy + 2 + i * 3, TILE - 4 - i * 2, 2)
  end
  if run.cleared then
    love.graphics.setBlendMode("add")
    color(C.pink, 0.22 + 0.12 * math.sin(time * 4))
    rect(sx, sy, TILE, TILE)
    love.graphics.setBlendMode("alpha")
  end
end

local function drawDanger()
  for y = 1, dungeon.H do
    for x = 1, dungeon.W do
      if danger[dungeon.key(x, y)] then
        local px, py = tilePos(x, y)
        color(C.danger, 0.28 * view.dangerAlpha)
        rect(px, py, TILE, TILE)
        color(C.danger, 0.65 * view.dangerAlpha)
        love.graphics.rectangle("line", px + 1.5, py + 1.5, TILE - 3, TILE - 3)
      end
    end
  end
end

local function drawItems()
  for k, item in pairs(run.items) do
    local x, y = k % 64, math.floor(k / 64)
    local px, py = tilePos(x, y)
    local arrows = item.arrows - (view.hidden[k] or 0)
    if arrows > 0 and sprites.arrow then
      love.graphics.setColor(1, 1, 1)
      love.graphics.draw(sprites.arrow.image, sprites.arrow.quads[1], px, py + 2)
      if arrows > 1 then label("x" .. arrows, px + 9, py + 8, 6, C.gold) end
    end
    if item.heart and sprites.heart then
      love.graphics.setColor(1, 1, 1)
      love.graphics.draw(sprites.heart.image, sprites.heart.quads[1], px, py + (math.sin(time * 3) > 0 and -1 or 0))
    end
  end
end

local function drawAim()
  for _, d in pairs(DIRECTIONS) do
    local hits, lx, ly = game.arrowPath(run, d[1], d[2])
    local x, y = run.player.x, run.player.y
    while x ~= lx or y ~= ly do
      x, y = x + d[1], y + d[2]
      local px, py = tilePos(x, y)
      color(C.pink, 0.8)
      rect(px + 7, py + 7, 2, 2)
    end
    -- Brackets around each monster that the arrow would hit.
    for _, e in ipairs(hits) do
      local px, py = tilePos(e.x, e.y)
      color(C.pink)
      rect(px, py, 4, 1); rect(px, py, 1, 4)
      rect(px + 12, py, 4, 1); rect(px + 15, py, 1, 4)
      rect(px, py + 15, 4, 1); rect(px, py + 12, 1, 4)
      rect(px + 12, py + 15, 4, 1); rect(px + 15, py + 12, 1, 4)
    end
  end
end

local function drawSprite(s, frame, x, y, facing, r, g, b, a)
  local sx = facing < 0 and -1 or 1
  love.graphics.setColor(r or 1, g or 1, b or 1, a or 1)
  love.graphics.draw(s.image, s.quads[frame], sx < 0 and x + s.width or x, y, 0, sx, 1)
end

local function drawActor(id, a)
  local s = sprites[a.kind]
  local e = id ~= "player" and enemyById(id) or nil
  local facing = a.facing
  if id == "player" then facing = run.player.facing elseif e then facing = e.facing end
  local push = math.sin(math.pi * (1 - a.bump)) * (a.bump > 0 and 5 or 0)
  local x = math.floor(a.x + a.bdx * push + 0.5)
  local y = math.floor(a.y + a.bdy * push + 0.5)
  love.graphics.setColor(0, 0, 0, 0.35)
  love.graphics.ellipse("fill", x + 8, y + 14, 6, 2)
  if not s then
    color(C.pink)
    rect(x + 3, y + 3, 10, 10)
    return
  end
  local frame = math.floor((time + a.seed) * s.fps) % s.frames + 1
  if e and e.armor and whiteShader then
    -- Armor: a steel-blue outline.
    love.graphics.setShader(whiteShader)
    for _, o in ipairs({ { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } }) do
      drawSprite(s, frame, x + o[1], y + o[2], facing, 0.55, 0.82, 1, 0.95)
    end
    love.graphics.setShader()
  end
  drawSprite(s, frame, x, y, facing)
  if whiteShader then
    local lit = e and e.lit and math.sin(time * 22) > 0
    if a.flash > 0 or lit then
      love.graphics.setShader(whiteShader)
      if a.flash > 0 then drawSprite(s, frame, x, y, facing, 1, 1, 1, 0.9) else drawSprite(s, frame, x, y, facing, 1, 0.25, 0.3, 0.7) end
      love.graphics.setShader()
    end
  end
  if e and e.maxhp > 1 then
    -- Pips for monsters that take more than one hit.
    local w = e.maxhp * 4 - 1
    for i = 1, e.maxhp do
      color(C.outline)
      rect(x + 8 - w / 2 + (i - 1) * 4 - 1, y - 3, 5, 4)
      if i <= e.hp then color(e.armor and i == e.hp and hex("8fd3ff") or C.danger) else color(C.wallDark) end
      rect(x + 8 - w / 2 + (i - 1) * 4, y - 2, 3, 2)
    end
  end
  if e and e.tired then label("z", x + 12, y - 6 - math.floor(time * 2 % 2), 7, C.lilac) end
end

local function drawWorld()
  drawRoom()
  if (screen == "play" or screen == "aim") and not busy() and not view.fading then drawDanger() end
  drawItems()
  -- Pillars and characters, back to front, so that nearer ones overlap.
  local list = {}
  for y = 1, dungeon.H do
    for x = 1, dungeon.W do
      if not dungeon.open(run.map, x, y) then
        local px, py = tilePos(x, y)
        list[#list + 1] = { y = py, pillar = true, px = px, py = py }
      end
    end
  end
  for id, a in pairs(view.actors) do list[#list + 1] = { y = a.y + 0.5, id = id, a = a } end
  table.sort(list, function(p, q) return p.y < q.y end)
  for _, d in ipairs(list) do
    if d.pillar then drawPillar(d.px, d.py) else drawActor(d.id, d.a) end
  end
  if screen == "aim" and not busy() then drawAim() end
  for _, s in ipairs(view.shots) do
    local k = math.min(1, s.t / s.length)
    local x, y = s.fx + (s.tx - s.fx) * k + 8, s.fy + (s.ty - s.fy) * k + 8
    if sprites.arrow then
      if s.enemy then love.graphics.setColor(0.95, 0.9, 0.8) else love.graphics.setColor(1, 1, 1) end
      love.graphics.draw(sprites.arrow.image, sprites.arrow.quads[1], math.floor(x), math.floor(y), s.angle, 1, 1, 8, 8)
    end
  end
  for _, p in ipairs(view.particles) do
    local k = p.life / p.max
    if p.ring then
      color(C.gold, k)
      love.graphics.setLineWidth(2)
      love.graphics.circle("line", p.x, p.y, 4 + (1 - k) * 22)
      love.graphics.setLineWidth(1)
    else
      color(p.color, p.float and k or math.min(1, k * 2))
      rect(math.floor(p.x), math.floor(p.y), p.size, p.size)
    end
  end
  if view.red > 0 then
    color(C.danger, view.red * 0.45)
    rect(0, 0, VW, VH)
  end
end

local function drawPanels()
  local p = run.player
  label(("Floor %d"):format(run.depth), MAP_X, 4, 11, C.text, "center", MAP_W)
  -- Left: your hearts, arrows and how many monsters you've defeated.
  label("Hearts", 12, 38, 7, C.dim)
  for i = 1, p.maxhp do icon(i <= p.hp and 1 or 2, 12 + (i - 1) * 10, 49) end
  -- Your quiver: an arrow standing up for each one, dim when it's on the floor.
  label("Arrows", 12, 62, 7, C.dim)
  if sprites.arrow then
    for i = 1, p.quiver do
      love.graphics.setColor(1, 1, 1, i <= p.arrows and 1 or 0.22)
      love.graphics.draw(sprites.arrow.image, sprites.arrow.quads[1], 16 + (i - 1) * 6, 82, -math.pi / 2, 1, 1, 8, 8)
    end
  end
  label("Defeated", 12, 96, 7, C.dim)
  label(tostring(run.kills), 12, 106, 9, C.text)
  local keys = { "Move: arrow keys", "Shoot: Space", "Wait: Z", "Music: M" }
  for i, k in ipairs(keys) do label(k, 12, 134 + (i - 1) * 11, 6.5, C.dim) end
  -- Right: your blessings.
  label("Blessings", 290, 38, 7, C.dim)
  local owned = blessings.owned(p)
  if #owned == 0 then
    label("Clear a floor for one.", 290, 50, 6.5, C.dim, "left", 90)
  end
  for i, name in ipairs(owned) do
    icon(3, 290, 51 + (i - 1) * 11)
    label(name, 301, 49 + (i - 1) * 11, 7, C.text)
  end
  if best > 0 then label(("Best: floor %d"):format(best), 290, 176, 7, C.gold) end
  -- Bottom: a message, or what to do now.
  local line
  if messageTime > 0 and message then
    line = message
  elseif screen == "aim" then
    line = "Shoot which way? Press an arrow key. Space cancels."
  elseif danger[dungeon.key(p.x, p.y)] and not busy() then
    line = "You're on a red tile: a monster will hit you there."
  elseif run.cleared then
    line = "Take the stairs to choose a blessing."
  else
    line = "Red tiles: where monsters will hit next turn."
  end
  label(line, 76, 192, 7, (messageTime > 0 or screen == "aim") and C.text or C.dim, "center", 232)
end

local function drawTitle()
  color(C.bg)
  rect(0, 0, VW, VH)
  -- A few faint hearts on the wall.
  for i = 0, 11 do
    for j = 0, 5 do
      if (i + j) % 2 == 0 then
        color(C.floorB)
        local x, y = i * 34 + (j % 2) * 17, j * 38 + 6
        rect(x + 1, y, 2, 1); rect(x + 4, y, 2, 1); rect(x, y + 1, 7, 2); rect(x + 1, y + 3, 5, 1); rect(x + 2, y + 4, 3, 1); rect(x + 3, y + 5, 1, 1)
      end
    end
  end
  label("Cupid's Descent", 0, 26, 24, C.pink, "center", VW)
  label("A dungeon that goes down forever. How deep can you get?", 0, 62, 8, C.dim, "center", VW)
  local s = sprites.cupid
  if s then
    local frame = math.floor(time * s.fps) % s.frames + 1
    love.graphics.setColor(1, 1, 1)
    love.graphics.draw(s.image, s.quads[frame], VW / 2 - 24, 82, 0, 3, 3)
  end
  for i, kind in ipairs({ "blob", "skeleton", "bomb", "brute" }) do
    local m = sprites[kind]
    if m then
      local frame = math.floor(time * m.fps + i) % m.frames + 1
      local x = i <= 2 and (VW / 2 - 110 + (i - 1) * 36) or (VW / 2 + 42 + (i - 3) * 36)
      love.graphics.setColor(1, 1, 1)
      love.graphics.draw(m.image, m.quads[frame], x + (i <= 2 and 0 or 32), 98, 0, i <= 2 and 2 or -2, 2)
    end
  end
  label("Press Space to start", 0, 146, 11, C.text, "center", VW, 0.65 + 0.35 * math.sin(time * 3))
  if best > 0 then label(("Best: floor %d"):format(best), 0, 164, 8, C.gold, "center", VW) end
  label("Arrow keys move and attack.  Space shoots.  Z waits.  M turns the music on or off.", 0, 196, 6.5, C.dim, "center", VW)
end

local function drawBless()
  color(C.bg)
  rect(0, 0, VW, VH)
  label(("Floor %d cleared"):format(run.depth), 0, 18, 14, C.gold, "center", VW)
  label("Choose a blessing", 0, 40, 9, C.text, "center", VW)
  local w, h, gap = 110, 104, 10
  local total = #offers * w + (#offers - 1) * gap
  for i, b in ipairs(offers) do
    local x, y = (VW - total) / 2 + (i - 1) * (w + gap), 60
    local on = i == choice
    color(on and C.pink or C.outline)
    rect(x - 2, y - 2, w + 4, h + 4)
    color(on and C.cardOn or C.card)
    rect(x, y, w, h)
    icon(3, x + w / 2 - 4, y + 8)
    label(b.name, x, y + 20, 9, on and C.text or C.lilac, "center", w)
    label(b.text, x + 8, y + 38, 7, C.dim, "center", w - 16)
    label(tostring(i), x, y + h - 14, 7, on and C.pink or C.dim, "center", w)
  end
  label("Left and right to choose, Space to take it", 0, 178, 7, C.dim, "center", VW)
end

local function drawOver()
  love.graphics.setColor(0.04, 0.02, 0.08, 0.78)
  rect(0, 0, VW, VH)
  label("Your run is over", 0, 56, 16, C.pink, "center", VW)
  local monsters = run.kills == 1 and "1 monster" or (run.kills .. " monsters")
  local CAUSES = { blob = "A blob got you.", skeleton = "A skeleton's arrow got you.", brute = "A brute got you.", blast = "A bomb blast got you." }
  label(CAUSES[lastHit] or "", 0, 80, 8, C.dim, "center", VW)
  label(("You reached floor %d and defeated %s."):format(run.depth, monsters), 0, 94, 8, C.text, "center", VW)
  if newBest then
    label("That's your best run yet!", 0, 110, 8, C.gold, "center", VW)
  else
    label(("Your best: floor %d"):format(best), 0, 110, 8, C.gold, "center", VW)
  end
  label("Press Space to try again", 0, 138, 11, C.text, "center", VW, 0.65 + 0.35 * math.sin(time * 3))
end

function love.draw()
  labels = {}
  love.graphics.setCanvas(canvas)
  love.graphics.clear(C.bg[1], C.bg[2], C.bg[3], 1)
  if screen == "title" then
    drawTitle()
  elseif screen == "bless" then
    drawBless()
  else
    drawWorld()
    drawPanels()
    if screen == "dead" then drawOver() end
  end
  love.graphics.setCanvas()

  love.graphics.clear(0.03, 0.02, 0.05, 1)
  local sx, sy = 0, 0
  if view.shakeTime > 0 then
    local k = view.shake * view.shakeTime / view.shakeLength
    sx, sy = love.math.random(-1, 1) * k, love.math.random(-1, 1) * k
  end
  love.graphics.setColor(1, 1, 1)
  love.graphics.draw(canvas, offsetX + math.floor(sx) * scale, offsetY + math.floor(sy) * scale, 0, scale, scale)
  drawLabels()
  if view.fade > 0 then
    love.graphics.setColor(0.03, 0.02, 0.05, view.fade)
    love.graphics.rectangle("fill", 0, 0, love.graphics.getDimensions())
  end
end
