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

-- One ISO precision for finished_at (ms, as toISOString writes it), so text comparison orders instants correctly. The
-- same rule as shared/time.ts normalizeInstant: UTC, sub-ms digits TRUNCATED (.1239 -> .123). strftime alone would
-- round them (and carry .9999 into the next second), so the fraction is cut from the text and only the rest goes
-- through strftime (which applies a +hh:mm offset). Rows the SPA wrote are already in this form and are not touched.
UPDATE sessions SET finished_at = (
  SELECT strftime('%Y-%m-%dT%H:%M:%S', base) || '.' || substr(digits || '000', 1, 3) || 'Z'
  FROM (
    SELECT CASE WHEN dot = 0 THEN t ELSE substr(t, 1, dot - 1) || ltrim(frac, '0123456789') END AS base,
           CASE WHEN dot = 0 THEN '' ELSE substr(frac, 1, length(frac) - length(ltrim(frac, '0123456789'))) END AS digits
    FROM (SELECT finished_at AS t, instr(finished_at, '.') AS dot, substr(finished_at, instr(finished_at, '.') + 1) AS frac)
  )
)
WHERE length(finished_at) <> 24 OR substr(finished_at, 20, 1) <> '.' OR substr(finished_at, 24, 1) <> 'Z';
