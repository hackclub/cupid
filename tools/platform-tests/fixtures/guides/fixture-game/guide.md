# Make a heart move

This guide is a test fixture for `tools/platform-tests/guides.mjs`. It has two steps, and each step's code is in `steps/`.

## Before you start

- Open the [editor](/editor/) in another tab.
- Make a new project with [[Ctrl]] + [[N]].
- If you get stuck, read [the LÖVE wiki](https://love2d.org/wiki/Main_Page)
  or ask in the Hack Club Slack.

> You don't need to install anything. Everything runs in your browser.

## Step 1: Draw a heart

Put the heart's position at the top of `main.lua`:

```lua
-- A heart in the middle of the window.
local x, y = 400, 300
```

Then draw it in **`love.draw`**:

```lua
function love.draw()
  love.graphics.setColor(1, 0.3, 0.5)
  love.graphics.circle("fill", x, y, 20)
end
```

Set the window's size in `conf.lua`:

```lua conf.lua
  t.window.width = 800
  t.window.height = 600
```

> **Try it:** Press [[F5]]. You should see a pink circle.

![A pink circle in the middle of a dark window](images/01.png)

### Why a circle?

> **Why?** A circle is the *easiest* shape to draw.
>
> You can make it look like a heart later.

::: checkpoint

## Step 2: Move it

Add a speed under the position:

```lua
local x, y = 400, 300
local speed = 200
```

Then move the heart in `love.update`:

```lua
function love.update(dt)
  if love.keyboard.isDown("left") then
    x = x - speed * dt
  end
```

> **If it doesn't work:** check that you wrote `love.update` with a dot, not a colon.

1. Press [[F5]].
2. Hold the left arrow.

::: checkpoint
::: checkpoint conf.lua

## What next

This code has a mistake on purpose, so it isn't checked:

```lua nocheck
x = x + *speed
```

```text
Error: main.lua:1: unexpected symbol near '*'
```

Go back to [step 1](#step-1-draw-a-heart), or read the [next guide](/guides/fixture-more).
