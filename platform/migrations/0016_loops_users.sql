-- Everyone who signs up gets a row in the Users table of Cupid's Airtable,
-- which Hack Club's email-tools copies to Loops (src/loops.js). As in
-- Stardance's user sync, a user waits while loops_due_at is set, the oldest
-- first; signing in, making a game and shipping set it again.
-- loops_locked_until is a worker's lease, so two pods never send the same
-- user at once. loops_record_id is their row, kept so a later change can
-- still reach it when Hack Club Auth can't be asked for their email.
ALTER TABLE users
  ADD COLUMN loops_due_at BIGINT,
  ADD COLUMN loops_locked_until BIGINT,
  ADD COLUMN loops_record_id TEXT,
  ADD COLUMN loops_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN loops_error TEXT;
-- Everyone who signed up before this goes too, the earliest first.
UPDATE users SET loops_due_at = created_at;
CREATE INDEX users_loops_due ON users (loops_due_at) WHERE loops_due_at IS NOT NULL;
