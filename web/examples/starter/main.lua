-- Heart Catcher: a starter that uses all three asset tools.
--
--   sprites/hero.png   a 4-frame walk strip (open it: the sprite editor)
--   sprites/heart.png  one 16x16 image
--   sfx/jump.sfx       sound effects: edit the .sfx, the editor bakes
--   sfx/catch.sfx      a .wav next to it that LÖVE plays
--   music/theme.song   a song: the editor bakes music/theme.wav
--
-- Change any of them, press F5, and the game uses the new version.

local W, H = 400, 240
local GROUND = 200
local FRAMES, FPS = 4, 10

local hero = { x = W / 2, y = GROUND, vy = 0, dir = 1, t = 0, onGround = true }
local hearts = {}
local score, best, missed = 0, 0, 0
local spawnTimer = 0
local img, quads, heartImg, sounds, music = nil, {}, nil, {}, nil

-- Loads a file if it's there, so the game still runs while you rename things.
local function try(fn, ...)
  local ok, value = pcall(fn, ...)
  if ok then return value end
end

function love.load()
  love.graphics.setDefaultFilter("nearest", "nearest")
  img = try(love.graphics.newImage, "sprites/hero.png")
  if img then
    local fw = img:getWidth() / FRAMES
    for i = 0, FRAMES - 1 do
      quads[i + 1] = love.graphics.newQuad(i * fw, 0, fw, img:getHeight(), img:getDimensions())
    end
  end
  heartImg = try(love.graphics.newImage, "sprites/heart.png")
  sounds.jump = try(love.audio.newSource, "sfx/jump.wav", "static")
  sounds.catch = try(love.audio.newSource, "sfx/catch.wav", "static")
  music = try(love.audio.newSource, "music/theme.wav", "stream")
  if music then
    music:setLooping(true)
    music:setVolume(0.5)
    music:play()
  end
  best = tonumber(love.filesystem.read("best.txt") or "0") or 0
end

local function play(name)
  local s = sounds[name]
  if s then
    s:stop()
    s:play()
  end
end

function love.update(dt)
  -- Move and jump.
  local speed = 140
  local moving = false
  if love.keyboard.isDown("left", "a") then hero.x = hero.x - speed * dt; hero.dir = -1; moving = true end
  if love.keyboard.isDown("right", "d") then hero.x = hero.x + speed * dt; hero.dir = 1; moving = true end
  hero.x = math.max(12, math.min(W - 12, hero.x))
  hero.vy = hero.vy + 700 * dt
  hero.y = hero.y + hero.vy * dt
  if hero.y >= GROUND then
    hero.y, hero.vy, hero.onGround = GROUND, 0, true
  end
  hero.t = moving and hero.t + dt or 0

  -- Hearts fall faster as the score goes up.
  spawnTimer = spawnTimer - dt
  if spawnTimer <= 0 then
    spawnTimer = math.max(0.35, 1.1 - score * 0.02)
    table.insert(hearts, { x = love.math.random(16, W - 16), y = -16, vy = 50 + score * 2, wobble = love.math.random() * 6 })
  end
  for i = #hearts, 1, -1 do
    local h = hearts[i]
    h.y = h.y + h.vy * dt
    h.wobble = h.wobble + dt * 4
    if math.abs(h.x - hero.x) < 16 and math.abs(h.y - (hero.y - 12)) < 18 then
      table.remove(hearts, i)
      score = score + 1
      play("catch")
    elseif h.y > H + 16 then
      table.remove(hearts, i)
      missed = missed + 1
      if missed >= 5 then
        best = math.max(best, score)
        love.filesystem.write("best.txt", tostring(best))
        score, missed, hearts = 0, 0, {}
      end
    end
  end
end

function love.keypressed(key)
  if (key == "space" or key == "up" or key == "w") and hero.onGround then
    hero.vy, hero.onGround = -300, false
    play("jump")
  elseif key == "m" and music then
    if music:isPlaying() then music:pause() else music:play() end
  elseif key == "escape" then
    love.event.quit()
  end
end

function love.draw()
  local sx, sy = love.graphics.getWidth() / W, love.graphics.getHeight() / H
  local s = math.min(sx, sy)
  love.graphics.push()
  love.graphics.translate((love.graphics.getWidth() - W * s) / 2, (love.graphics.getHeight() - H * s) / 2)
  love.graphics.scale(s)

  love.graphics.clear(0.07, 0.07, 0.08)
  love.graphics.setColor(0.13, 0.76, 0.48)
  love.graphics.rectangle("fill", 0, GROUND + 8, W, H - GROUND)
  love.graphics.setColor(1, 1, 1)

  for _, h in ipairs(hearts) do
    local x = h.x + math.sin(h.wobble) * 3
    if heartImg then
      love.graphics.draw(heartImg, x, h.y, 0, 1, 1, heartImg:getWidth() / 2, heartImg:getHeight() / 2)
    else
      love.graphics.setColor(1, 0.24, 0.55)
      love.graphics.circle("fill", x, h.y, 7)
      love.graphics.setColor(1, 1, 1)
    end
  end

  if img and #quads > 0 then
    local frame = math.floor(hero.t * FPS) % FRAMES + 1
    local _, _, fw, fh = quads[frame]:getViewport()
    love.graphics.draw(img, quads[frame], hero.x, hero.y + 8, 0, hero.dir, 1, fw / 2, fh)
  else
    love.graphics.setColor(0.23, 0.42, 1)
    love.graphics.rectangle("fill", hero.x - 8, hero.y - 16, 16, 24)
    love.graphics.setColor(1, 1, 1)
  end

  love.graphics.print(("HEARTS %d   BEST %d   MISSED %d/5"):format(score, best, missed), 8, 8)
  love.graphics.setColor(1, 1, 1, 0.5)
  love.graphics.print("arrows move  space jumps  m music", 8, H - 18)
  love.graphics.setColor(1, 1, 1)
  love.graphics.pop()
end
