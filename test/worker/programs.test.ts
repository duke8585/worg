/** programStore and the program side of sessions (tag, latestRuns) against Miniflare's D1. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildProgramDoc } from "../../shared/program/ops";
import { currentRuns, nextUp } from "../../shared/program/progress";
import type { SessionInput } from "../../shared/session";
import { UPPER_A } from "../../shared/workout/examples";
import type { WorkoutDocInput } from "../../shared/workout/doc";
import { knownWorkoutIds, type ProgramStore, type ProgramView, type ProgramWrite, programStore, slotAllocated, slotAvailability } from "../../worker/programs";
import { latestRuns, listSessions, recordSession } from "../../worker/sessions";
import { type WorkoutStore, workoutStore } from "../../worker/workouts";
import { LIB } from "../shared/fixtures";
import { type Local, resetDb, seedLibrary, startLocal } from "./miniflare";

let local: Local;
let db: D1Database;
let workouts: WorkoutStore;
let programs: ProgramStore;
/** Published revision per workout id. */
let rev: Record<string, number>;

beforeAll(async () => {
  local = await startLocal();
  db = local.db;
});
afterAll(async () => {
  await local.mf.dispose();
});

const UPPER_B: WorkoutDocInput = { name: "Upper B", blocks: [{ kind: "emom", items: ["pull-up"] }] } as unknown as WorkoutDocInput;
const LEGS: WorkoutDocInput = { name: "Legs", blocks: [{ kind: "emom", items: ["push-up"] }] } as unknown as WorkoutDocInput;

beforeEach(async () => {
  await resetDb(db);
  await seedLibrary(db, LIB);
  workouts = workoutStore(db, { user: "alice", via: "app" }, async () => LIB);
  programs = programStore(db, { user: "alice", via: "app" }, () => knownWorkoutIds(db));
  rev = {};
  for (const input of [UPPER_A, UPPER_B, LEGS]) {
    const c = await workouts.create(input);
    if (!c.ok) throw new Error(JSON.stringify(c));
    const p = await workouts.publish(c.view.id, c.view.version);
    if (!p.ok) throw new Error(JSON.stringify(p));
    rev[p.view.id] = p.view.published!.revisionId;
  }
});

