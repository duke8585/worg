import { describe, expect, it } from "vitest";
import { type DraftEvent, initMachine, MAX_BATCH_OPS, type Machine, reduce, saveStatus, takeBatch } from "../../src/builder/draftMachine";
import { dropIndex, listAt } from "../../src/builder/dropGeometry";
import { editableDoc, type WorkoutView } from "../../src/builder/view";
import { type WorkoutDoc, emptyDoc } from "../../shared/workout/doc";
import { applyOps, type EditOp } from "../../shared/workout/ops";
import { LIB } from "../shared/fixtures";

const ops = (...o: unknown[]) => o as EditOp[];
const draftView = (doc: WorkoutDoc, version: number, by = "alice"): WorkoutView => ({
  id: "w",
  version,
  createdAt: "2026-11-27T10:00:00.000Z",
  archivedAt: null,
  published: null,
  draft: { doc, updatedAt: "2026-11-27T10:00:00.000Z", updatedBy: by },
});
/** What the server does with a batch: the same applyOps, version + 1. */
const serverApplies = (view: WorkoutView, batch: EditOp[], by = "alice"): WorkoutView => {
  const r = applyOps((view.draft ?? view.published)!.doc, batch, LIB);
  if (!r.ok) throw new Error(r.error.message);
  return draftView(r.doc, view.version + 1, by);
};
const step = (m: Machine, e: DraftEvent) => takeBatch(reduce(m, e, LIB));

const base = draftView(emptyDoc({ name: "Test" }), 1);
const addSets = ops({ op: "addBlock", block: { preset: "drop" } });
const rename = (name: string) => ops({ op: "setMeta", name });

