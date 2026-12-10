-- A ship an admin rejected for good: its game can't be shipped again. As in
-- Stardance's permanent rejection, only an admin makes it final; reviewers
-- send the ship to an admin instead. The status stays 'rejected' (the
-- maker sees the reason in feedback), so sending back and rejecting for
-- good differ only in this flag.
ALTER TABLE ships ADD COLUMN final BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX ships_final_game ON ships (game_id) WHERE final;
