/**
 * The household exercise library in D1. Reads load the whole library (about 150 rows) and search it with
 * shared/fillers' findExercises, so the builder's picker, REST and MCP rank the same way.
 * Writes use updated_at as the optimistic concurrency token (fridge-door's expected_updated_at pattern).
 * There is no DELETE: archive sets archived_at, so workout references never dangle.
 */
import { type Exercise, type ExerciseId, type ExerciseInput, type Library, libraryOf } from "../shared/exercise";

type ExerciseRow = {
  id: string;
  name: string;
  groups_json: string;
  tags_json: string;
  equipment_json: string;
  intensity: string;
  side_mode: string;
  description: string | null;
  notes: string | null;
  links_json: string;
  video_url: string | null;
  cue: string | null;
  updated_at: string;
  archived_at: string | null;
};

// Rows are written only from validated ExerciseInput, so the casts restore what was checked on the way in.
const toExercise = (r: ExerciseRow): Exercise => ({
  id: r.id as ExerciseId,
  name: r.name,
  groups: JSON.parse(r.groups_json),
  tags: JSON.parse(r.tags_json),
  equipment: JSON.parse(r.equipment_json),
  intensity: r.intensity as Exercise["intensity"],
  sideMode: r.side_mode as Exercise["sideMode"],
  ...(r.description === null ? {} : { description: r.description }),
  ...(r.notes === null ? {} : { notes: r.notes }),
  links: JSON.parse(r.links_json),
  ...(r.video_url === null ? {} : { videoUrl: r.video_url }),
  ...(r.cue === null ? {} : { cue: r.cue }),
  updatedAt: r.updated_at,
  archivedAt: r.archived_at,
});

/** Lowercase slug for ids derived from names (exercises and workouts). May be empty for a name without letters or digits. */
export const slugify = (name: string, max = 70): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, max)
    .replace(/^-+|-+$/g, "");

/** `base`, else `base-2`, `base-3`, ... whichever is not in `taken`. */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Insert a row whose id is the free slug of `base` in `table` (exercises, workouts, programs). Two creates of the
 * same name can race for one id: the loser's INSERT fails on the primary key and it picks again (up to 3 tries).
 */
export async function insertWithFreeSlug(db: D1Database, table: "exercises" | "workouts" | "programs", base: string, insert: (id: string) => Promise<unknown>): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const { results } = await db.prepare(`SELECT id FROM ${table} WHERE id = ?1 OR id LIKE ?1 || '-%'`).bind(base).all<{ id: string }>();
    const id = freeSlug(base, new Set(results.map((r) => r.id)));
    try {
      await insert(id);
      return id;
    } catch (e) {
      if (attempt < 2 && String(e).includes("UNIQUE constraint failed")) continue;
      throw e;
    }
  }
}

/** Every exercise, archived included: workouts may reference archived ones and render them as archived. */
export async function loadLibrary(db: D1Database): Promise<Library> {
  const { results } = await db.prepare("SELECT * FROM exercises ORDER BY name").all<ExerciseRow>();
  return libraryOf(results.map(toExercise));
}

export async function getExercise(db: D1Database, id: string): Promise<Exercise | null> {
  const row = await db.prepare("SELECT * FROM exercises WHERE id = ?1").bind(id).first<ExerciseRow>();
  return row ? toExercise(row) : null;
}

export type ExerciseWrite = { ok: true; exercise: Exercise } | { ok: false; reason: "not_found" } | { ok: false; reason: "conflict"; current: Exercise };

const columns = (e: ExerciseInput) => [
  e.name,
  JSON.stringify(e.groups),
  JSON.stringify(e.tags),
  JSON.stringify(e.equipment),
  e.intensity,
  e.sideMode,
  e.description ?? null,
  e.notes ?? null,
  JSON.stringify(e.links),
  e.videoUrl ?? null,
  e.cue ?? null,
];

