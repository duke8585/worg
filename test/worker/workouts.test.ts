import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { WorkoutDoc, WorkoutDocInput } from "../../shared/workout/doc";
import { indexRows } from "../../shared/workout/derive";
import { UPPER_A } from "../../shared/workout/examples";
import type { EditOp } from "../../shared/workout/ops";
import { NewerDocError } from "../../shared/workout/upcast";
import { type WorkoutStore, type WorkoutView, workoutStore, type WriteResult } from "../../worker/workouts";
import { LIB } from "../shared/fixtures";
import { type Local, resetDb, seedLibrary, startLocal } from "./miniflare";

let local: Local;
let db: D1Database;
let store: WorkoutStore;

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
  store = workoutStore(db, { user: "alice", via: "app" }, async () => LIB);
});

const ops = (...o: unknown[]) => o as EditOp[];
function okView(r: WriteResult): WorkoutView & { created?: string[] } {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return { ...r.view, ...(r.created ? { created: r.created } : {}) };
}

type IndexDbRow = { layer: string; block_id: string; item_id: string; block_position: number; block_kind: string; variant: string | null; exercise_id: string };
async function indexOf(id: string): Promise<IndexDbRow[]> {
  const { results } = await db
    .prepare("SELECT layer, block_id, item_id, block_position, block_kind, variant, exercise_id FROM workout_exercises WHERE workout_id = ?1 ORDER BY layer, item_id")
    .bind(id)
    .all<IndexDbRow>();
  return results;
}
/** What the index should hold for these docs, in the same shape and order as indexOf. */
const expectedIndex = (docs: { published?: WorkoutDoc; draft?: WorkoutDoc }): IndexDbRow[] =>
  (["draft", "published"] as const)
    .flatMap((layer) => (docs[layer] ? indexRows(docs[layer]!, layer) : []))
    .map((r) => ({
      layer: r.layer,
      block_id: r.blockId,
      item_id: r.itemId,
      block_position: r.blockPosition,
      block_kind: r.blockKind,
      variant: r.variant,
      exercise_id: r.exerciseId,
    }))
    .sort((a, b) => a.layer.localeCompare(b.layer) || a.item_id.localeCompare(b.item_id));
const count = async (sql: string, ...binds: unknown[]): Promise<number> => (await db.prepare(sql).bind(...binds).first<{ n: number }>())!.n;

const createUpperA = async (): Promise<WorkoutView> => okView(await store.create(UPPER_A));
const emptyBlockWorkout = { name: "Empty", blocks: [{ kind: "amrap" }] } as unknown as WorkoutDocInput;

