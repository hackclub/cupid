-- A game is unlisted (playable by its link, but not in the gallery, on its
-- owner's profile or in the devlog feed) until it's shipped. The gallery
-- isn't open yet, so only games that were already shipped start listed.
ALTER TABLE games ADD COLUMN listed BOOLEAN NOT NULL DEFAULT false;
UPDATE games SET listed = true WHERE EXISTS (SELECT 1 FROM ships WHERE ships.game_id = games.id);
