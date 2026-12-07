-- The reviewer's justification notes, as Ari asks for them (src/ships.js):
-- internal, required on every decision, and 100 characters or more to
-- approve. They take the place of the optional "additional justification",
-- and keep what reviewers wrote there. The YSWS record still calls them the
-- additional justification (src/airtable.js).
ALTER TABLE ships RENAME COLUMN additional TO audit_note;
