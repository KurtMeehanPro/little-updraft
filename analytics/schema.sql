-- Empty databases only. For v1 use migrations/0001_flight_modes.sql instead.
-- One row per page instance. first_day is the first receipt date in UTC,
-- even when the page_load event arrives late or never arrives.
CREATE TABLE IF NOT EXISTS visits (
  visit       TEXT PRIMARY KEY NOT NULL,
  first_day   TEXT NOT NULL DEFAULT (date('now')),
  loaded INTEGER NOT NULL CHECK (loaded IN (0, 1)),
  active_ms    INTEGER NOT NULL CHECK (active_ms BETWEEN 0 AND 604800000)
) WITHOUT ROWID;

-- A progress-only row has started = 0, active_ms = NULL and a known mode.
-- observed_ms is the latest high-water mark until the first end fixes it.
-- A zero-duration completion is distinct from a missing end.
-- Times are server receipt times in Unix milliseconds, unknown for legacy rows.
CREATE TABLE IF NOT EXISTS flights (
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

CREATE INDEX IF NOT EXISTS flights_recent ON flights (completed_at DESC, visit, flight);
