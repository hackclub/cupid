-- A game's cover can change without publishing (POST /api/games/<id>/thumbnail,
-- src/games.js): its URL then carries this instead of the game's version, so
-- caches fetch the new one. Publishing with a new cover clears it.
ALTER TABLE games ADD COLUMN thumbnail_v TEXT;