describe("draft machine", () => {
  it("applies a dispatch locally at once and sends it as one batch at the confirmed version", () => {
    const { machine, batch } = step(initMachine(base), { type: "dispatch", ops: addSets });
    expect(machine.doc.blocks.map((b) => [b.id, b.kind])).toEqual([["b1", "sets"]]);
    expect(batch).toEqual({ expectedVersion: 1, ops: addSets });
    expect(machine.inflight).toEqual({ expectedVersion: 1, groups: [addSets] });
    expect(saveStatus(machine)).toBe("saving");
  });

  it("buffers while a request is in flight and sends the buffer with the version the response returned", () => {
    let { machine } = step(initMachine(base), { type: "dispatch", ops: addSets });
    const second = step(machine, { type: "dispatch", ops: rename("A") });
    expect(second.batch).toBeNull();
    const third = step(second.machine, { type: "dispatch", ops: rename("B") });
    expect(third.batch).toBeNull();
    expect(third.machine.doc.name).toBe("B");
    expect(third.machine.buffer).toEqual([rename("A"), rename("B")]);

    const v2 = serverApplies(base, addSets);
    const afterSave = step(third.machine, { type: "saved", view: v2 });
    expect(afterSave.batch).toEqual({ expectedVersion: 2, ops: [...rename("A"), ...rename("B")] });
    expect(afterSave.machine.doc.name).toBe("B");
    expect(afterSave.machine.doc.blocks).toHaveLength(1);

    machine = step(afterSave.machine, { type: "saved", view: serverApplies(v2, afterSave.batch!.ops) }).machine;
    expect(machine.view.version).toBe(3);
    expect(machine.inflight).toBeNull();
    expect(saveStatus(machine)).toBe("saved");
  });

  it("on conflict replaces local state with the server's and names who wrote, dropping unsent ops", () => {
    let { machine } = step(initMachine(base), { type: "dispatch", ops: rename("Mine") });
    machine = step(machine, { type: "dispatch", ops: addSets }).machine;
    const theirs = serverApplies(base, rename("Theirs"), "bob");
    const r = step(machine, { type: "conflict", current: theirs });
    expect(r.batch).toBeNull();
    expect(r.machine.doc.name).toBe("Theirs");
    expect(r.machine.doc.blocks).toHaveLength(0);
    expect(r.machine.buffer).toEqual([]);
    expect(r.machine.notice).toEqual({ kind: "conflict", by: "bob" });
    expect(saveStatus(r.machine)).toBe("conflict");
    // The next edit goes out against their version and clears the notice.
    const next = step(r.machine, { type: "dispatch", ops: rename("After") });
    expect(next.batch?.expectedVersion).toBe(2);
    expect(next.machine.notice).toBeNull();
  });

  it("names the publisher when the conflicting write left no draft", () => {
    const published: WorkoutView = { ...base, version: 5, draft: null, published: { revisionId: 3, doc: emptyDoc({ name: "P" }), publishedAt: "x", publishedBy: "claude" } };
    const r = step(initMachine(base), { type: "conflict", current: published });
    expect(r.machine.notice).toEqual({ kind: "conflict", by: "claude" });
    expect(r.machine.doc.name).toBe("P");
  });

  it("drops an op that does not apply locally and never sends it", () => {
    const r = step(initMachine(base), { type: "dispatch", ops: ops({ op: "removeBlock", blockId: "b9" }) });
    expect(r.batch).toBeNull();
    expect(r.machine.buffer).toEqual([]);
    expect(r.machine.notice?.kind).toBe("rejected");
  });

  it("a server rejection rolls back and drops every unsent edit too, counting them (S3)", () => {
    // remove b1, add a replacement, rename it; the removal fails: replaying the rest would hit the original b1.
    const v2 = serverApplies(base, addSets);
    let m = step(initMachine(base), { type: "dispatch", ops: addSets }).machine;
    m = step(m, { type: "saved", view: v2 }).machine;
    m = step(m, { type: "dispatch", ops: ops({ op: "removeBlock", blockId: "b1" }) }).machine;
    m = step(m, { type: "dispatch", ops: ops({ op: "addBlock", block: { preset: "drop" } }) }).machine;
    m = step(m, { type: "dispatch", ops: ops({ op: "updateBlock", blockId: "b1", patch: { title: "new" } }) }).machine;
    expect(m.doc.blocks.map((b) => [b.id, b.title])).toEqual([["b1", "new"]]);
    const r = step(m, { type: "rejected", message: "nope" });
    expect(r.batch).toBeNull();
    expect(r.machine.buffer).toEqual([]);
    expect(r.machine.doc).toEqual(editableDoc(v2));
    expect(r.machine.doc.blocks[0]!.title).toBeUndefined();
    expect(r.machine.notice).toEqual({ kind: "rejected", message: "nope", lost: 3 });
  });

  it("a failed request undoes the change and reports it", () => {
    const { machine } = step(initMachine(base), { type: "dispatch", ops: addSets });
    const r = step(machine, { type: "failed", message: "Failed to fetch" });
    expect(r.machine.doc.blocks).toHaveLength(0);
    expect(saveStatus(r.machine)).toBe("error");
  });

  it("a save answered with a version beyond expected + 1 is a conflict: reload, no replay (S4)", () => {
    let m = step(initMachine(base), { type: "dispatch", ops: addSets }).machine;
    m = step(m, { type: "dispatch", ops: rename("queued") }).machine;
    const jumped = { ...serverApplies(serverApplies(base, rename("Bob's"), "bob"), addSets, "bob") };
    expect(jumped.version).toBe(3);
    const r = step(m, { type: "saved", view: jumped });
    expect(r.batch).toBeNull();
    expect(r.machine.doc.name).toBe("Bob's");
    expect(r.machine.buffer).toEqual([]);
    expect(r.machine.notice).toEqual({ kind: "conflict", by: "bob" });
    // A no-op batch keeps the version and is not a conflict.
    const same = step(step(initMachine(base), { type: "dispatch", ops: rename("Test") }).machine, { type: "saved", view: base });
    expect(same.machine.notice).toBeNull();
  });

  it("a locked machine refuses edits and records whether the flushing saves succeeded as ours (S1, S2)", () => {
    let m = step(initMachine(base), { type: "dispatch", ops: addSets }).machine;
    m = step(m, { type: "lock", action: "publish" }).machine;
    const refused = step(m, { type: "dispatch", ops: rename("late") });
    expect(refused.machine).toBe(m);
    // The queued save succeeds: outcome stays ok, the action may run at the new version.
    const ok = step(m, { type: "saved", view: serverApplies(base, addSets) }).machine;
    expect(ok.lock).toEqual({ action: "publish", outcome: "ok" });
    expect(ok.view.version).toBe(2);
    // The queued save conflicts or fails: the action must not run.
    expect(step(m, { type: "conflict", current: serverApplies(base, rename("x"), "bob") }).machine.lock?.outcome).toBe("conflict");
    expect(step(m, { type: "failed", message: "offline" }).machine.lock?.outcome).toBe("failed");
    // replaced (the action succeeded) and unlock both release the lock.
    expect(step(ok, { type: "replaced", view: ok.view }).machine.lock).toBeNull();
    expect(step(ok, { type: "unlock" }).machine.lock).toBeNull();
  });

  it("caps a batch at MAX_BATCH_OPS without splitting a dispatched group (S6)", () => {
    const names = (n: number, tag: string) => ops(...Array.from({ length: n }, (_, k) => ({ op: "setMeta", name: `${tag}${k}` })));
    let m = step(initMachine(base), { type: "dispatch", ops: rename("first") }).machine;
    m = step(m, { type: "dispatch", ops: names(30, "a") }).machine;
    m = step(m, { type: "dispatch", ops: names(30, "b") }).machine;
    m = step(m, { type: "dispatch", ops: names(5, "c") }).machine;
    expect(m.inflight?.groups).toHaveLength(1);
    let r = step(m, { type: "saved", view: serverApplies(base, rename("first")) });
    expect(r.batch!.ops).toHaveLength(30);
    r = step(r.machine, { type: "saved", view: serverApplies(r.machine.view, r.batch!.ops) });
    expect(r.batch!.ops).toHaveLength(35);
    expect(r.batch!.ops.length).toBeLessThanOrEqual(MAX_BATCH_OPS);
    expect(r.machine.doc.name).toBe("c4");
  });

  it("normalizes ops to their JSON form so the local doc equals what the server will build", () => {
    const { machine, batch } = step(initMachine(base), { type: "dispatch", ops: ops({ op: "setMeta", name: "N", focus: undefined }) });
    expect(batch!.ops).toEqual([{ op: "setMeta", name: "N" }]);
    expect("focus" in batch!.ops[0]!).toBe(false);
    expect(machine.doc.name).toBe("N");
  });

  it("edits a published workout without a draft: the editable doc is the published one", () => {
    const published: WorkoutView = { ...base, draft: null, published: { revisionId: 1, doc: emptyDoc({ name: "Pub" }), publishedAt: "x", publishedBy: "alice" } };
    expect(initMachine(published).doc.name).toBe("Pub");
  });
});

