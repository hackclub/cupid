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
--   scenes      cupid.scene.go("level2") loads scenes/level2.scene, which
--               you make in the scene editor. Each object can have a script.
--   collision   cupid.overlaps(a, b), cupid.pointInside(obj, x, y),
--               cupid.rectsOverlap(...), cupid.circlesOverlap(...)
--   input       cupid.input.bind("jump", {"space", "pad:a"}), then
--               cupid.input.down / pressed / released("jump")
--   tweening    cupid.tween(obj, 0.5, {x = 300}, "outQuad"),
--               cupid.after(2, fn) and cupid.every(1, fn)
--   saving      cupid.save("best", 120), then cupid.load("best", 0) the
--               next time the game runs. A game gets 4 KB of saves.
--
-- Call cupid.update(dt) in love.update and cupid.draw() in love.draw.
-- cupid listens to key, mouse and gamepad events by itself, so you don't
-- have to pass them on.

local cupid = { version = "1.0" }

-------------------------------------------------------------------------------
-- JSON (scene files are JSON). cupid.json.decode(text) returns a value, or
-- nil and a message.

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
    print(("cupid: couldn't load the image %s, so a pink box shows where it goes."):format(tostring(path)))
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
-- Collision. Scene objects have their x and y in the middle of the sprite.

-- Do two rectangles overlap? x and y are the top left corners.
function cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)
  return ax < bx + bw and bx < ax + aw and ay < by + bh and by < ay + ah
end

-- Do two circles overlap? x and y are the middles, r the radiuses.
function cupid.circlesOverlap(ax, ay, ar, bx, by, br)
  local dx, dy, r = bx - ax, by - ay, ar + br
  return dx * dx + dy * dy < r * r
end

-- The box around an object on the screen: left, top, width, height. A
-- turned object gets a box that fits around all of it.
function cupid.bounds(o)
  local s = math.abs(o.scale or 1)
  local w, h = (o.width or 0) * s, (o.height or 0) * s
  local r = math.rad(o.rotation or 0)
  if r ~= 0 then
    local c, sn = math.abs(math.cos(r)), math.abs(math.sin(r))
    w, h = w * c + h * sn, w * sn + h * c
  end
  return o.x - w / 2, o.y - h / 2, w, h
end

-- Do two objects touch? It compares the boxes around their sprites.
function cupid.overlaps(a, b)
  if not a or not b or a == b or a.removed or b.removed then return false end
  local ax, ay, aw, ah = cupid.bounds(a)
  local bx, by, bw, bh = cupid.bounds(b)
  return cupid.rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh)
end

-- Is the point x, y on the object? This one follows the object's rotation.
function cupid.pointInside(o, px, py)
  local s = math.abs(o.scale or 1)
  local r = -math.rad(o.rotation or 0)
  local dx, dy = px - o.x, py - o.y
  local lx = dx * math.cos(r) - dy * math.sin(r)
  local ly = dx * math.sin(r) + dy * math.cos(r)
  return math.abs(lx) <= (o.width or 0) * s / 2 and math.abs(ly) <= (o.height or 0) * s / 2
end

-------------------------------------------------------------------------------
-- Tweens and timers.
--
-- A scene change stops the tweens and timers that the old scene's scripts
-- started. Removing an object stops the tweens on it and the "every"
-- timers that its script started.

local timers = {}
local owner = nil -- the object whose script runs right now

local Handle = {}
Handle.__index = Handle
function Handle:cancel() self.dead = true end

local function addTimer(t)
  t.time, t.owner = 0, owner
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
--   cupid.tween(self, 0.5, { x = 300, alpha = 0 }, "outQuad", function() print("done") end)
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

