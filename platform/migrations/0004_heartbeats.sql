-- Coding time, kept by the site before it goes to Hackatime (src/heartbeats.js).

-- One heartbeat from the editor, stamped with the site's clock. It belongs to
-- an account, or to a guest (the SHA-256 of a token the editor keeps) until
-- the guest signs in.
CREATE TABLE heartbeats (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT REFERENCES users (id) ON DELETE CASCADE,
  guest_id TEXT,
  at BIGINT NOT NULL,                    -- the site's time, ms
  project TEXT NOT NULL,                 -- the project name Hackatime gets
  entity TEXT NOT NULL,                  -- the file
  category TEXT NOT NULL CHECK (category IN ('coding', 'designing')),
  language TEXT,
  is_write BOOLEAN NOT NULL DEFAULT FALSE,
  lineno INTEGER,
  cursorpos INTEGER,
  lines INTEGER,
  flag TEXT,                             -- why it's never sent ('burst'), or NULL
  sending_until BIGINT,                  -- a sender has it in a batch until then
  sent_at BIGINT,                        -- Hackatime took it
  refused BOOLEAN NOT NULL DEFAULT FALSE, -- Hackatime refused it: never sent again
  CHECK ((user_id IS NULL) <> (guest_id IS NULL))
);
CREATE INDEX heartbeats_user ON heartbeats (user_id, at) WHERE user_id IS NOT NULL;
CREATE INDEX heartbeats_guest ON heartbeats (guest_id, at) WHERE guest_id IS NOT NULL;
CREATE INDEX heartbeats_waiting ON heartbeats (user_id, at, id)
  WHERE user_id IS NOT NULL AND sent_at IS NULL AND flag IS NULL AND NOT refused;
CREATE INDEX heartbeats_at ON heartbeats (at);

-- Sending to Hackatime, per account: when to try again after a failure, and
-- why sending stopped (Hackatime refused the key) until Hackatime is
-- connected again.
ALTER TABLE users
  ADD COLUMN hackatime_send_after BIGINT,
  ADD COLUMN hackatime_send_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN hackatime_send_stopped TEXT;