describe("create", () => {
  it("stores a draft only, at version 1, with a slug id and the draft index", async () => {
    const w = await createUpperA();
    expect(w).toMatchObject({ id: "upper-a", version: 1, archivedAt: null, published: null, draft: { updatedBy: "alice" } });
    expect(w.draft!.doc.blocks.map((b) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(await indexOf("upper-a")).toEqual(expectedIndex({ draft: w.draft!.doc }));
    expect(await indexOf("upper-a")).toHaveLength(8);
  });

  it("returns the creation time, which a later publish keeps", async () => {
    const w = await createUpperA();
    expect(w.createdAt).toBe(w.draft!.updatedAt);
    const p = okView(await store.publish(w.id, w.version));
    expect(p.createdAt).toBe(w.createdAt);
  });

  it("makes the id unique per name", async () => {
    await createUpperA();
    expect((await createUpperA()).id).toBe("upper-a-2");
    expect(okView(await store.create({ name: "!!!", blocks: [] })).id).toBe("workout");
  });

  it("rejects unknown exercises naming the block, and writes nothing", async () => {
    const r = await store.create({ name: "Bad", blocks: [{ kind: "emom", items: ["pull-up"] }, { kind: "emom", items: ["no-such-move"] }] } as unknown as WorkoutDocInput);
    expect(r).toMatchObject({ ok: false, reason: "invalid_op", error: { opIndex: 1, message: expect.stringContaining("no-such-move") } });
    expect(await count("SELECT count(*) AS n FROM workouts")).toBe(0);
  });
});

describe("edit", () => {
  it("writes the draft, bumps the version and rebuilds the draft index", async () => {
    const w = await createUpperA();
    const r = okView(await store.edit(w.id, 1, ops({ op: "replaceItem", itemId: "i5", exercise: "pull-up" }, { op: "addItems", blockId: "b4", exercises: ["side-plank"] })));
    expect(r.version).toBe(2);
    expect(r.created).toEqual(["i9"]);
    const b2 = r.draft!.doc.blocks.find((b) => b.id === "b2")!;
    expect(b2.items.map((i) => i.exercise)).toEqual(["db-floor-press", "pull-up"]);
    expect(await indexOf(w.id)).toEqual(expectedIndex({ draft: r.draft!.doc }));
    expect((await indexOf(w.id)).find((x) => x.item_id === "i9")).toMatchObject({ block_kind: "emom", exercise_id: "side-plank", block_position: 3 });
  });

  it("an edit that changes nothing writes nothing and keeps the version", async () => {
    const w = await createUpperA();
    const r = okView(await store.edit(w.id, 1, ops({ op: "setMeta", name: "Upper A" })));
    expect(r.version).toBe(1);
  });

  it("rejects a stale version with the current state and writes nothing", async () => {
    const w = await createUpperA();
    okView(await store.edit(w.id, 1, ops({ op: "setMeta", name: "Upper A2" })));
    const r = await store.edit(w.id, 1, ops({ op: "setMeta", name: "Lost" }));
    expect(r).toMatchObject({ ok: false, reason: "conflict", current: { version: 2, draft: { doc: { name: "Upper A2" } } } });
    expect((await store.get(w.id))!.draft!.doc.name).toBe("Upper A2");
  });

  it("names the failing op and applies none of the batch", async () => {
    const w = await createUpperA();
    const r = await store.edit(w.id, 1, ops({ op: "setMeta", name: "Changed" }, { op: "removeBlock", blockId: "b9" }));
    expect(r).toMatchObject({ ok: false, reason: "invalid_op", error: { opIndex: 1, message: expect.stringContaining("no block b9") } });
    expect(await store.get(w.id)).toMatchObject({ version: 1, draft: { doc: { name: "Upper A" } } });
  });

  it("not_found for an unknown workout", async () => {
    expect(await store.edit("nope", 1, ops({ op: "setMeta", name: "x" }))).toEqual({ ok: false, reason: "not_found" });
  });

  it("of two concurrent edits at one version exactly one lands, and the index is the winner's", async () => {
    const w = await createUpperA();
    const [a, b] = await Promise.all([
      store.edit(w.id, 1, ops({ op: "replaceItem", itemId: "i1", exercise: "push-up" })),
      store.edit(w.id, 1, ops({ op: "replaceItem", itemId: "i1", exercise: "pull-up" })),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const after = (await store.get(w.id))!;
    expect(after.version).toBe(2);
    expect(await indexOf(w.id)).toEqual(expectedIndex({ draft: after.draft!.doc }));
  });
});

describe("fill", () => {
  it("adds random picks to a block through one addItems op", async () => {
    const w = await createUpperA();
    const r = okView(await store.fill(w.id, 1, "b4" as never, { mode: "random", filter: { groups: ["core"], tags: [], equipment: [], intensity: [] }, count: 1 }));
    expect(r.created).toEqual(["i9"]);
    expect(r.draft!.doc.blocks[3]!.items.map((i) => i.exercise)).toContain("side-plank");
  });
  it("reports an unknown block as an invalid op", async () => {
    const w = await createUpperA();
    const r = await store.fill(w.id, 1, "b9" as never, { mode: "search", query: "push", filter: { groups: [], tags: [], equipment: [], intensity: [] }, count: 1 });
    expect(r).toMatchObject({ ok: false, reason: "invalid_op", error: { opIndex: 0 } });
  });
});

describe("publish", () => {
  it("records a revision from the draft, moves the pointer, clears the draft and reindexes as published", async () => {
    const w = await createUpperA();
    const draft = w.draft!.doc;
    const p = okView(await store.publish(w.id, 1));
    expect(p).toMatchObject({ version: 2, draft: null, published: { publishedBy: "alice", doc: draft } });
    const rev = await db.prepare("SELECT id, workout_id, doc, author, source FROM workout_revisions").all<{ id: number; doc: string; source: string; author: string }>();
    expect(rev.results).toHaveLength(1);
    expect(rev.results[0]).toMatchObject({ id: p.published!.revisionId, author: "alice", source: "app" });
    expect(JSON.parse(rev.results[0]!.doc)).toEqual(draft);
    expect(await indexOf(w.id)).toEqual(expectedIndex({ published: draft }));
  });

  it("is a no-op without a draft, even when retried with the old version", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    expect(okView(await store.publish(w.id, 1)).version).toBe(2);
    expect(okView(await store.publish(w.id, 2)).version).toBe(2);
    expect(await count("SELECT count(*) AS n FROM workout_revisions")).toBe(1);
  });

  it("rejects an incomplete draft with its problems", async () => {
    const w = okView(await store.create(emptyBlockWorkout));
    const r = await store.publish(w.id, 1);
    expect(r).toMatchObject({ ok: false, reason: "not_publishable", problems: [expect.objectContaining({ blockId: "b1" })] });
    expect(await count("SELECT count(*) AS n FROM workout_revisions")).toBe(0);
  });

  it("rejects a stale version when there is a draft", async () => {
    const w = await createUpperA();
    okView(await store.edit(w.id, 1, ops({ op: "setMeta", name: "Newer" })));
    expect(await store.publish(w.id, 1)).toMatchObject({ ok: false, reason: "conflict", current: { version: 2 } });
    expect(await count("SELECT count(*) AS n FROM workout_revisions")).toBe(0);
  });

  it("editing a published workout drafts beside it; the run list keeps the published version", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    const e = okView(await store.edit(w.id, 2, ops({ op: "setMeta", name: "Upper A v2" })));
    expect(e).toMatchObject({ version: 3, published: { doc: { name: "Upper A" } }, draft: { doc: { name: "Upper A v2" } } });
    const [run] = await store.list({ layer: "published" });
    expect(run!.published!.doc.name).toBe("Upper A");
    expect(await indexOf(w.id)).toEqual(expectedIndex({ published: e.published!.doc, draft: e.draft!.doc }));
    const p = okView(await store.publish(w.id, 3));
    expect(p.published!.doc.name).toBe("Upper A v2");
    expect(p.published!.revisionId).toBeGreaterThan(e.published!.revisionId);
    expect(await count("SELECT count(*) AS n FROM workout_revisions")).toBe(2);
  });
});

describe("discard", () => {
  it("on a published workout drops the draft and its index rows, keeping the published version", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    okView(await store.edit(w.id, 2, ops({ op: "removeBlock", blockId: "b1" })));
    const d = okView(await store.discardDraft(w.id, 3));
    expect(d).toMatchObject({ version: 4, draft: null, archivedAt: null, published: { doc: { name: "Upper A" } } });
    expect(await indexOf(w.id)).toEqual(expectedIndex({ published: d.published!.doc }));
    // idempotent
    expect(okView(await store.discardDraft(w.id, 3)).version).toBe(4);
  });

  it("on a never-published workout archives it, keeping the draft", async () => {
    const w = await createUpperA();
    const d = okView(await store.discardDraft(w.id, 1));
    expect(d).toMatchObject({ version: 2, archivedAt: expect.any(String), draft: { doc: { name: "Upper A" } } });
    expect(await store.list({ layer: "draft" })).toEqual([]);
    expect(okView(await store.discardDraft(w.id, 1)).version).toBe(2);
  });

  it("rejects a stale version", async () => {
    const w = await createUpperA();
    okView(await store.edit(w.id, 1, ops({ op: "setMeta", name: "Newer" })));
    expect(await store.discardDraft(w.id, 1)).toMatchObject({ ok: false, reason: "conflict" });
  });
});

describe("archive", () => {
  it("hides the workout from both lists, idempotently", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    const a = okView(await store.archive(w.id, 2));
    expect(a).toMatchObject({ version: 3, archivedAt: expect.any(String) });
    expect(await store.list({ layer: "published" })).toEqual([]);
    expect(okView(await store.archive(w.id, 2)).version).toBe(3);
    expect(await store.get(w.id)).toMatchObject({ archivedAt: expect.any(String) });
  });
});