local function runAs(who, fn, ...)
  local before = owner
  owner = who
  fn(...)
  owner = before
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
          if t.onDone then runAs(t.owner, t.onDone, t.target) end
        end
      elseif t.time >= t.delay then
        if t.every then
          t.time = t.time - t.delay
          if t.count then t.count = t.count - 1 end
          local before = owner
          owner = t.owner
          local result = t.fn()
          owner = before
          if result == false or t.count == 0 then t.dead = true end
        else
          t.dead = true
          runAs(t.owner, t.fn)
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
-- Scenes. A scene is a .scene file that the scene editor makes. Each object
-- in it becomes a table with name, image, x, y, scale, rotation (degrees),
-- flipX, flipY, alpha, visible, animate, frame and fps.
--
-- An object's script is a Lua file that returns a table of functions. Each
-- one gets the object as self:
--   load(self)                       when the scene starts
--   update(self, dt)                 every frame
--   draw(self)                       every frame, after the sprite is drawn
--   keypressed(self, key)            keyreleased(self, key)
--   mousepressed(self, x, y, button) mousereleased(self, x, y, button)
--   clicked(self, x, y, button)      when you click on this object
--   gamepadpressed(self, joystick, button) and gamepadreleased(...)
-- Other functions in the script work as methods: self:jump().

local scene = { current = nil, path = nil, objects = {}, background = nil }
cupid.scene = scene

local busy = false   -- in update or draw: a scene change waits until the end
local pending = nil  -- the scene to change to at the end of the frame
local scripts = {}   -- path -> metatable, for the scene that is on now

-- Every object has these methods (a script can replace them).
local Object = {}
Object.__index = Object
function Object:overlaps(other) return cupid.overlaps(self, other) end
function Object:contains(x, y) return cupid.pointInside(self, x, y) end
function Object:bounds() return cupid.bounds(self) end
function Object:remove() scene.remove(self) end
-- The first object whose name starts with prefix that this one touches.
function Object:touching(prefix)
  for _, o in ipairs(scene.all(prefix)) do
    if o ~= self and cupid.overlaps(self, o) then return o end
  end
end

local function call(o, name, ...)
  local f = o[name]
  if type(f) ~= "function" then return end
  local before = owner
  owner = o
  local a, b = f(o, ...)
  owner = before
  return a, b
end

local function scriptMeta(path)
  if scripts[path] then return scripts[path] end
  local chunk, err = love.filesystem.load(path)
  if not chunk then error(err, 0) end
  local script = chunk()
  if type(script) ~= "table" then
    error(path .. " should end with a line like \"return player\", which gives back the table of the script's functions.", 0)
  end
  local meta = {
    __index = function(_, key)
      local v = script[key]
      if v == nil then v = Object[key] end
      return v
    end,
  }
  scripts[path] = meta
  return meta
end

local function parseColor(c)
  if type(c) == "table" then return c end
  local hex = type(c) == "string" and c:match("^#?(%x%x%x%x%x%x)$")
  if not hex then return nil end
  return { tonumber(hex:sub(1, 2), 16) / 255, tonumber(hex:sub(3, 4), 16) / 255, tonumber(hex:sub(5, 6), 16) / 255, 1 }
end

local function uniqueName(base)
  base = base or "object"
  if not scene.get(base) then return base end
  local stem = base:gsub("%d+$", "")
  if stem == "" then stem = base end
  local i = 2
  while scene.get(stem .. i) do i = i + 1 end
  return stem .. i
end

local function makeObject(def)
  local o = {}
  for k, v in pairs(def) do o[k] = v end
  o.removed = nil
  o.x, o.y = tonumber(o.x) or 0, tonumber(o.y) or 0
  o.scale = tonumber(o.scale) or 1
  o.rotation = tonumber(o.rotation) or 0
  o.flipX, o.flipY = o.flipX == true, o.flipY == true
  o.alpha = tonumber(o.alpha) or 1
  if o.visible == nil then o.visible = true end
  if o.animate == nil then o.animate = true end
  if o.script == "" then o.script = nil end
  local s = o.image and o.image ~= "" and cupid.sprite(o.image) or nil
  o.sprite = s
  o.width = tonumber(def.width) or (s and s.width) or 32
  o.height = tonumber(def.height) or (s and s.height) or 32
  o.frames = s and s.frames or 1
  o.fps = tonumber(def.fps) or (s and s.fps) or 8
  o.frame = tonumber(def.frame) or 1
  o.time = 0
  return setmetatable(o, o.script and scriptMeta(o.script) or Object)
