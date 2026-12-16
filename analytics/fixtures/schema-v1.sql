-- One row per page instance. first_day is the first receipt date in UTC,
-- even when the page_load event arrives late or never arrives.
CREATE TABLE IF NOT EXISTS visits (
  visit       TEXT PRIMARY KEY NOT NULL,
  first_day   TEXT NOT NULL DEFAULT (date('now')),
  loaded INTEGER NOT NULL CHECK (loaded IN (0, 1)),
  active_ms    INTEGER NOT NULL CHECK (active_ms BETWEEN 0 AND 604800000)
) WITHOUT ROWID;

-- Missing start/end messages are independent. A completed 0 ms flight
-- is distinguishable from an unfinished flight (NULL).
CREATE TABLE IF NOT EXISTS flights (
  visit     TEXT NOT NULL REFERENCES visits(visit) ON DELETE CASCADE,
  flight    INTEGER NOT NULL CHECK (flight BETWEEN 1 AND 100000),
  started   INTEGER NOT NULL CHECK (started IN (0, 1)),
  active_ms INTEGER CHECK (active_ms BETWEEN 0 AND 604800000),
  PRIMARY KEY (visit, flight),
  CHECK (started = 1 OR active_ms IS NOT NULL)
) WITHOUT ROWID;