describe("clearing an optional kind field (kindEditors clearField)", () => {
  it("changeKind to the same kind plus updateBlock with the other fields drops only that field", () => {
    const built = applyOps(emptyDoc({ name: "T" }), ops({ op: "addBlock", block: { kind: "timed", title: "c", workSeconds: 30, restSeconds: 10, rounds: 4, roundRestSeconds: 60, items: ["push-up"] } }), LIB);
    if (!built.ok) throw new Error(built.error.message);
    const r = applyOps(built.doc, ops({ op: "changeKind", blockId: "b1", kind: "timed" }, { op: "updateBlock", blockId: "b1", patch: { workSeconds: 30, restSeconds: 10, rounds: 4 } }), LIB);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.doc.blocks[0]).toEqual({ id: "b1", kind: "timed", title: "c", workSeconds: 30, restSeconds: 10, rounds: 4, items: [{ id: "i1", exercise: "push-up" }] });
  });
});

describe("drag geometry", () => {
  it("dropIndex counts the rows whose midpoint is above the pointer", () => {
    expect(dropIndex([10, 30, 50], 0)).toBe(0);
    expect(dropIndex([10, 30, 50], 31)).toBe(2);
    expect(dropIndex([10, 30, 50], 99)).toBe(3);
    expect(dropIndex([], 5)).toBe(0);
  });
  it("listAt picks the list under the pointer, else the nearest", () => {
    const lists = [
      { key: "b1", top: 0, bottom: 100, mids: [] },
      { key: "b2", top: 150, bottom: 300, mids: [] },
    ];
    expect(listAt(lists, 50)?.key).toBe("b1");
    expect(listAt(lists, 160)?.key).toBe("b2");
    expect(listAt(lists, 120)?.key).toBe("b1");
    expect(listAt(lists, 140)?.key).toBe("b2");
    expect(listAt(lists, 900)?.key).toBe("b2");
    expect(listAt([], 1)).toBeUndefined();
  });
});
