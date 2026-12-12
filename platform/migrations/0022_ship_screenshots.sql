-- Each ship has its own screenshot of the running game (src/ships.js): it
-- goes to the YSWS database as the project's screenshot, so the game's cover
-- can be any picture again. A ship now owns two files (its .love and its
-- screenshot), one of each kind. screenshot_ext is null for ships from
-- before, which send the game's cover instead.
ALTER TABLE ships ADD COLUMN screenshot_ext TEXT;

ALTER TABLE files DROP CONSTRAINT files_kind_check;
ALTER TABLE files ADD CONSTRAINT files_kind_check
  CHECK (kind IN ('source', 'thumbnail', 'ship', 'shipshot', 'devlog', 'shop', 'avatar'));
ALTER TABLE files DROP CONSTRAINT files_owner_check;
ALTER TABLE files ADD CONSTRAINT files_owner_check CHECK (CASE kind
  WHEN 'source' THEN game_id IS NOT NULL
  WHEN 'thumbnail' THEN game_id IS NOT NULL
  WHEN 'ship' THEN ship_id IS NOT NULL
  WHEN 'shipshot' THEN ship_id IS NOT NULL
  WHEN 'devlog' THEN devlog_id IS NOT NULL
  WHEN 'avatar' THEN user_id IS NOT NULL
  ELSE shop_item_id IS NOT NULL END);
DROP INDEX files_ship;
CREATE UNIQUE INDEX files_ship ON files (ship_id, kind) WHERE ship_id IS NOT NULL;
