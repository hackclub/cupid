-- Referral links: where people come from (src/referrals.js). As in
-- pyramid-scheme-v3 (signup_ref_source, ref_source_clicks): a link is the
-- site with ?ref=<code>, a visit is counted and the code kept in a cookie,
-- and an account made within 30 days keeps the code it came with.
--
-- Unlike there, admins make the links, so a made-up ?ref= counts nothing.
-- A visit is one per person (account, or hashed address) per link per day,
-- like plays.
CREATE TABLE referral_links (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  created_by TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE referral_visits (
  code TEXT NOT NULL REFERENCES referral_links (code),
  visitor TEXT NOT NULL,
  day TEXT NOT NULL,
  at BIGINT NOT NULL,
  PRIMARY KEY (code, visitor, day)
);
CREATE INDEX referral_visits_at ON referral_visits (at);

ALTER TABLE users ADD COLUMN signup_ref TEXT REFERENCES referral_links (code);
CREATE INDEX users_signup_ref ON users (signup_ref) WHERE signup_ref IS NOT NULL;

-- The links people already used, and when counting began: accounts from
-- before then have no link, and the analytics split them by an estimate.
INSERT INTO referral_links (code, label, created_at) VALUES
  ('ysws-announcements', '#ysws-announcements on Slack', (EXTRACT(EPOCH FROM now()) * 1000)::bigint),
  ('programs-page', 'The YSWS programs page', (EXTRACT(EPOCH FROM now()) * 1000)::bigint + 1);
INSERT INTO settings (name, value, updated_at)
  VALUES ('referrals_since', ((EXTRACT(EPOCH FROM now()) * 1000)::bigint)::text, (EXTRACT(EPOCH FROM now()) * 1000)::bigint)
  ON CONFLICT (name) DO NOTHING;
