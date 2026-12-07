-- The template's notes table (0001) is not used by the Libreta: the app and the connector work with cards and
-- projects. This database is new, so the table never held data. audit_log, created in 0001 too, stays.
DROP INDEX notes_visible;
DROP TABLE notes;
