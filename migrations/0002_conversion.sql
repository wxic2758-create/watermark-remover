CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL,
  props TEXT NOT NULL, occurred_at TEXT NOT NULL, sid TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS event_limits (bucket TEXT PRIMARY KEY, expires INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS event_limits_expiry ON event_limits(expires);
-- Attribute only new events. Preserve unscoped historical records unchanged.
ALTER TABLE shipsite_events ADD COLUMN shipsite_project_id TEXT;
CREATE INDEX IF NOT EXISTS idx_conversion_project_time ON shipsite_events(shipsite_project_id,occurred_at);