describe("unarchive", () => {
  it("restores an archived published workout to the run list, idempotently", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    okView(await store.archive(w.id, 2));
    expect(await store.unarchive(w.id, 2)).toMatchObject({ ok: false, reason: "conflict", current: { version: 3 } });
    const u = okView(await store.unarchive(w.id, 3));
    expect(u).toMatchObject({ version: 4, archivedAt: null, published: { doc: { name: "Upper A" } } });
    expect((await store.list({ layer: "published" })).map((x) => x.id)).toEqual([w.id]);
    expect(okView(await store.unarchive(w.id, 3)).version).toBe(4);
    expect(await store.unarchive("nope", 1)).toEqual({ ok: false, reason: "not_found" });
  });

  it("brings back a never-published workout that discard archived, as a draft", async () => {
    const w = await createUpperA();
    okView(await store.discardDraft(w.id, 1));
    expect((await store.list({ layer: "draft", includeArchived: true })).map((x) => x.archivedAt !== null)).toEqual([true]);
    const u = okView(await store.unarchive(w.id, 2));
    expect(u).toMatchObject({ version: 3, archivedAt: null, published: null, draft: { doc: { name: "Upper A" } } });
    expect((await store.list({ layer: "draft" })).map((x) => x.id)).toEqual([w.id]);
    expect(await indexOf(w.id)).toEqual(expectedIndex({ draft: u.draft!.doc }));
  });
});

