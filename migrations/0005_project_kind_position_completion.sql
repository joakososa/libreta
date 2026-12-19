-- Kind, priority and completion of projects (docs/specs/projects.md, PRJ-36 to PRJ-38).

ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project', 'maintenance'));
ALTER TABLE projects ADD COLUMN position INTEGER;   -- priority among its siblings (PRJ-28); NULL = after those with one
ALTER TABLE projects ADD COLUMN completed_at TEXT;  -- ISO 8601 UTC; NULL = not completed (PRJ-38)
