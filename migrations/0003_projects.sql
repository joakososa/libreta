-- Projects (docs/specs/projects.md) and the project of each card.

CREATE TABLE projects (
  id          TEXT PRIMARY KEY,                -- client-generated UUID (makes creation idempotent)
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color       TEXT,                            -- palette name; NULL = same as the parent (never NULL at top level)
  parent_id   TEXT REFERENCES projects (id),   -- NULL = top level
  archived_at TEXT,                            -- soft archive; NULL = active
  created_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  updated_at  TEXT NOT NULL,                   -- ISO 8601, UTC
  version     INTEGER NOT NULL DEFAULT 1       -- optimistic concurrency
);

CREATE INDEX projects_parent ON projects (parent_id);

ALTER TABLE cards ADD COLUMN project_id TEXT REFERENCES projects (id);  -- NULL = no project

CREATE INDEX cards_project ON cards (project_id);
