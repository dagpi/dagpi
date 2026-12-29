-- Only a day, a name, a status code, a count and a total time. No address, text or IP has a column here.
CREATE TABLE IF NOT EXISTS hits (
  status INTEGER NOT NULL,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  count INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  PRIMARY KEY (status, day, name)
) WITHOUT ROWID;

-- Daily totals, so the statistics page reads 30 rows instead of every counter.
CREATE TABLE IF NOT EXISTS days (
  day TEXT PRIMARY KEY,
  requests INTEGER NOT NULL,
  images INTEGER NOT NULL,
  data INTEGER NOT NULL,
  errors INTEGER NOT NULL,
  ms INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS checks (
  at INTEGER PRIMARY KEY,
  ok INTEGER NOT NULL,
  status INTEGER NOT NULL,
  ms INTEGER NOT NULL
);

-- The finished /stats answer, shared by all locations.
CREATE TABLE IF NOT EXISTS summary (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  at INTEGER NOT NULL,
  body TEXT NOT NULL
);
