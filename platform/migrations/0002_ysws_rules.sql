-- What Hack Club's YSWS rules need on top of the first schema: Hackatime's
-- trust level, the category split of each ship's hours and the caps on it,
-- the code repository of each ship, the reviewer's evidence for the YSWS
-- database, the shop's SKUs, and the NPS question.

-- Hackatime's trust level for the account, as Hackatime last said it
-- ('blue', 'green', 'yellow', 'red'), and when.
ALTER TABLE users ADD COLUMN hackatime_trust TEXT;
ALTER TABLE users ADD COLUMN hackatime_trust_at BIGINT;

-- The time tracked since the game's last approved ship (what the next ship
-- would have), cached like hackatime_seconds.
ALTER TABLE games ADD COLUMN hackatime_new_seconds BIGINT;

-- At ship time: where the hours were counted from (the last approved ship,
-- or HOURS_SINCE), the split by Hackatime category in all
-- ({coding, designing, ai}) and per project ({project: {…}}), the hours
-- after the caps (art at most 30%, AI coding at a third), each project's
-- dates ({project: {first, last}}), the Hackatime user id, and the code
-- repository with its number of commits (NULL when it couldn't be checked).
ALTER TABLE ships ADD COLUMN since_at BIGINT;
ALTER TABLE ships ADD COLUMN categories TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ships ADD COLUMN category_breakdown TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ships ADD COLUMN capped_seconds BIGINT;
ALTER TABLE ships ADD COLUMN ranges TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ships ADD COLUMN hackatime_user TEXT;
ALTER TABLE ships ADD COLUMN repo_url TEXT;
ALTER TABLE ships ADD COLUMN repo_commits INTEGER;
-- The answer to "How likely are you to recommend Cupid to a friend?" (0 to 10).
ALTER TABLE ships ADD COLUMN nps SMALLINT CHECK (nps BETWEEN 0 AND 10);
-- The reviewer's evidence for the YSWS database (never shown to the maker):
-- the specific technical features, and any other justification.
-- (justification already holds why the hours differ from the suggestion.)
ALTER TABLE ships ADD COLUMN features TEXT;
ALTER TABLE ships ADD COLUMN additional TEXT;
-- Why the ship left the queue without a review, for admins:
-- 'hackatime-banned' when Hackatime banned the account.
ALTER TABLE ships ADD COLUMN flag TEXT;
CREATE INDEX ships_flagged ON ships (flag) WHERE flag IS NOT NULL;
CREATE INDEX ships_approved_game ON ships (game_id, created_at DESC) WHERE status = 'approved';

-- The shop: a SKU for each item (for the warehouse), kept on the order too.
ALTER TABLE shop_items ADD COLUMN sku TEXT;
ALTER TABLE orders ADD COLUMN sku TEXT;
ALTER TABLE orders ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0);
