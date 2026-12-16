-- One atomic D1 migration from the four-column flights table in schema v1.
-- The old CHECK (started = 1 OR active_ms IS NOT NULL) prevents progress-first
-- delivery. Replace the child table only, retaining the key, FK and all rows.
-- visits is never dropped or updated. Leave foreign key enforcement enabled.
CREATE TABLE flights_v2 (
  visit        TEXT NOT NULL REFERENCES visits(visit) ON DELETE CASCADE,
  flight       INTEGER NOT NULL CHECK (flight BETWEEN 1 AND 100000),
  started      INTEGER NOT NULL CHECK (started IN (0, 1)),
  active_ms    INTEGER CHECK (active_ms BETWEEN 0 AND 604800000),
  mode         TEXT CHECK (mode IN ('normal', 'hard', 'insane')),
  observed_ms  INTEGER NOT NULL DEFAULT 0 CHECK (observed_ms BETWEEN 0 AND 604800000),
  completed_at INTEGER CHECK (completed_at IS NULL OR (completed_at >= 0 AND active_ms IS NOT NULL)),
  started_at   INTEGER CHECK (started_at IS NULL OR (started_at >= 0 AND started = 1)),
  PRIMARY KEY (visit, flight),
  CHECK (mode IS NOT NULL OR started = 1 OR active_ms IS NOT NULL),
  CHECK (mode IS NULL OR active_ms IS NULL OR observed_ms = active_ms)
) WITHOUT ROWID;

-- Deliberately require the exact four source columns in their original order.
-- Extra columns (including a repeated migration) fail before the original
-- table is dropped. Do not guess at historical modes or receipt times.
INSERT INTO flights_v2 (visit, flight, started, active_ms, observed_ms)
SELECT old.*, coalesce(old.active_ms, 0) FROM flights AS old;

DROP TABLE flights;
ALTER TABLE flights_v2 RENAME TO flights;
CREATE INDEX flights_recent ON flights (completed_at DESC, visit, flight);
