-- Cupid's YSWS site: accounts, games, devlogs, ships and reviews, hearts,
-- the shop, the YSWS database sync, moderation and limits.
-- src/db.js applies the files in this folder in order, once each, each in a
-- transaction.

-- Accounts. Everyone signs in with Hack Club (src/hackclub.js). Kept from
-- Hack Club: the identity id, the Slack id, the verification status and
-- YSWS eligibility, and the OAuth tokens encrypted (src/seal.js). Names,
-- emails, birthdays and addresses are fetched when needed, never kept here.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused: rate limits, plays and reports refer to it
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  hackclub_id TEXT NOT NULL UNIQUE,      -- "ident!…" from Hack Club Auth
  slack_id TEXT,
  verification_status TEXT,              -- needs_submission | pending | verified | ineligible
  ysws_eligible INTEGER,                 -- 1 | 0 | NULL (unknown)
  hackclub_token TEXT,                   -- sealed {access, refresh, expiresAt}
  hackclub_checked_at INTEGER,
  role TEXT NOT NULL DEFAULT 'user',     -- 'user' | 'reviewer' | 'admin'
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'banned'
  ban_reason TEXT,
  -- Hackatime (src/hackatime.js): the user id and the sealed access token.
  hackatime_id TEXT,
  hackatime_token TEXT,
  hackatime_connected_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX users_hackatime ON users (hackatime_id) WHERE hackatime_id IS NOT NULL;

-- A Hack Club sign-in waiting for its new account's username (30 minutes).
CREATE TABLE pending_signups (
  id_hash TEXT PRIMARY KEY,              -- SHA-256 of the id in the cupid_signup cookie
  hackclub_id TEXT NOT NULL,
  slack_id TEXT,
  verification_status TEXT,
  ysws_eligible INTEGER,
  token TEXT,                            -- sealed tokens, moved to the account
  expires_at INTEGER NOT NULL
);

