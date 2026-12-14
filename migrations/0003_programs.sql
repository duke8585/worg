-- Programs: an ordered rotation of workouts (decisions.md "Programs", 2026-12-14).
--
-- A program is one JSON doc, self-describing via $.schemaVersion, read through readProgramDoc (shared/program/doc.ts).
-- No draft column, no revisions table, no derived index: edits go live, and "programs using workout X" scans the docs.
-- Nothing here stores where a person stands: that is derived from their tagged sessions (shared/program/progress.ts).

CREATE TABLE programs (
  id          TEXT PRIMARY KEY,                  -- slug from the first name, made unique (like workouts)
  doc         TEXT NOT NULL,                     -- JSON ProgramDoc
  -- Bumped by every write. A write is ONE statement guarded on the version it read, so there is no write_token:
  -- that column exists on workouts for companion statements (revisions, index), and programs have none.
  version     INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_by  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  archived_at TEXT                               -- soft delete; there is no DELETE path, so sessions.program_id never dangles
);

-- "This run filled that slot of that program." Both set or both NULL (a structural invariant that will not grow).
-- program_slot_id has no FK: the slot lives inside the JSON doc and may be removed later; the session stays valid.
ALTER TABLE sessions ADD COLUMN program_id TEXT REFERENCES programs(id);
ALTER TABLE sessions ADD COLUMN program_slot_id TEXT CHECK ((program_id IS NULL) = (program_slot_id IS NULL));

-- Serves latestRuns (newest run per program and slot for one person).
CREATE INDEX sessions_program ON sessions(person, program_id, program_slot_id, finished_at) WHERE program_id IS NOT NULL;

-- One ISO precision for finished_at (ms, as toISOString writes it and the session schema now normalizes to), so text
-- comparison orders instants correctly. Rows the SPA wrote are already in this form; this only touches odd ones.
UPDATE sessions SET finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) WHERE finished_at <> strftime('%Y-%m-%dT%H:%M:%fZ', finished_at);
