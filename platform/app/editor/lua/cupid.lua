-- cupid.lua: Cupid's helper library for LÖVE games.
--
--   local cupid = require("cupid")
--
-- The editor adds this file to your game when you run, export or publish
-- it, so it isn't one of your project's files. To change it, put your own
-- cupid.lua in the project (start from a copy of this one). The editor then
-- uses yours.
--
-- What's in it:
--   collision   cupid.overlaps(a, b) and cupid.pointInside(box, x, y) for
--               tables with x, y, w and h, cupid.rectsOverlap(...) and
--               cupid.circlesOverlap(...)
--   moving      cupid.move(box, dx, dy, walls): moves a box, and stops it
--               at walls and slides it along them
--   sprites     cupid.sprite("sprites/hero.png"): the image with its
--               animation's frames from the sprite editor
--   input       cupid.input.bind("jump", {"space", "pad:a"}), then
--               cupid.input.down / pressed / released("jump")
--   tweening    cupid.tween(obj, 0.5, {x = 300}, "outQuad"),
--               cupid.after(2, fn) and cupid.every(1, fn)
--   saving      cupid.save("best", 120), then cupid.load("best", 0) the
--               next time the game runs. A game gets 4 KB of saves.
--
-- Call cupid.update(dt) in love.update: it runs the tweens and timers and
-- reads the input. cupid listens to key, mouse and gamepad presses by
-- itself, so you don't have to pass them on.

local cupid = { version = "1.1" }

-------------------------------------------------------------------------------
-- JSON. cupid.json.decode(text) returns a value, or nil and a message.

local json = {}
cupid.json = json

local ESCAPES = { ['"'] = '"', ["\\"] = "\\", ["/"] = "/", b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }

local function utf8char(c)
  local f = math.floor
  if c < 0x80 then return string.char(c) end
  if c < 0x800 then return string.char(0xC0 + f(c / 64), 0x80 + c % 64) end
  if c < 0x10000 then return string.char(0xE0 + f(c / 4096), 0x80 + f(c / 64) % 64, 0x80 + c % 64) end
  return string.char(0xF0 + f(c / 262144), 0x80 + f(c / 4096) % 64, 0x80 + f(c / 64) % 64, 0x80 + c % 64)
end

