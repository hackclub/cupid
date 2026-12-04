-- Pinned shop items come first; the rest go by price.
ALTER TABLE shop_items ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT false;

-- "Connect GitHub" (src/githubrepos.js): the GitHub account and its OAuth
-- token (public_repo scope), sealed like the Hackatime token.
ALTER TABLE users ADD COLUMN github_id TEXT;
ALTER TABLE users ADD COLUMN github_login TEXT;
ALTER TABLE users ADD COLUMN github_token TEXT;
ALTER TABLE users ADD COLUMN github_connected_at BIGINT;
CREATE UNIQUE INDEX users_github_id ON users (github_id) WHERE github_id IS NOT NULL;

-- Each game's repository on its owner's GitHub account, made by the site,
-- and the last version of the game pushed to it. A game whose version is
-- newer than github_pushed_version waits for the worker (github_next_at).
ALTER TABLE games ADD COLUMN github_repo_id TEXT;
ALTER TABLE games ADD COLUMN github_repo TEXT;
ALTER TABLE games ADD COLUMN github_pushed_version INTEGER;
ALTER TABLE games ADD COLUMN github_error TEXT;
ALTER TABLE games ADD COLUMN github_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN github_next_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN github_locked_until BIGINT NOT NULL DEFAULT 0;