/** A new exercise; its id is the slug of its name, made unique. */
export async function createExercise(db: D1Database, input: ExerciseInput, user: string, now: string): Promise<Exercise> {
  const id = await insertWithFreeSlug(db, "exercises", slugify(input.name) || "exercise", (id) =>
    db
      .prepare(
        `INSERT INTO exercises (id, name, groups_json, tags_json, equipment_json, intensity, side_mode, description, notes, links_json, video_url,
           cue, created_at, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14)`,
      )
      .bind(id, ...columns(input), now, user)
      .run(),
  );
  return (await getExercise(db, id))!;
}

/** A later timestamp than `prev`, so two writes within one millisecond still change the concurrency token. */
const after = (now: string, prev: string): string => (now > prev ? now : new Date(Date.parse(prev) + 1).toISOString());

/** Replace every field. `expectedUpdatedAt` must be the updated_at the writer read. */
export async function replaceExercise(db: D1Database, id: string, expectedUpdatedAt: string, input: ExerciseInput, user: string, now: string): Promise<ExerciseWrite> {
  const res = await db
    .prepare(
      `UPDATE exercises SET name = ?3, groups_json = ?4, tags_json = ?5, equipment_json = ?6, intensity = ?7, side_mode = ?8, description = ?9,
         notes = ?10, links_json = ?11, video_url = ?12, cue = ?13, updated_at = ?14, updated_by = ?15 WHERE id = ?1 AND updated_at = ?2`,
    )
    .bind(id, expectedUpdatedAt, ...columns(input), after(now, expectedUpdatedAt), user)
    .run();
  if (res.meta.changes === 1) return { ok: true, exercise: (await getExercise(db, id))! };
  const current = await getExercise(db, id);
  return current ? { ok: false, reason: "conflict", current } : { ok: false, reason: "not_found" };
}

/** Soft delete. Idempotent: archiving an archived exercise changes nothing. */
export async function archiveExercise(db: D1Database, id: string, user: string, now: string): Promise<ExerciseWrite> {
  const current = await getExercise(db, id);
  if (!current) return { ok: false, reason: "not_found" };
  if (current.archivedAt !== null) return { ok: true, exercise: current };
  await db
    .prepare("UPDATE exercises SET archived_at = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?1 AND archived_at IS NULL")
    .bind(id, now, after(now, current.updatedAt), user)
    .run();
  return { ok: true, exercise: (await getExercise(db, id))! };
}

/** Undo archive. Idempotent: unarchiving an active exercise changes nothing. */
export async function unarchiveExercise(db: D1Database, id: string, user: string, now: string): Promise<ExerciseWrite> {
  const current = await getExercise(db, id);
  if (!current) return { ok: false, reason: "not_found" };
  if (current.archivedAt === null) return { ok: true, exercise: current };
  await db
    .prepare("UPDATE exercises SET archived_at = NULL, updated_at = ?2, updated_by = ?3 WHERE id = ?1 AND archived_at IS NOT NULL")
    .bind(id, after(now, current.updatedAt), user)
    .run();
  return { ok: true, exercise: (await getExercise(db, id))! };
}

/**
 * Insert exercises under ids chosen by the caller (the EB seed keeps EB's ids, so its presets resolve).
 * Idempotent: an id that already exists is left untouched, edits made since the last seed survive. Returns the ids inserted.
 */
export async function insertExercisesKeepingIds(db: D1Database, rows: readonly { id: ExerciseId; input: ExerciseInput }[], user: string, now: string): Promise<ExerciseId[]> {
  if (rows.length === 0) return [];
  const results = await db.batch(
    rows.map(({ id, input }) =>
      db
        .prepare(
          `INSERT INTO exercises (id, name, groups_json, tags_json, equipment_json, intensity, side_mode, description, notes, links_json, video_url,
             cue, created_at, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14) ON CONFLICT(id) DO NOTHING`,
        )
        .bind(id, ...columns(input), now, user),
    ),
  );
  return rows.filter((_, n) => results[n]!.meta.changes === 1).map((r) => r.id);
}