/** `db` where every statement matching `sql` runs `after` once it has finished: a writer that lands just after it. */
function racing(db: D1Database, sql: RegExp, after: () => Promise<unknown>): D1Database {
  const wrap = (st: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(st, {
      get(t, k) {
        if (k === "bind") return (...a: unknown[]) => wrap(t.bind(...a));
        if (k === "run" || k === "first" || k === "all") {
          return async (...a: unknown[]) => {
            const r = await (t[k] as (...x: unknown[]) => Promise<unknown>).apply(t, a);
            await after();
            return r;
          };
        }
        const v = Reflect.get(t, k, t);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  return new Proxy(db, {
    get(t, k) {
      if (k === "prepare") return (q: string) => (sql.test(q) ? wrap(t.prepare(q)) : t.prepare(q));
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

function okView(r: ProgramWrite): ProgramView {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return r.view;
}
const createUpper = async (): Promise<ProgramView> =>
  okView(await programs.create({ name: "Upper", rhythm: "Mon A, Thu B", slots: [{ workout: "upper-a", label: "A" }, { workout: "upper-b", label: "B" }] }));

const NOW = "2026-12-14T12:00:00.000Z";
const session = (workoutId: string, finishedAt: string, program?: { programId: string; slotId: string }): SessionInput =>
  ({ id: crypto.randomUUID(), workoutId, revisionId: rev[workoutId]!, finishedAt, ...(program ? { program } : {}) }) as SessionInput;

describe("programStore", () => {
  it("creates live with a slug id, version 1 and the author; the same name gets a free id", async () => {
    const p = await createUpper();
    expect(p).toMatchObject({ id: "upper", version: 1, createdBy: "alice", updatedBy: "alice", archivedAt: null, doc: { name: "Upper", rhythm: "Mon A, Thu B", slotSeq: 2 } });
    expect(okView(await programs.create({ name: "Upper", slots: [] })).id).toBe("upper-2");
    expect((await programs.list()).map((v) => v.id)).toEqual(["upper", "upper-2"]);
  });

  it("rejects an unknown workout, naming the slot; nothing is stored", async () => {
    expect(await programs.create({ name: "Typo", slots: ["upper-a", "uper-b"] })).toMatchObject({ ok: false, reason: "invalid_op", error: { opIndex: 1 } });
    expect(await programs.list()).toEqual([]);
  });

  it("edits with a version guard: conflict carries the current program; removed slot ids are reported; a no-op writes nothing", async () => {
    const p = await createUpper();
    const e = await programs.edit(p.id, 1, [{ op: "removeSlot", slotId: "s2" }, { op: "addSlots", slots: ["legs"] }]);
    expect(e).toMatchObject({ ok: true, created: ["s3"], removed: ["s2"], view: { version: 2 } });
    const stale = await programs.edit(p.id, 1, [{ op: "setMeta", name: "Lost" }]);
    expect(stale).toMatchObject({ ok: false, reason: "conflict", current: { version: 2, doc: { name: "Upper" } } });
    expect(await programs.edit(p.id, 2, [{ op: "setMeta", name: "Upper" }])).toMatchObject({ ok: true, view: { version: 2 } });
    expect(await programs.edit(p.id, 2, [{ op: "removeSlot", slotId: "s9" }])).toMatchObject({ ok: false, reason: "invalid_op", error: { opIndex: 0 } });
    expect(await programs.edit("nope", 1, [{ op: "setMeta", name: "x" }])).toEqual({ ok: false, reason: "not_found" });
  });

  it("of two writers on one version exactly one wins", async () => {
    const p = await createUpper();
    const other = programStore(db, { user: "bob", via: "mcp" }, () => knownWorkoutIds(db));
    const [a, b] = await Promise.all([programs.edit(p.id, 1, [{ op: "setMeta", name: "A" }]), other.edit(p.id, 1, [{ op: "setMeta", name: "B" }])]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect((await programs.get(p.id))!.version).toBe(2);
  });

  it("a write acks the version it wrote, even when another writer lands right after it", async () => {
    await createUpper();
    // Every guarded UPDATE of the store is followed at once by a foreign write: a read-back would see version + 2.
    const foreign = () => db.prepare("UPDATE programs SET doc = json_set(doc, '$.name', 'Bob'), version = version + 1 WHERE id = 'upper'").run();
    const raced = programStore(racing(db, /^UPDATE programs SET doc = \?5/, foreign), { user: "alice", via: "app" }, () => knownWorkoutIds(db));
    const mine = okView(await raced.edit("upper", 1, [{ op: "setMeta", name: "Alice" }]));
    expect(mine).toMatchObject({ version: 2, doc: { name: "Alice" } });
    // So the next op is checked against version 2 and sees the foreign write.
    expect(await programs.edit("upper", mine.version, [{ op: "setMeta", rhythm: "Mon" }])).toMatchObject({ ok: false, reason: "conflict", current: { version: 3, doc: { name: "Bob" } } });
  });

  it("slotAvailability reads the slot workouts in one query, however many slots", async () => {
    const p = okView(await programs.create({ name: "Many", slots: Array.from({ length: 60 }, (_, n) => ["upper-a", "upper-b", "legs"][n % 3]!) }));
    let queries = 0;
    const counting = new Proxy(db, {
      get(t, k) {
        if (k === "prepare") {
          return (q: string) => {
            queries++;
            return t.prepare(q);
          };
        }
        const v = Reflect.get(t, k, t);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const avail = await slotAvailability(workoutStore(counting, { user: "alice", via: "app" }, async () => LIB), [p, p]);
    expect([...avail.keys()].sort()).toEqual(["legs", "upper-a", "upper-b"]);
    expect(queries).toBe(1);
  });

  it("slotAllocated matches the slot ids a built doc has allocated", async () => {
    const built = buildProgramDoc({ name: "Pin", slots: ["upper-a", "upper-b"] }, new Set(["upper-a", "upper-b"]));
    if (!built.ok) throw new Error("build failed");
    expect(built.doc.slots.map((x) => x.id)).toEqual(["s1", "s2"]);
    await createUpper();
    const allocated = async (slot: string) =>
      (await db.prepare(`SELECT ${slotAllocated("?1", "?2")} AS ok`).bind("upper", slot).first<{ ok: number }>())!.ok;
    expect(await Promise.all(["s1", "s2", "s3", "s10"].map(allocated))).toEqual([1, 1, 0, 0]);
    // A removed slot stays allocated: ids are never reused.
    okView(await programs.edit("upper", 1, [{ op: "removeSlot", slotId: "s2" }]));
    expect(await allocated("s2")).toBe(1);
  });

  it("archive and unarchive are idempotent, version-guarded, and hide from list unless asked", async () => {
    const p = await createUpper();
    expect(await programs.archive(p.id, 7)).toMatchObject({ ok: false, reason: "conflict" });
    const a = okView(await programs.archive(p.id, 1));
    expect(a.archivedAt).not.toBeNull();
    expect(okView(await programs.archive(p.id, 1)).version).toBe(2);
    expect(await programs.list()).toEqual([]);
    expect((await programs.list({ includeArchived: true })).map((v) => v.id)).toEqual(["upper"]);
    expect(okView(await programs.unarchive(p.id, 2))).toMatchObject({ version: 3, archivedAt: null });
  });

  it("usedBy lists live programs with the slots pointing at a workout", async () => {
    await createUpper();
    await programs.create({ name: "Twice", slots: ["legs", { workout: "upper-a", label: "x" }, "upper-a"] });
    expect(await programs.usedBy("upper-a")).toEqual([
      { id: "twice", name: "Twice", slots: [{ id: "s2", label: "x" }, { id: "s3", label: "slot 3" }] },
      { id: "upper", name: "Upper", slots: [{ id: "s1", label: "A" }] },
    ]);
    expect(await programs.usedBy("nope")).toEqual([]);
  });
});

describe("sessions with a program tag", () => {
  it("stores the tag once; a replay is a duplicate; listSessions filters by program", async () => {
    await createUpper();
    const s = session("upper-a", "2026-12-12T18:40:00.000Z", { programId: "upper", slotId: "s1" });
    expect(await recordSession(db, "alice", s, NOW)).toEqual({ stored: "new" });
    expect(await recordSession(db, "alice", s, NOW)).toEqual({ stored: "duplicate" });
    await recordSession(db, "alice", session("legs", "2026-12-13T08:00:00.000Z"), NOW);
    expect(await listSessions(db, { programId: "upper", limit: 10 })).toEqual([{ ...s, person: "alice", recordedAt: NOW }]);
  });

  it("rejects an unknown program and a slot id never allocated; a removed slot is still accepted", async () => {
    const p = await createUpper();
    expect(await recordSession(db, "alice", session("upper-a", NOW, { programId: "nope", slotId: "s1" }), NOW)).toEqual({ error: "unknown_program" });
    expect(await recordSession(db, "alice", session("upper-a", NOW, { programId: "upper", slotId: "s3" }), NOW)).toEqual({ error: "unknown_program" });
    await programs.edit(p.id, 1, [{ op: "removeSlot", slotId: "s2" }]);
    expect(await recordSession(db, "alice", session("upper-b", NOW, { programId: "upper", slotId: "s2" }), NOW)).toEqual({ stored: "new" });
    expect(await recordSession(db, "alice", { ...session("upper-a", NOW), revisionId: rev["upper-b"]! }, NOW)).toEqual({ error: "revision_mismatch" });
  });

  it("the CHECK refuses a half tag and the FK an unknown program, below the Worker", async () => {
    await expect(
      db.prepare("INSERT INTO sessions (id, person, workout_id, revision_id, finished_at, recorded_at, program_id) VALUES ('x', 'a', 'upper-a', ?1, ?2, ?2, 'upper')").bind(rev["upper-a"], NOW).run(),
    ).rejects.toThrow(/CHECK/);
    await expect(
      db
        .prepare("INSERT INTO sessions (id, person, workout_id, revision_id, finished_at, recorded_at, program_id, program_slot_id) VALUES ('y', 'a', 'upper-a', ?1, ?2, ?2, 'ghost', 's1')")
        .bind(rev["upper-a"], NOW)
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it("latestRuns: one person's newest run per slot, ties broken by session id, other people apart", async () => {
    await createUpper();
    const tag = (slotId: string) => ({ programId: "upper", slotId });
    await recordSession(db, "alice", session("upper-a", "2026-12-01T08:00:00.000Z", tag("s1")), NOW);
    const newer = session("upper-a", "2026-12-05T08:00:00.000Z", tag("s1"));
    await recordSession(db, "alice", newer, NOW);
    const t1 = { ...session("upper-b", "2026-12-06T08:00:00.000Z", tag("s2")), id: "00000000-0000-4000-8000-00000000000a" } as SessionInput;
    const t2 = { ...session("upper-b", "2026-12-06T08:00:00.000Z", tag("s2")), id: "00000000-0000-4000-8000-00000000000b" } as SessionInput;
    await recordSession(db, "alice", t2, NOW);
    await recordSession(db, "alice", t1, NOW);
    await recordSession(db, "bob", session("upper-a", "2026-12-07T08:00:00.000Z", tag("s1")), NOW);

    const runs = await latestRuns(db, "alice");
    expect(runs.map((r) => `${r.slotId} ${r.finishedAt.slice(5, 10)} ${r.sessionId.slice(-1)}`).sort()).toEqual([`s1 12-05 ${newer.id.slice(-1)}`, "s2 12-06 b"]);
    expect((await latestRuns(db, "bob")).map((r) => r.slotId)).toEqual(["s1"]);
  });

  it("end to end: what the snapshot computes for each person", async () => {
    const p = await createUpper();
    await recordSession(db, "alice", session("upper-a", "2026-12-01T08:00:00.000Z", { programId: "upper", slotId: "s1" }), NOW);
    const forPerson = async (person: string) => {
      const runs = currentRuns([p], await latestRuns(db, person));
      const r = nextUp(p.id, p.doc, runs, await slotAvailability(workouts, [p]));
      return r.state === "next" ? r.slot.id : r.state;
    };
    expect(await forPerson("alice")).toBe("s2");
    expect(await forPerson("bob")).toBe("s1");
    const b = (await workouts.get("upper-b"))!;
    await workouts.archive("upper-b", b.version);
    // Archived: not in any live list, read by id.
    expect((await slotAvailability(workouts, [p], await workouts.list({ layer: "published" }))).get("upper-b")).toEqual({ runnable: false, name: "Upper B", reason: "archived" });
    expect(await forPerson("alice")).toBe("s1");
  });
});
