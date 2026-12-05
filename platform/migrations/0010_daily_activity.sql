-- Daily coding time per signed-in user (UTC day, gap-capped ms as in
-- src/heartbeats.js). Kept past the 7-day heartbeat purge so /admin can
-- report DAU (users logging at least 10 minutes in a day).
CREATE TABLE daily_activity (
  day TEXT NOT NULL,
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ms BIGINT NOT NULL DEFAULT 0,
  last_at BIGINT NOT NULL,
  PRIMARY KEY (day, user_id)
);
CREATE INDEX daily_activity_day ON daily_activity (day, ms);

-- Backfill from any heartbeats already stored.
WITH ordered AS (
  SELECT
    user_id,
    to_char(to_timestamp(at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
    at,
    LAG(at) OVER (
      PARTITION BY user_id, to_char(to_timestamp(at / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')
      ORDER BY at
    ) AS prev_at
  FROM heartbeats
  WHERE user_id IS NOT NULL AND flag IS NULL AND NOT refused
)
INSERT INTO daily_activity (day, user_id, ms, last_at)
SELECT
  day,
  user_id,
  COALESCE(SUM(CASE WHEN prev_at IS NOT NULL THEN LEAST(120000, GREATEST(0, at - prev_at)) ELSE 0 END), 0)::bigint,
  MAX(at)
FROM ordered
GROUP BY day, user_id
ON CONFLICT (day, user_id) DO NOTHING;