-- Signed-in browsers (kind 'web', a cookie) and editors (kind 'editor', a
-- bearer token). Only the SHA-256 of a token is stored.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                   -- public id, for listing and revoking
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  origin TEXT,                           -- the editor's origin
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- One-time codes the sign-in popup hands to the editor, exchanged for an
-- editor token with the verifier whose SHA-256 is the challenge.
CREATE TABLE editor_codes (
  code_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- One row per published game; its files are in <DATA_DIR>/games/<id>/.
CREATE TABLE games (
  id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  engine_version TEXT NOT NULL DEFAULT '',
  remix_of TEXT,
  github_url TEXT,                       -- optional: the code's repository (the YSWS "Code URL")
  has_thumbnail INTEGER NOT NULL DEFAULT 0,
  game_size INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  plays INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'public', -- 'public' | 'hidden'
  hidden_by TEXT,                        -- 'reports' | 'admin' | 'ban'
  -- Hackatime: the projects whose time counts for this game (JSON list of
  -- names), and the tracked time, refreshed at most once an hour.
  hackatime_projects TEXT NOT NULL DEFAULT '[]',
  hackatime_seconds INTEGER,
  hackatime_breakdown TEXT,              -- JSON {project: seconds}
  hackatime_checked_at INTEGER,
  -- What approved ships have covered: the tracked total at the last
  -- approved ship (new hours count from there), and the approved total.
  shipped_seconds INTEGER NOT NULL DEFAULT 0,
  approved_seconds INTEGER NOT NULL DEFAULT 0,
  airtable_record_id TEXT,               -- its record in the YSWS table, once created
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX games_newest ON games (status, created_at DESC);
CREATE INDEX games_popular ON games (status, plays DESC);
CREATE INDEX games_remix_of ON games (remix_of);
CREATE INDEX games_owner ON games (owner_id, created_at DESC);

-- Devlogs: what changed, with an optional screenshot (<DATA_DIR>/devlogs/)
-- and the hours Hackatime had tracked for the game at that moment.
CREATE TABLE devlogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  image_ext TEXT,                        -- png | jpg | gif | webp, or NULL
  image_size INTEGER,
  game_version INTEGER NOT NULL,
  hackatime_seconds INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX devlogs_game ON devlogs (game_id, created_at DESC);
CREATE INDEX devlogs_newest ON devlogs (created_at DESC);

-- Ships: a version of a game sent for review. new_seconds is the time
-- tracked since the last approved ship. Its .love is kept in
-- <DATA_DIR>/games/<game>/ships/<id>.love.
CREATE TABLE ships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  game_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  tracked_seconds INTEGER NOT NULL,       -- Hackatime's total for the game when shipped
  new_seconds INTEGER NOT NULL,           -- of which new since the last approved ship
  breakdown TEXT NOT NULL DEFAULT '{}',   -- JSON {project: seconds}
  note TEXT NOT NULL DEFAULT '',          -- what's new, from the shipper
  survey TEXT NOT NULL DEFAULT '{}',      -- JSON {heard, doingWell, improve}: optional, for the YSWS table
  claimed_by INTEGER,
  claimed_until INTEGER,
  reviewer_id INTEGER,
  reviewer_name TEXT,
  reviewed_at INTEGER,
  approved_seconds INTEGER,
  justification TEXT,
  feedback TEXT,
  hearts INTEGER,
  bonus_hearts INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX ships_queue ON ships (status, created_at);
CREATE INDEX ships_game ON ships (game_id, created_at DESC);
CREATE INDEX ships_user ON ships (user_id, created_at DESC);
CREATE UNIQUE INDEX ships_one_pending ON ships (game_id) WHERE status = 'pending';

-- Hearts: every change is a row; the balance is the sum (src/ledger.js).
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,                  -- 'ship' | 'bonus' | 'order' | 'refund' | 'adjust'
  ref TEXT,                              -- 'ship:<id>' | 'order:<id>'
  note TEXT NOT NULL DEFAULT '',
  actor TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX ledger_user ON ledger (user_id, id);

-- The shop.
CREATE TABLE shop_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,                        -- an https link, or
  image_ext TEXT,                        -- an uploaded picture in <DATA_DIR>/shop/
  price INTEGER NOT NULL,
  stock INTEGER,                         -- NULL: unlimited
  max_per_user INTEGER,                  -- NULL: no limit
  regions TEXT NOT NULL DEFAULT '',      -- a note: where it ships
  color TEXT NOT NULL DEFAULT 'pink',    -- its card's color block
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Orders. The shipping address is fetched from Hack Club when ordering and
-- kept sealed on the order only, for whoever sends it.
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES shop_items (id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  price INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'fulfilled' | 'rejected'
  address TEXT,                           -- sealed
  admin_note TEXT NOT NULL DEFAULT '',    -- tracking number, or why it was rejected (shown to the person)
  handled_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX orders_user ON orders (user_id, created_at DESC);
CREATE INDEX orders_status ON orders (status, created_at);

-- Work for the YSWS database (src/airtable.js): one row per approved ship,
-- retried with backoff until Airtable takes it.
CREATE TABLE sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ship_id INTEGER NOT NULL REFERENCES ships (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting', -- 'waiting' | 'done' | 'failed'
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  last_error TEXT,
  record_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX sync_due ON sync_queue (status, next_at);

-- Reports. reporter is "u:<user id>" or "ip:<salted hash>". Open reports
-- from REPORT_THRESHOLD different reporters hide a game until a moderator
-- restores it, which resolves them.
CREATE TABLE reports (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  reporter TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX reports_open ON reports (game_id, resolved);

-- One play per viewer (account or IP hash) per game per day.
CREATE TABLE plays (
  game_id TEXT NOT NULL,
  viewer TEXT NOT NULL,
  day INTEGER NOT NULL,
  PRIMARY KEY (game_id, viewer, day)
);

-- Fixed-window rate limit counters.
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

-- What staff did.
CREATE TABLE admin_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);

-- Address bans: a moderator can stop a network from making accounts,
-- publishing and reporting (playing stays open). Only salted hashes.
CREATE TABLE address_bans (
  ip_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);

-- The addresses an account was used from lately (kept 30 days).
CREATE TABLE user_addresses (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (user_id, ip_hash)
);
