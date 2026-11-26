-- worg initial schema. Block-kind changes never need a migration here: workout content is JSON
-- (self-describing via $.schemaVersion, upcast on read in shared/workout/upcast.ts).
--
-- Lesson taken from fridge-door 0005: SQLite cannot alter a CHECK in place, so an enum CHECK on a
-- growing list (revision sources, block kinds) forces a table rebuild. Such enums are validated in
-- TypeScript only; CHECKs here guard structural invariants that will not grow.

CREATE TABLE exercises (
  id            TEXT PRIMARY KEY,                -- slug, e.g. 'db-floor-press'
  name          TEXT NOT NULL,
  groups_json   TEXT NOT NULL,                   -- MuscleGroup[]
  tags_json     TEXT NOT NULL DEFAULT '[]',
  equipment_json TEXT NOT NULL DEFAULT '[]',     -- Equipment[]
  intensity     TEXT NOT NULL DEFAULT 'work',
  side_mode     TEXT NOT NULL DEFAULT 'single',
  description   TEXT,
  notes         TEXT,
  links_json    TEXT NOT NULL DEFAULT '[]',
  video_url     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,                   -- optimistic concurrency token for put_exercise
  updated_by    TEXT,
  archived_at   TEXT                             -- soft delete; there is no DELETE path
);

-- One row per workout: identity, lifecycle, the concurrency token, the published doc and the pending draft
-- (decisions.md). published_doc is a copy of the revision published_revision_id points at, written in the same
-- batch; revisions are immutable, so the copy cannot drift. It saves a join on every run-list read and sync.
CREATE TABLE workouts (
  id                    TEXT PRIMARY KEY,        -- slug from the first name, made unique
  published_revision_id INTEGER REFERENCES workout_revisions(id),
  published_doc         TEXT,                    -- JSON WorkoutDoc of that revision; NULL until first publish
  draft_doc             TEXT,                    -- pending edits (JSON WorkoutDoc); NULL = no draft
  draft_updated_by      TEXT,
  draft_updated_at      TEXT,
  -- Bumped by EVERY write to this row (edit, publish, discard, archive). Clients send the version
  -- they read; a write with any other version changes nothing and returns the current state.
  version               INTEGER NOT NULL DEFAULT 1,
  -- Per-write nonce; companion statements in the same batch run only if it is still theirs (worker/workouts.ts).
  write_token           TEXT NOT NULL,
  created_by            TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  archived_at           TEXT,
  -- A workout always has content: a new one starts as a draft, publish replaces draft by revision.
  CHECK (published_revision_id IS NOT NULL OR draft_doc IS NOT NULL),
  -- The published copy and its pointer are set together or not at all.
  CHECK ((published_revision_id IS NULL) = (published_doc IS NULL))
);

-- Immutable published versions. Sessions point here, so a session always shows the workout as run.
CREATE TABLE workout_revisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  workout_id  TEXT NOT NULL REFERENCES workouts(id),
  doc         TEXT NOT NULL,                     -- JSON WorkoutDoc at the version it was published with
  author      TEXT,                              -- NULL for seed
  source      TEXT NOT NULL,                     -- 'app' | 'mcp' | 'seed' (validated in TS, see header)
  created_at  TEXT NOT NULL
);
CREATE INDEX workout_revisions_workout ON workout_revisions(workout_id, id);

-- Derived from the docs (shared/workout/derive.ts indexRows); rewritten in the same batch as the
-- doc it describes. Safe to DELETE and rebuild at any time (POST /api/admin/reindex).
CREATE TABLE workout_exercises (
  workout_id     TEXT NOT NULL REFERENCES workouts(id),
  layer          TEXT NOT NULL CHECK (layer IN ('published', 'draft')),
  block_id       TEXT NOT NULL,
  item_id        TEXT NOT NULL,
  block_position INTEGER NOT NULL,
  block_kind     TEXT NOT NULL,
  variant        TEXT,                           -- sets mode: 'straight' | 'pyramid' | 'drop'
  exercise_id    TEXT NOT NULL,                  -- no FK: archived ids stay; index must never block a save
  PRIMARY KEY (workout_id, layer, item_id)
);
CREATE INDEX workout_exercises_exercise ON workout_exercises(exercise_id, layer);
CREATE INDEX workout_exercises_kind ON workout_exercises(block_kind, variant, layer);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,                 -- client-minted uuid: replaying the outbox is a no-op
  person       TEXT NOT NULL,                    -- the login that sent it, never the client's claim
  workout_id   TEXT NOT NULL REFERENCES workouts(id),
  revision_id  INTEGER NOT NULL REFERENCES workout_revisions(id),
  finished_at  TEXT NOT NULL,                    -- device time of "Done"
  comment      TEXT,
  recorded_at  TEXT NOT NULL                     -- server time of the insert
);
CREATE INDEX sessions_person ON sessions(person, finished_at);
CREATE INDEX sessions_workout ON sessions(workout_id, finished_at);
