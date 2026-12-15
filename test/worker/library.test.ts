import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ExerciseInput } from "../../shared/exercise";
import { type ExerciseFilter, findExercises } from "../../shared/fillers";
import type { SessionInput } from "../../shared/session";
import { normalizeInstant } from "../../shared/time";
import { UPPER_A } from "../../shared/workout/examples";
import { archiveExercise, createExercise, getExercise, loadLibrary, replaceExercise, unarchiveExercise } from "../../worker/exercises";
import { listSessions, recordSession } from "../../worker/sessions";
import { workoutStore } from "../../worker/workouts";
import { LIB } from "../shared/fixtures";
import { type Local, migrationStatements, resetDb, seedLibrary, startLocal } from "./miniflare";

let local: Local;
let db: D1Database;

beforeAll(async () => {
  local = await startLocal();
  db = local.db;
});
afterAll(async () => {
  await local.mf.dispose();
});
beforeEach(async () => {
  await resetDb(db);
  await seedLibrary(db, LIB);
});

const NOW = "2026-11-26T12:00:00.000Z";
const input = (over: Partial<ExerciseInput> = {}): ExerciseInput => ({
  name: "Goblet squat",
  groups: ["quads", "glutes"],
  tags: [],
  equipment: ["kettle-bell"],
  intensity: "work",
  sideMode: "single",
  links: [],
  ...over,
});
const noFilter: ExerciseFilter = { groups: [], tags: [], equipment: [], intensity: [] };

