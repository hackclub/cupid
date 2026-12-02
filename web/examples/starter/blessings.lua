-- blessings.lua: what you can choose after you clear a floor. Each blessing
-- has a name, a line that says what it does, can(player) (may it be offered
-- now?) and take(player). The ones that change a rule set player.perks[id],
-- and game.lua checks those.

local blessings = {}

local MAX_HEARTS, MAX_ARROWS = 6, 6

-- A blessing that you can only have once: it sets player.perks[id].
local function perk(id, name, text)
  return {
    id = id, name = name, text = text,
    can = function(p) return not p.perks[id] end,
    take = function(p) p.perks[id] = true end,
  }
end

blessings.LIST = {
  {
    id = "heart", name = "Big Heart", text = "One more heart, and heal one.",
    can = function(p) return p.maxhp < MAX_HEARTS end,
    take = function(p) p.maxhp = p.maxhp + 1; p.hp = math.min(p.maxhp, p.hp + 1) end,
  },
  {
    id = "mend", name = "Mend", text = "Heal all of your hearts.",
    can = function(p) return p.hp < p.maxhp end,
    take = function(p) p.hp = p.maxhp end,
  },
  {
    id = "quiver", name = "Big Quiver", text = "One more arrow.",
    can = function(p) return p.quiver < MAX_ARROWS end,
    take = function(p) p.quiver = p.quiver + 1; p.arrows = p.arrows + 1 end,
  },
  perk("pierce", "Piercing", "Arrows fly through monsters and hit every one in the line."),
  perk("strong", "Strong Bow", "Arrows do 2 damage."),
  perk("lunge", "Lunge", "Step toward a monster 2 tiles away to leap in and hit it."),
  perk("cleave", "Cleave", "When you hit a monster, you also hit the ones on either side of it."),
  perk("thorns", "Thorns", "A monster that hits you up close takes 1 damage."),
  perk("feast", "Feast", "Every 4th monster you defeat heals one heart."),
  perk("angel", "Second Chance", "The next hit that would end your run leaves you with one heart."),
}

-- Up to three different blessings that you can take now, in random order.
-- rand(n) gives a random whole number from 1 to n.
function blessings.offer(player, rand)
  local pool = {}
  for _, b in ipairs(blessings.LIST) do
    if b.can(player) then pool[#pool + 1] = b end
  end
  local picks = {}
  while #picks < 3 and #pool > 0 do
    picks[#picks + 1] = table.remove(pool, rand(#pool))
  end
  return picks
end

-- The names of the blessings that you have, for the side panel.
function blessings.owned(player)
  local names = {}
  for _, b in ipairs(blessings.LIST) do
    if player.perks[b.id] then names[#names + 1] = b.name end
  end
  return names
end

return blessings
