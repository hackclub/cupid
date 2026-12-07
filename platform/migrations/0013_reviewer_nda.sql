-- When a reviewer's signed Hack Club NDA was confirmed (nda.hackclub.com),
-- so it's looked up once. Reviewing needs it (src/nda.js).
ALTER TABLE users ADD COLUMN nda_signed_at BIGINT;