describe("list", () => {
  it("filters by layer, exercise, kind + variant and name words", async () => {
    const upper = await createUpperA();
    okView(await store.publish(upper.id, 1));
    const other = okView(await store.create({ name: "Core day", focus: "Anti-rotation", blocks: [{ kind: "emom", items: ["side-plank"] }] } as unknown as WorkoutDocInput));
    const ids = async (f: Parameters<WorkoutStore["list"]>[0]) => (await store.list(f)).map((w) => w.id);
    expect(await ids({ layer: "published" })).toEqual(["upper-a"]);
    expect(await ids({ layer: "draft" })).toEqual([other.id]);
    expect(await ids({ layer: "published", exercise: "db-skull-crusher" })).toEqual(["upper-a"]);
    expect(await ids({ layer: "draft", exercise: "db-skull-crusher" })).toEqual([]);
    expect(await ids({ layer: "published", kind: "sets", variant: "drop" })).toEqual(["upper-a"]);
    expect(await ids({ layer: "published", kind: "emom", variant: "drop" })).toEqual([]);
    expect(await ids({ layer: "draft", kind: "emom" })).toEqual([other.id]);
    expect(await ids({ layer: "draft", query: "anti" })).toEqual([other.id]);
    expect(await ids({ layer: "published", query: "upper a" })).toEqual(["upper-a"]);
    expect(await ids({ layer: "published", query: "lower" })).toEqual([]);
    okView(await store.archive(upper.id, 2));
    expect(await ids({ layer: "published" })).toEqual([]);
    expect(await ids({ layer: "published", includeArchived: true, kind: "sets" })).toEqual(["upper-a"]);
  });
});

describe("rebuildIndex", () => {
  it("regenerates every row from the docs", async () => {
    const w = await createUpperA();
    okView(await store.publish(w.id, 1));
    const e = okView(await store.edit(w.id, 2, ops({ op: "removeBlock", blockId: "b4" })));
    await db.prepare("DELETE FROM workout_exercises").run();
    await db
      .prepare("INSERT INTO workout_exercises (workout_id, layer, block_id, item_id, block_position, block_kind, exercise_id) VALUES (?1, 'draft', 'b1', 'i99', 0, 'free', 'stale')")
      .bind(w.id)
      .run();
    expect(await store.rebuildIndex()).toEqual({ rows: 14 });
    expect(await indexOf(w.id)).toEqual(expectedIndex({ published: e.published!.doc, draft: e.draft!.doc }));
  });
});

describe("stored docs", () => {
  it("surfaces a doc newer than this build as NewerDocError", async () => {
    await db
      .prepare("INSERT INTO workouts (id, draft_doc, draft_updated_by, draft_updated_at, write_token, created_by, created_at) VALUES ('future', ?1, 'bob', ?2, 't', 'bob', ?2)")
      .bind(JSON.stringify({ schemaVersion: 99, name: "From the future", blocks: [] }), "2026-11-26T00:00:00.000Z")
      .run();
    await expect(store.get("future")).rejects.toBeInstanceOf(NewerDocError);
    await expect(store.edit("future", 1, ops({ op: "setMeta", name: "x" }))).rejects.toBeInstanceOf(NewerDocError);
  });
});
