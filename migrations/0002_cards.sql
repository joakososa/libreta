-- Cards: everything written down in the Libreta (docs/specs/cards.md; contract docs/openapi.yaml).

CREATE TABLE cards (
  id          TEXT PRIMARY KEY,                -- client-generated UUID (makes creation idempotent)
  text        TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  links_json  TEXT NOT NULL DEFAULT '[]',      -- JSON array of { url, title }
  state       TEXT NOT NULL CHECK (state IN ('inbox', 'week', 'backlog', 'reference', 'done', 'discarded')),
  state_since TEXT NOT NULL,                   -- ISO 8601 UTC: when it entered its current state
  day         TEXT,                            -- YYYY-MM-DD, only for this week's cards
  time        TEXT,                            -- HH:MM, only for this week's cards
  due_date    TEXT,                            -- YYYY-MM-DD
  position    INTEGER,                         -- manual order inside a section; NULL = after the ordered ones
  created_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  updated_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  version     INTEGER NOT NULL DEFAULT 1,      -- optimistic concurrency: writes must send the version they read
  CHECK (state = 'week' OR (day IS NULL AND time IS NULL))
);

CREATE INDEX cards_state ON cards (state);