end

local function findScene(name)
  name = tostring(name)
  for _, p in ipairs({ "scenes/" .. name .. ".scene", name .. ".scene", name }) do
    if love.filesystem.getInfo(p, "file") then return p end
  end
end

local function stopOwnedTimers(test)
  for _, t in ipairs(timers) do
    if test(t) then t.dead = true end
  end
end

local function enter(path)
  local text, err = love.filesystem.read(path)
  if not text then error(("couldn't read %s: %s"):format(path, tostring(err)), 0) end
  local data, jerr = json.decode(text)
  if type(data) ~= "table" then error(("%s isn't a scene file that cupid can read (%s)."):format(path, tostring(jerr)), 0) end
  -- The old scene ends: its objects go, and so do its scripts' timers.
  for _, o in ipairs(scene.objects) do o.removed = true end
  stopOwnedTimers(function(t) return t.owner ~= nil end)
  scripts = {}
  scene.path = path
  scene.current = path:match("([^/]+)%.scene$") or path
  scene.background = parseColor(data.background)
  scene.objects = {}
  for _, def in ipairs(data.objects or {}) do
    scene.objects[#scene.objects + 1] = makeObject(def)
  end
  local list = { unpack(scene.objects) }
  for _, o in ipairs(list) do
    if not o.removed then call(o, "load") end
  end
end

local function finish()
  if busy or not pending then return end
  local p = pending
  pending = nil
  enter(p)
end

-- Changes to another scene: cupid.scene.go("level2") loads
-- scenes/level2.scene. Called during update or draw, the change happens
-- at the end of the frame.
function scene.go(name)
  local path = findScene(name)
  if not path then
    error(("cupid.scene.go: there's no scene called %q. Scenes are files like scenes/%s.scene. Make one with + Scene."):format(tostring(name), tostring(name)), 2)
  end
  if busy then pending = path else enter(path) end
end

-- Starts the scene that is on now again from the beginning.
function scene.restart()
  if scene.path then scene.go(scene.path) end
end

-- The object with this name, or nil.
function scene.get(name)
  for _, o in ipairs(scene.objects) do
    if o.name == name and not o.removed then return o end
  end
end

-- A list of the objects whose names start with prefix ("heart" finds
-- heart, heart2 and heart3), or of every object if you leave it out.
function scene.all(prefix)
  local out = {}
  for _, o in ipairs(scene.objects) do
    if not o.removed and (prefix == nil or o.name:sub(1, #prefix) == prefix) then out[#out + 1] = o end
  end
  return out
end

-- Adds a new object, in front of the others, and runs its script's load.
--   cupid.scene.spawn({ name = "bullet", image = "sprites/bullet.png", x = 10, y = 20, script = "scripts/bullet.lua" })
-- You can also pass an object to copy it: cupid.scene.spawn(self).
function scene.spawn(def)
  local copy = {}
  for k, v in pairs(def) do copy[k] = v end
  copy.name = uniqueName(copy.name)
  copy.frame, copy.width, copy.height = nil, nil, nil
  local o = makeObject(copy)
  scene.objects[#scene.objects + 1] = o
  call(o, "load")
  return o
end

-- Takes an object out of the scene.
function scene.remove(o)
  if not o or o.removed then return end
  o.removed = true
  stopOwnedTimers(function(t) return t.target == o or (t.every and t.owner == o) end)
end

local function compact()
  local keep = {}
  for _, o in ipairs(scene.objects) do
    if not o.removed then keep[#keep + 1] = o end
  end
  scene.objects = keep
end

-- Draws one object's sprite (cupid.draw does this for each object).
function cupid.drawObject(o)
  local g = love.graphics
  local r, gr, b, a = g.getColor()
  g.setColor(1, 1, 1, o.alpha or 1)
  local sx = o.scale * (o.flipX and -1 or 1)
  local sy = o.scale * (o.flipY and -1 or 1)
  local s = o.sprite
  if s then
    local i = math.floor(o.frame or 1)
    if i < 1 or i > s.frames then i = (i - 1) % s.frames + 1 end
    g.draw(s.image, s.quads[i], o.x, o.y, math.rad(o.rotation), sx, sy, s.width / 2, s.height / 2)
  else
    -- No image: a pink box with a cross.
    g.push()
    g.translate(o.x, o.y)
    g.rotate(math.rad(o.rotation))
    g.scale(sx, sy)
    g.setColor(1, 0.24, 0.55, o.alpha or 1)
    local w, h = o.width / 2, o.height / 2
    g.rectangle("line", -w, -h, o.width, o.height)
    g.line(-w, -h, w, h)
    g.line(w, -h, -w, h)
    g.pop()
  end
  g.setColor(r, gr, b, a)
end

-------------------------------------------------------------------------------
-- Each frame

-- Call this in love.update(dt). It reads the input, runs the tweens and
-- timers, plays the animations and runs each object's update(self, dt).
function cupid.update(dt)
  busy = true
  input.update()
  updateTimers(dt)
  for _, o in ipairs({ unpack(scene.objects) }) do
    if not o.removed then
      if o.animate and o.frames > 1 then
        o.time = o.time + dt
        o.frame = math.floor(o.time * o.fps) % o.frames + 1
      end
      call(o, "update", dt)
    end
  end
  compact()
  busy = false
  finish()
end

-- Call this in love.draw(). It fills the screen with the scene's
-- background color, then draws the objects from back to front.
function cupid.draw()
  if scene.background then
    local c = scene.background
    love.graphics.clear(c[1], c[2], c[3], c[4] or 1)
  end
  busy = true
  for _, o in ipairs({ unpack(scene.objects) }) do
    if not o.removed then
      if o.visible then cupid.drawObject(o) end
      call(o, "draw")
    end
  end
  busy = false
  finish()
end

-------------------------------------------------------------------------------
-- Events: cupid passes keys, mouse buttons and gamepad buttons to the
-- objects' scripts, and remembers them for cupid.input.

local function dispatch(name, ...)
  busy = true
  for _, o in ipairs({ unpack(scene.objects) }) do
    if not o.removed then call(o, name, ...) end
  end
  busy = false
  finish()
end

local events = {}

function events.keypressed(key, scancode, isrepeat)
  hits[key] = true
  dispatch("keypressed", key, scancode, isrepeat)
end

function events.keyreleased(key, scancode)
  dispatch("keyreleased", key, scancode)
end

function events.mousepressed(x, y, button)
  hits["mouse:" .. tostring(button)] = true
  dispatch("mousepressed", x, y, button)
  -- The front object under the pointer that has a clicked function gets it.
  for i = #scene.objects, 1, -1 do
    local o = scene.objects[i]
    if not o.removed and o.visible and type(o.clicked) == "function" and cupid.pointInside(o, x, y) then
      busy = true
      call(o, "clicked", x, y, button)
      busy = false
      finish()
      break
    end
  end
end

function events.mousereleased(x, y, button)
  dispatch("mousereleased", x, y, button)
end

function events.gamepadpressed(joystick, button)
  hits["pad:" .. tostring(button)] = true
  dispatch("gamepadpressed", joystick, button)
end

function events.gamepadreleased(joystick, button)
  dispatch("gamepadreleased", joystick, button)
end

-- If your game handles events itself (with its own love.run), call these:
-- cupid.keypressed(key), cupid.mousepressed(x, y, button), and so on.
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
