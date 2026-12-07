-- Ships held for the admins, as Terra holds them (src/ships.js): the
-- duplicate check (src/duplicates.js) holds a ship whose Code URL is
-- already in the unified YSWS database or Cupid's Airtable, and a reviewer
-- can send a ship to the admins or report it as possible fraud. Reviewers
-- don't see a held ship until an admin sends it back, with a note for them.
ALTER TABLE ships ADD COLUMN hold TEXT CHECK (hold IN ('duplicate', 'fraud', 'admin'));
ALTER TABLE ships ADD COLUMN hold_note TEXT;
ALTER TABLE ships ADD COLUMN hold_by TEXT;
ALTER TABLE ships ADD COLUMN hold_at BIGINT;
ALTER TABLE ships ADD COLUMN release_note TEXT;
ALTER TABLE ships ADD COLUMN release_by TEXT;
ALTER TABLE ships ADD COLUMN released_at BIGINT;
-- The last duplicate check: 'ok', 'match', 'error' or 'off', with what it found.
ALTER TABLE ships ADD COLUMN dup_status TEXT;
ALTER TABLE ships ADD COLUMN dup_matches TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ships ADD COLUMN dup_errors TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ships ADD COLUMN dup_checked_at BIGINT;
-- The matches an admin let through ("source:record id"), and why. The
-- reason goes to Airtable's "Optional - Override Duplicate Justification".
ALTER TABLE ships ADD COLUMN dup_cleared TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ships ADD COLUMN dup_justification TEXT;