describe("exercises", () => {
  it("round-trips the library, archived included", async () => {
    const lib = await loadLibrary(db);
    expect(lib.size).toBe(LIB.size);
    expect(lib.get("old-move" as never)).toEqual(LIB.get("old-move" as never));
    expect(lib.get("side-plank" as never)).toEqual(LIB.get("side-plank" as never));
  });

  it("searches by words, muscle group and equipment; archived only on request", async () => {
    const lib = await loadLibrary(db);
    const ids = (q: string, f = noFilter, archived = false) => findExercises(lib, q, f, archived).map((e) => e.id);
    expect(ids("db")).toEqual(["db-floor-press", "db-halo", "db-skull-crusher"]);
    expect(ids("", { ...noFilter, groups: ["core"] })).toEqual(["side-plank"]);
    expect(ids("", { ...noFilter, equipment: ["trx"] })).toEqual(["trx-face-pull"]);
    expect(ids("chest", { ...noFilter, groups: ["triceps"] })).toEqual(["db-floor-press", "push-up"]);
    expect(ids("old")).toEqual([]);
    expect(ids("old", noFilter, true)).toEqual(["old-move"]);
  });

  it("creates with a slug id from the name, unique", async () => {
    const a = await createExercise(db, input(), "alice", NOW);
    expect(a).toMatchObject({ id: "goblet-squat", equipment: ["kettle-bell"], updatedAt: NOW, archivedAt: null });
    expect((await createExercise(db, input(), "bob", NOW)).id).toBe("goblet-squat-2");
  });

  it("keeps the form cue through create and replace, and a replace without it clears it", async () => {
    const a = await createExercise(db, input({ cue: "Elbows tucked, chest up." }), "alice", NOW);
    expect((await getExercise(db, a.id))?.cue).toBe("Elbows tucked, chest up.");
    const r = await replaceExercise(db, a.id, a.updatedAt, input({ cue: "Sit back, knees out." }), "bob", NOW);
    expect(r).toMatchObject({ ok: true, exercise: { cue: "Sit back, knees out." } });
    const cleared = r.ok ? await replaceExercise(db, a.id, r.exercise.updatedAt, input(), "bob", NOW) : r;
    expect(cleared.ok && "cue" in cleared.exercise).toBe(false);
  });

  it("replaces only with the updated_at that was read", async () => {
    const a = await createExercise(db, input(), "alice", NOW);
    const r = await replaceExercise(db, a.id, a.updatedAt, input({ name: "Goblet squat (heavy)" }), "bob", NOW);
    expect(r).toMatchObject({ ok: true, exercise: { name: "Goblet squat (heavy)" } });
    // Same millisecond, still a new token.
    const fresh = r.ok ? r.exercise.updatedAt : "";
    expect(fresh > NOW).toBe(true);
    expect(await replaceExercise(db, a.id, a.updatedAt, input({ name: "Lost" }), "alice", NOW)).toMatchObject({ ok: false, reason: "conflict", current: { name: "Goblet squat (heavy)" } });
    expect(await replaceExercise(db, "nope", NOW, input(), "alice", NOW)).toEqual({ ok: false, reason: "not_found" });
  });

  it("archives softly and idempotently", async () => {
    const r = await archiveExercise(db, "push-up", "alice", NOW);
    expect(r).toMatchObject({ ok: true, exercise: { archivedAt: NOW } });
    expect(await archiveExercise(db, "push-up", "bob", "2026-11-27T00:00:00.000Z")).toMatchObject({ ok: true, exercise: { archivedAt: NOW } });
    expect(await getExercise(db, "push-up")).not.toBeNull();
  });

  it("unarchives idempotently, bumping updated_at and updated_by", async () => {
    const a = await archiveExercise(db, "push-up", "alice", NOW);
    const later = "2026-11-27T00:00:00.000Z";
    const r = await unarchiveExercise(db, "push-up", "bob", later);
    expect(r).toMatchObject({ ok: true, exercise: { archivedAt: null, updatedAt: later } });
    expect(a.ok && r.ok && r.exercise.updatedAt > a.exercise.updatedAt).toBe(true);
    expect(await db.prepare("SELECT updated_by FROM exercises WHERE id = 'push-up'").first("updated_by")).toBe("bob");
    expect(await unarchiveExercise(db, "push-up", "carol", "2026-11-28T00:00:00.000Z")).toMatchObject({ ok: true, exercise: { updatedAt: later } });
    expect(await unarchiveExercise(db, "nope", "alice", NOW)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("sessions", () => {
  async function publishedUpperA(): Promise<{ workoutId: string; revisionId: number }> {
    const store = workoutStore(db, { user: "alice", via: "app" }, async () => LIB);
    const c = await store.create(UPPER_A);
    if (!c.ok) throw new Error("create failed");
    const p = await store.publish(c.view.id, 1);
    if (!p.ok) throw new Error("publish failed");
    return { workoutId: p.view.id, revisionId: p.view.published!.revisionId };
  }
  const session = (ref: { workoutId: string; revisionId: number }, over: Partial<SessionInput> = {}): SessionInput =>
    ({ id: crypto.randomUUID(), ...ref, finishedAt: NOW, comment: "felt strong", ...over }) as SessionInput;

  it("stores once per client id; a replay is a duplicate", async () => {
    const s = session(await publishedUpperA());
    expect(await recordSession(db, "bob", s, NOW)).toEqual({ stored: "new" });
    expect(await recordSession(db, "bob", s, NOW)).toEqual({ stored: "duplicate" });
    expect(await listSessions(db, { limit: 10 })).toEqual([{ ...s, person: "bob", recordedAt: NOW }]);
  });

  it("rejects a revision of another workout", async () => {
    const ref = await publishedUpperA();
    expect(await recordSession(db, "bob", session({ workoutId: "other", revisionId: ref.revisionId }), NOW)).toEqual({ error: "revision_mismatch" });
    expect(await listSessions(db, { limit: 10 })).toEqual([]);
  });

  it("migration 0003 normalizes finished_at exactly like normalizeInstant (truncating sub-ms)", async () => {
    const ref = await publishedUpperA();
    const odd = ["2026-12-12T18:40:00.1239Z", "2026-12-12T18:40:59.9999Z", "2026-12-12T18:40:00Z", "2026-12-12T19:40:00.5+01:00", "2026-12-12T18:40:00.123Z"];
    // recordSession stores what it is given; the REST schema is what normalizes, so these land as written.
    for (const finishedAt of odd) await recordSession(db, "bob", session(ref, { finishedAt }), NOW);
    const update = migrationStatements().find((s) => s.startsWith("UPDATE sessions SET finished_at"))!;
    await db.prepare(update).run();
    const stored = (await db.prepare("SELECT finished_at FROM sessions ORDER BY rowid").all<{ finished_at: string }>()).results.map((r) => r.finished_at);
    expect(stored).toEqual(odd.map(normalizeInstant));
    expect(stored.slice(0, 2)).toEqual(["2026-12-12T18:40:00.123Z", "2026-12-12T18:40:59.999Z"]);
  });

  it("lists newest first, filtered by person, workout and since", async () => {
    const ref = await publishedUpperA();
    await recordSession(db, "alice", session(ref, { finishedAt: "2026-11-01T08:00:00.000Z", comment: undefined }), NOW);
    await recordSession(db, "bob", session(ref, { finishedAt: "2026-11-20T08:00:00.000Z" }), NOW);
    await recordSession(db, "bob", session(ref, { finishedAt: "2026-11-25T08:00:00.000Z" }), NOW);
    const at = async (f: Parameters<typeof listSessions>[1]) => (await listSessions(db, f)).map((s) => `${s.person} ${s.finishedAt.slice(5, 10)}`);
    expect(await at({ limit: 10 })).toEqual(["bob 11-25", "bob 11-20", "alice 11-01"]);
    expect(await at({ person: "alice", limit: 10 })).toEqual(["alice 11-01"]);
    expect(await at({ since: "2026-11-21", limit: 10 })).toEqual(["bob 11-25"]);
    // since goes through the same normalizer as finishedAt: without ms (or with an offset) it is the same instant.
    expect(await at({ since: "2026-11-20T08:00:00Z", limit: 10 })).toEqual(["bob 11-25", "bob 11-20"]);
    expect(await at({ since: "2026-11-20T09:00:00+01:00", limit: 10 })).toEqual(["bob 11-25", "bob 11-20"]);
    expect(await at({ workoutId: "nope", limit: 10 })).toEqual([]);
    expect(await at({ limit: 1 })).toEqual(["bob 11-25"]);
    expect((await listSessions(db, { person: "alice", limit: 1 }))[0]).not.toHaveProperty("comment");
  });
});
