-- Scheduled cards (CARD-26, CARD-33): a Pila or Inbox card may now have a day (and then a time), so the CHECK that
-- kept day and time to this week's cards is replaced. SQLite cannot change a CHECK in place: the table is rebuilt
-- with the same columns, rows and indexes. Nothing references cards, so dropping the old table is safe.

PRAGMA defer_foreign_keys = true;

CREATE TABLE cards_new (
  id          TEXT PRIMARY KEY,                -- client-generated UUID (makes creation idempotent)
  text        TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  links_json  TEXT NOT NULL DEFAULT '[]',      -- JSON array of { url, title }
  state       TEXT NOT NULL CHECK (state IN ('inbox', 'week', 'backlog', 'reference', 'done', 'discarded')),
  state_since TEXT NOT NULL,                   -- ISO 8601 UTC: when it entered its current state
  day         TEXT,                            -- YYYY-MM-DD, only for open cards (inbox, week, backlog)
  time        TEXT,                            -- HH:MM, only with a day
  due_date    TEXT,                            -- YYYY-MM-DD
  position    INTEGER,                         -- manual order inside a section; NULL = after the ordered ones
  created_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  updated_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  version     INTEGER NOT NULL DEFAULT 1,      -- optimistic concurrency: writes must send the version they read
  project_id  TEXT REFERENCES projects (id),   -- NULL = no project
  CHECK (day IS NULL OR state IN ('inbox', 'week', 'backlog')),
  CHECK (time IS NULL OR day IS NOT NULL)
);

INSERT INTO cards_new (id, text, note, links_json, state, state_since, day, time, due_date, position, created_at,
  updated_at, version, project_id)
SELECT id, text, note, links_json, state, state_since, day, time, due_date, position, created_at, updated_at, version,
  project_id
FROM cards;

DROP TABLE cards;
ALTER TABLE cards_new RENAME TO cards;

CREATE INDEX cards_state ON cards (state);
CREATE INDEX cards_project ON cards (project_id);