function json.decode(text)
  local pos = 1
  local function fail(what)
    error(("%s at character %d"):format(what, pos), 0)
  end
  local function skip()
    pos = text:find("[^ \t\r\n]", pos) or #text + 1
  end
  local function str()
    pos = pos + 1
    local parts = {}
    while true do
      local s = text:find('["\\]', pos)
      if not s then fail("a string with no closing quote") end
      parts[#parts + 1] = text:sub(pos, s - 1)
      if text:sub(s, s) == '"' then
        pos = s + 1
        return table.concat(parts)
      end
      local c = text:sub(s + 1, s + 1)
      if c == "u" then
        local code = tonumber(text:sub(s + 2, s + 5), 16) or fail("a bad \\u escape")
        local low = text:sub(s + 6, s + 7) == "\\u" and tonumber(text:sub(s + 8, s + 11), 16)
        if code >= 0xD800 and code <= 0xDBFF and low and low >= 0xDC00 and low <= 0xDFFF then
          code = 0x10000 + (code - 0xD800) * 0x400 + (low - 0xDC00)
          s = s + 6
        end
        parts[#parts + 1] = utf8char(code)
        pos = s + 6
      else
        parts[#parts + 1] = ESCAPES[c] or fail("a bad escape")
        pos = s + 2
      end
    end
  end
  local value
  function value()
    skip()
    local c = text:sub(pos, pos)
    if c == "{" or c == "[" then
      local list, close, n = {}, c == "{" and "}" or "]", 0
      pos = pos + 1
      skip()
      if text:sub(pos, pos) == close then
        pos = pos + 1
        return list
      end
      while true do
        if close == "}" then
          skip()
          if text:sub(pos, pos) ~= '"' then fail("a name in quotes was expected") end
          local key = str()
          skip()
          if text:sub(pos, pos) ~= ":" then fail("':' was expected") end
          pos = pos + 1
          list[key] = value()
        else
          n = n + 1 -- counted, so that a null keeps its place
          list[n] = value()
        end
        skip()
        local d = text:sub(pos, pos)
        pos = pos + 1
        if d == close then return list end
        if d ~= "," then fail("',' or '" .. close .. "' was expected") end
      end
    elseif c == '"' then
      return str()
    end
    local word = text:match("^[%w%.%+%-]+", pos)
    if word == "true" or word == "false" or word == "null" then
      pos = pos + #word
      if word == "null" then return nil end
      return word == "true"
    end
    local n = word and tonumber(word)
    if not n then fail("'" .. c .. "' wasn't expected") end
    pos = pos + #word
    return n
  end
  local ok, result = pcall(function()
    local v = value()
    skip()
    if pos <= #text then fail("there's extra text after the end") end
    return v
  end)
  if ok then return result end
  return nil, result
end

-------------------------------------------------------------------------------
-- Saving. cupid.save(name, value) keeps a value for the next time the game
-- runs, and cupid.load(name) gives it back (or nil, or the default you pass:
-- cupid.load("best", 0)). cupid.save(name, nil) forgets it.
--
-- The limits are small on purpose:
--   * All of a game's saves together get 4 KB (cupid.SAVE_LIMIT bytes),
--     counted as the JSON text they're kept as. cupid.saveSize() tells you
--     how much they take now.
--   * A value is true, false, a number, text, or a table of those: a list
--     ({3, 1, 2}) or a table with text keys ({x = 10, name = "Bea"}).
--   * A name is 1 to 32 letters, digits, - and _.
-- When a save breaks a rule, cupid.save stops the game with an error that
-- says which, so you find out while you make the game. Nothing is saved then.
--
-- On Cupid, the saves stay in the browser of whoever plays: on the game's
-- page, and in the editor for each project (apart from the published game).
-- In desktop LÖVE they go to cupid-save.json in the game's save folder.
-- Nothing else a game writes is kept on Cupid: files from
-- love.filesystem.write are gone when the game stops.

cupid.SAVE_LIMIT = 4096
local SAVE_FILE = "/cupid/save.json" -- the Cupid player keeps this file
local DESKTOP_FILE = "cupid-save.json"

local saves -- name -> the value's JSON text, once read
local onCupid = false

local hasUtf8, utf8 = pcall(require, "utf8")
local QUOTED = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }

local function encodeString(s)
  if hasUtf8 and not utf8.len(s) then error("text has to be UTF-8 (use love.data.encode for bytes)", 0) end
  return '"' .. s:gsub('[%c"\\]', function(c) return QUOTED[c] or ("\\u%04x"):format(c:byte()) end) .. '"'
end

local function encode(v, depth)
  local t = type(v)
  if t == "boolean" then return tostring(v) end
  if t == "string" then return encodeString(v) end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then error("numbers can't be nan or infinite", 0) end
    if v == math.floor(v) and math.abs(v) < 2 ^ 53 then return ("%.0f"):format(v) end
    local short = ("%.14g"):format(v)
    return tonumber(short) == v and short or ("%.17g"):format(v)
  end
  if t ~= "table" then error("it can't save a " .. t, 0) end
  if depth >= 16 then error("tables can be at most 16 deep (or a table has itself inside)", 0) end
  local count, textKeys, last = 0, {}, 0
  for k in pairs(v) do
    count = count + 1
    if type(k) == "string" then
      textKeys[#textKeys + 1] = k
    elseif type(k) == "number" and k >= 1 and k == math.floor(k) then
      last = math.max(last, k)
    else
      error("table keys have to be text, or 1, 2, 3... for a list", 0)
    end
  end
  local parts = {}
  if #textKeys == 0 then
    if last ~= count then error("a list can't have gaps (a nil in the middle)", 0) end
    for i = 1, count do parts[i] = encode(v[i], depth + 1) end
    return "[" .. table.concat(parts, ",") .. "]"
  end
  if #textKeys < count then error("a table can't be a list and have text keys too", 0) end
  table.sort(textKeys)
  for i, k in ipairs(textKeys) do parts[i] = encodeString(k) .. ":" .. encode(v[k], depth + 1) end
  return "{" .. table.concat(parts, ",") .. "}"
end

-- All the saves as the file holds them, names in order.
local function saveText(list)
  local names, parts = {}, {}
  for name in pairs(list) do names[#names + 1] = name end
  table.sort(names)
  for i, name in ipairs(names) do parts[i] = '"' .. name .. '":' .. list[name] end
  return "{" .. table.concat(parts, ",") .. "}"
end

local function validName(name)
  return type(name) == "string" and #name <= 32 and name:match("^[%w_%-]+$") ~= nil
end

local function readSaves()
  if saves then return end
  saves = {}
  local text
  local f = io and io.open(SAVE_FILE, "rb") -- only there in Cupid's player
  if f then
    onCupid = true
    text = f:read("*a")
    f:close()
  elseif love.filesystem.getInfo(DESKTOP_FILE) then
    text = love.filesystem.read(DESKTOP_FILE)
  end
  if not text or text == "" then return end
  local data = #text <= cupid.SAVE_LIMIT and json.decode(text)
  if type(data) ~= "table" then
    print("cupid: the saved data couldn't be read, so the game starts without it.")
    return
  end
  for name, value in pairs(data) do
    local ok, encoded = pcall(encode, value, 0)
    if validName(name) and ok then saves[name] = encoded end
  end
end

local function writeSaves(text)
  if onCupid then
    local f = assert(io.open(SAVE_FILE, "wb"))
    f:write(text)
    f:close()
  else
    assert(love.filesystem.write(DESKTOP_FILE, text))
  end
end

function cupid.save(name, value)
  if not validName(name) then
    error("cupid.save: the name has to be 1 to 32 letters, digits, - and _ (got " .. tostring(name) .. ")", 2)
  end
  readSaves()
  local encoded
  if value ~= nil then
    local ok, result = pcall(encode, value, 0)
    if not ok then error("cupid.save: " .. result .. " (saving " .. name .. ")", 2) end
    encoded = result
  end
  if saves[name] == encoded then return end
  local list = {}
  for k, v in pairs(saves) do list[k] = v end
  list[name] = encoded
  local text = saveText(list)
  if #text > cupid.SAVE_LIMIT then
    error(("cupid.save: saving %s would make the saves %d bytes, and a game gets %d."):format(name, #text, cupid.SAVE_LIMIT), 2)
  end
  saves = list
  writeSaves(text)
end

function cupid.load(name, default)
  if not validName(name) then
    error("cupid.load: the name has to be 1 to 32 letters, digits, - and _ (got " .. tostring(name) .. ")", 2)
  end
  readSaves()
  local value = saves[name] and json.decode(saves[name])
  if value == nil then return default end
  return value
end

function cupid.saveSize()
  readSaves()
  return #saveText(saves)
end

-------------------------------------------------------------------------------
-- Sprites. The sprite editor keeps an animation's frame count and speed in
-- the PNG ({"frames": 4, "fps": 8} in a "cupid" text chunk). The frames sit
-- side by side in one image.

local sprites = {} -- path -> sprite, or false when the image couldn't load

local function readSpriteMeta(path)
  local data = love.filesystem.read(path)
  if not data or data:sub(2, 4) ~= "PNG" then return 1, 8 end
  local pos = 9
  while pos + 8 <= #data do
    local a, b, c, d = data:byte(pos, pos + 3)
    local len = ((a * 256 + b) * 256 + c) * 256 + d
    local kind = data:sub(pos + 4, pos + 7)
    if kind == "tEXt" then
      local key, text = data:sub(pos + 8, pos + 7 + len):match("^([^%z]*)%z(.*)$")
      if key == "cupid" then
        local meta = json.decode(text)
        if type(meta) == "table" then
          return math.max(1, math.floor(tonumber(meta.frames) or 1)), tonumber(meta.fps) or 8
        end
      end
    elseif kind == "IEND" then
      break
    end
    pos = pos + 12 + len
  end
  return 1, 8
end

-- Loads an image once: {image, quads, frames, fps, width, height}, where
-- width and height are the size of one frame. nil if it can't be loaded.
function cupid.sprite(path)
  local s = sprites[path]
  if s ~= nil then return s or nil end
  local ok, image = pcall(love.graphics.newImage, path)
  if not ok then
    print(("cupid: couldn't load the image %s."):format(tostring(path)))
    sprites[path] = false
    return nil
  end
  image:setFilter("nearest", "nearest")
  local frames, fps = readSpriteMeta(path)
  local w, h = image:getDimensions()
  if w % frames ~= 0 then frames = 1 end
  s = { image = image, frames = frames, fps = fps, width = w / frames, height = h, quads = {} }
  for i = 0, frames - 1 do
    s.quads[i + 1] = love.graphics.newQuad(i * s.width, 0, s.width, h, w, h)
  end
  sprites[path] = s
  return s
end

-------------------------------------------------------------------------------
-- Collision. Boxes are tables with x and y (the top left corner) and w and h
-- (or width and height), like { x = 10, y = 20, w = 16, h = 16 }.

-- Do two rectangles overlap? x and y are the top left corners.
function cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)
  return ax < bx + bw and bx < ax + aw and ay < by + bh and by < ay + ah
end

-- Do two circles overlap? x and y are the middles, r the radiuses.
function cupid.circlesOverlap(ax, ay, ar, bx, by, br)
  local dx, dy, r = bx - ax, by - ay, ar + br
  return dx * dx + dy * dy < r * r
end

local function size(box)
  return box.w or box.width or 0, box.h or box.height or 0
end

-- Do two boxes overlap?
function cupid.overlaps(a, b)
  if not a or not b or a == b then return false end
  local aw, ah = size(a)
  local bw, bh = size(b)
  return cupid.rectsOverlap(a.x, a.y, aw, ah, b.x, b.y, bw, bh)
end

-- Is the point x, y in the box (the mouse on a button, say)?
function cupid.pointInside(box, px, py)
  local w, h = size(box)
  return px >= box.x and px < box.x + w and py >= box.y and py < box.y + h
end

-- Moves a box by dx, dy, and stops it at the solid boxes in `solids` (a
-- list), sliding along them instead of going through: walking into a wall
-- stops you, and walking into it at an angle slides you along it.
--   local hit = cupid.move(player, vx * dt, vy * dt, walls)
-- It changes box.x and box.y, and returns what it bumped into:
--   hit.left, hit.right, hit.up, hit.down   true if a solid stopped the box
--                                           on that side (hit.down: it's
--                                           standing on something)
--   hit.solids                              the solids that it touched
-- It moves across, then up and down, in steps no bigger than half the
-- smallest box, so that a fast box can't skip through a thin wall. A solid
-- that the box already overlaps doesn't stop it, so it can walk out.
function cupid.move(box, dx, dy, solids)
  local w, h = size(box)
  local hit = { left = false, right = false, up = false, down = false, solids = {} }
  local touched = {}
  solids = solids or {}
  local stepMax = math.min(w, h)
  for _, s in ipairs(solids) do
    if s ~= box then
      local sw, sh = size(s)
      stepMax = math.min(stepMax, sw, sh)
    end
  end
  stepMax = math.max(stepMax / 2, 0.5)
  local steps = math.max(1, math.ceil(math.max(math.abs(dx), math.abs(dy)) / stepMax))

  local function overlapping(s)
    local sw, sh = size(s)
    return cupid.rectsOverlap(box.x, box.y, w, h, s.x, s.y, sw, sh)
  end

  -- Moves along one axis, then backs out of any solid that it moved into.
  local function slide(axis, amount)
    if amount == 0 then return end
    local inside = {}
    for _, s in ipairs(solids) do
      if s ~= box and overlapping(s) then inside[s] = true end
    end
    box[axis] = box[axis] + amount
    for _, s in ipairs(solids) do
      if s ~= box and not inside[s] and overlapping(s) then
        local sw, sh = size(s)
        if axis == "x" then
          if amount > 0 then box.x, hit.right = s.x - w, true else box.x, hit.left = s.x + sw, true end
        else
          if amount > 0 then box.y, hit.down = s.y - h, true else box.y, hit.up = s.y + sh, true end
        end
        if not touched[s] then
          touched[s] = true
          hit.solids[#hit.solids + 1] = s
        end
      end
    end
  end

  for _ = 1, steps do
    slide("x", dx / steps)
    slide("y", dy / steps)
  end
  return hit
end

-------------------------------------------------------------------------------
-- Tweens and timers. They run in cupid.update.

local timers = {}

local Handle = {}
Handle.__index = Handle
function Handle:cancel() self.dead = true end

local function addTimer(t)
  t.time = 0
  timers[#timers + 1] = setmetatable(t, Handle)
  return t
end

-- Stops a tween or timer. The same as handle:cancel().
function cupid.cancel(handle)
  if handle then handle.dead = true end
end

-- Easing functions: they take a time from 0 to 1 and return how far along
-- the tween is. Use their names in cupid.tween.
local ease = {}
cupid.ease = ease
function ease.linear(t) return t end
function ease.inQuad(t) return t * t end
function ease.outQuad(t) return t * (2 - t) end
function ease.inOutQuad(t) if t < 0.5 then return 2 * t * t end return -1 + (4 - 2 * t) * t end
function ease.inCubic(t) return t * t * t end
function ease.outCubic(t) local u = t - 1 return u * u * u + 1 end
function ease.inOutCubic(t) if t < 0.5 then return 4 * t * t * t end local u = 2 * t - 2 return u * u * u / 2 + 1 end
function ease.inSine(t) return 1 - math.cos(t * math.pi / 2) end
function ease.outSine(t) return math.sin(t * math.pi / 2) end
function ease.inOutSine(t) return (1 - math.cos(math.pi * t)) / 2 end
function ease.inBack(t) return t * t * (2.70158 * t - 1.70158) end
function ease.outBack(t) local u = t - 1 return u * u * (2.70158 * u + 1.70158) + 1 end
function ease.outElastic(t)
  if t == 0 or t == 1 then return t end
  return 2 ^ (-10 * t) * math.sin((t * 10 - 0.75) * 2 * math.pi / 3) + 1
end
function ease.outBounce(t)
  if t < 1 / 2.75 then return 7.5625 * t * t end
  if t < 2 / 2.75 then t = t - 1.5 / 2.75 return 7.5625 * t * t + 0.75 end
  if t < 2.5 / 2.75 then t = t - 2.25 / 2.75 return 7.5625 * t * t + 0.9375 end
  t = t - 2.625 / 2.75
  return 7.5625 * t * t + 0.984375
end

-- Changes the numbers in a table smoothly over some seconds.
--   cupid.tween(player, 0.5, { x = 300, alpha = 0 }, "outQuad", function() print("done") end)
-- easing is optional ("linear" if you leave it out). Returns a handle with
-- handle:cancel(). A new tween on the same number replaces the old one.
function cupid.tween(target, seconds, goal, easing, onDone)
  local fn = easing
  if type(easing) ~= "function" then fn = ease[easing or "linear"] end
  if not fn then error(("cupid.tween: there's no easing called %q. Try \"outQuad\" or \"inOutSine\"."):format(tostring(easing)), 2) end
  local from = {}
  for key, to in pairs(goal) do
    if type(target[key]) ~= "number" or type(to) ~= "number" then
      error(("cupid.tween: %s must be a number on both tables, so that it can change smoothly."):format(tostring(key)), 2)
    end
    from[key] = target[key]
    for _, t in ipairs(timers) do
      if t.target == target and t.from and not t.dead then t.from[key] = nil end
    end
  end
  return addTimer({ target = target, from = from, goal = goal, duration = math.max(0, seconds), ease = fn, onDone = onDone })
end

-- Calls fn once, after some seconds.
function cupid.after(seconds, fn)
  return addTimer({ delay = seconds, fn = fn })
end

-- Calls fn again and again, every some seconds. It stops when fn returns
-- false, after count times (if you give a count), or with handle:cancel().
function cupid.every(seconds, fn, count)
  return addTimer({ delay = seconds, fn = fn, every = true, count = count })
end

local function updateTimers(dt)
  for i = 1, #timers do
    local t = timers[i]
    if not t.dead then
      t.time = t.time + dt
      if t.goal then
        local p = t.duration > 0 and math.min(1, t.time / t.duration) or 1
        local k = t.ease(p)
        for key, from in pairs(t.from) do
          t.target[key] = from + (t.goal[key] - from) * k
        end
        if p >= 1 then
          t.dead = true
          if t.onDone then t.onDone(t.target) end
        end
      elseif t.time >= t.delay then
        if t.every then
          t.time = t.time - t.delay
          if t.count then t.count = t.count - 1 end
          local result = t.fn()
          if result == false or t.count == 0 then t.dead = true end
        else
          t.dead = true
          t.fn()
        end
      end
    end
  end
  local keep = {}
  for _, t in ipairs(timers) do
    if not t.dead then keep[#keep + 1] = t end
  end
  timers = keep
end

-------------------------------------------------------------------------------
-- Input: named actions, each bound to keys, mouse buttons and gamepad
-- buttons. "space", "left" and "a" are keys (LÖVE's key names), "mouse:1"
-- is the left mouse button, and "pad:a" is the A button on a gamepad.

local input = { actions = {} }
cupid.input = input

local PAD_BUTTONS = {
  a = true, b = true, x = true, y = true, back = true, guide = true, start = true,
  leftstick = true, rightstick = true, leftshoulder = true, rightshoulder = true,
  dpup = true, dpdown = true, dpleft = true, dpright = true,
}

-- LÖVE's key names. Any single character ("a", "1", "/") is a key too.
-- LÖVE reads any other text as its first letter ("spacebar" would be "s"),
-- so cupid.input.bind checks names against this list.
local KEY_NAMES = {}
for name in ([[
  return escape backspace tab space capslock printscreen scrolllock pause insert home pageup delete end
  pagedown right left down up numlock kp/ kp* kp- kp+ kpenter kp0 kp1 kp2 kp3 kp4 kp5 kp6 kp7 kp8 kp9
  kp. kp, kp= application power execute help menu select stop again undo cut copy paste find mute
  volumeup volumedown alterase sysreq cancel clear prior return2 separator out oper clearagain
  thousandsseparator decimalseparator currencyunit currencysubunit lctrl lshift lalt lgui rctrl rshift
  ralt rgui mode audionext audioprev audiostop audioplay audiomute mediaselect appsearch apphome
  appback appforward appstop apprefresh appbookmarks eject sleep
]]):gmatch("%S+") do KEY_NAMES[name] = true end
for i = 1, 24 do KEY_NAMES["f" .. i] = true end

local function isKeyName(b)
  return KEY_NAMES[b] or b:match("^[%z\1-\127\194-\244][\128-\191]*$") ~= nil
end

local state = {} -- action -> { down, pressed, released }
local hits = {}  -- the keys and buttons pressed since the last frame

local function isDown(b)
  local kind, rest = b:match("^(%a+):(.+)$")
  if kind == "pad" then
    if not love.joystick then return false end
    for _, j in ipairs(love.joystick.getJoysticks()) do
      if j:isGamepad() and j:isGamepadDown(rest) then return true end
    end
    return false
  elseif kind == "mouse" then
    return love.mouse ~= nil and love.mouse.isDown(tonumber(rest) or 1)
  end
  return love.keyboard ~= nil and love.keyboard.isDown(b)
end

-- Gives an action its keys and buttons (it replaces the ones it had).
--   cupid.input.bind("shoot", { "z", "mouse:1", "pad:x" })
function input.bind(name, keys)
  if type(keys) == "string" then keys = { keys } end
  for _, b in ipairs(keys) do
    local kind, rest = b:match("^(%a+):(.+)$")
    local ok = true
    if kind == "pad" then ok = PAD_BUTTONS[rest]
    elseif kind == "mouse" then ok = tonumber(rest) ~= nil
    else ok = isKeyName(b) end
    if not ok then
      error(("cupid.input.bind: LÖVE doesn't know %q. Use key names like \"space\", \"left\" or \"a\", \"mouse:1\", or \"pad:a\"."):format(b), 2)
    end
  end
  input.actions[name] = keys
  state[name] = state[name] or { down = false, pressed = false, released = false }
end

-- These work as soon as the game starts.
input.bind("left", { "left", "a", "pad:dpleft" })
input.bind("right", { "right", "d", "pad:dpright" })
input.bind("up", { "up", "w", "pad:dpup" })
input.bind("down", { "down", "s", "pad:dpdown" })
input.bind("jump", { "space", "pad:a" })

local function stateOf(name)
  local s = state[name]
  if not s then
    error(("cupid.input: there's no action called %q. Add it with cupid.input.bind(%q, { \"space\" })."):format(tostring(name), tostring(name)), 3)
  end
  return s
end

-- Is the action held down right now?
function input.down(name) return stateOf(name).down end
-- Did the action start in this frame?
function input.pressed(name) return stateOf(name).pressed end
-- Did the action stop in this frame?
function input.released(name) return stateOf(name).released end

-- -1, 0 or 1: for example cupid.input.axis("left", "right") for walking.
function input.axis(negative, positive)
  return (stateOf(positive).down and 1 or 0) - (stateOf(negative).down and 1 or 0)
end

-- Runs once per frame, in cupid.update.
function input.update()
  for name, keys in pairs(input.actions) do
    local s = state[name]
    local was, down, hit = s.down, false, false
    for _, b in ipairs(keys) do
      if isDown(b) then down = true end
      if hits[b] then hit = true end
    end
    s.down = down
    -- A tap that starts and ends between two frames still counts.
    s.pressed = not was and (down or hit)
    s.released = (was and not down) or (not was and hit and not down)
  end
  hits = {}
end

-------------------------------------------------------------------------------
-- Each frame

-- Call this in love.update(dt). It reads the input and runs the tweens and
-- timers.
function cupid.update(dt)
  input.update()
  updateTimers(dt)
end

-------------------------------------------------------------------------------
-- Presses: cupid remembers the keys, mouse buttons and gamepad buttons
-- pressed since the last frame, so that a quick tap still counts in
-- cupid.input.pressed.

local events = {}

function events.keypressed(key)
  hits[key] = true
end

function events.mousepressed(x, y, button)
  hits["mouse:" .. tostring(button)] = true
end

function events.gamepadpressed(joystick, button)
  hits["pad:" .. tostring(button)] = true
end

-- If your game handles events itself (with its own love.run), call these:
-- cupid.keypressed(key), cupid.mousepressed(x, y, button) and
-- cupid.gamepadpressed(joystick, button).
for name, fn in pairs(events) do cupid[name] = fn end

-- LÖVE sends each event through love.handlers. cupid adds itself there
-- once, before your love.keypressed (and the others) run.
if love.handlers and not love._cupidEvents then
  love._cupidEvents = true
  for name, fn in pairs(events) do
    local old = rawget(love.handlers, name)
    if old then
      love.handlers[name] = function(...)
        fn(...)
        return old(...)
      end
    end
  end
end

return cupid
