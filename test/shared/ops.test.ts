import { describe, expect, it } from "vitest";
import { type WorkoutDoc, emptyDoc } from "../../shared/workout/doc";
import { type ApplyResult, applyOps, buildDoc, type EditOp, nextBlockId, nextItemId } from "../../shared/workout/ops";
import { UPPER_A } from "../../shared/workout/examples";
import { LIB } from "./fixtures";

const ok = (r: ApplyResult) => {
  if (!r.ok) throw new Error(`op ${r.error.opIndex}: ${r.error.message}`);
  return r;
};
const ops = (...o: unknown[]) => o as EditOp[];
const upperA = () => ok(buildDoc(UPPER_A, LIB)).doc;
const block = (doc: WorkoutDoc, id: string) => doc.blocks.find((b) => b.id === id)!;
const pick = (item: object) => {
  const { id: _id, exercise: _e, ...prescription } = item as Record<string, unknown>;
  return prescription;
};

describe("buildDoc", () => {
  it("builds Upper A with sequential ids and the authored prescriptions", () => {
    const r = ok(buildDoc(UPPER_A, LIB));
    expect(r.doc.blocks.map((b) => [b.id, b.kind])).toEqual([
      ["b1", "timed"],
      ["b2", "sets"],
      ["b3", "sets"],
      ["b4", "emom"],
    ]);
    expect(r.created).toEqual(["b1", "i1", "i2", "i3", "b2", "i4", "i5", "b3", "i6", "b4", "i7", "i8"]);
    expect(block(r.doc, "b2")).toMatchObject({ mode: "straight", restSeconds: 90, items: [{ id: "i4", sets: 4, targets: [{ reps: 8, kg: 16 }] }, { id: "i5" }] });
    expect(block(r.doc, "b3")).toMatchObject({ mode: "drop", restSeconds: 0, rounds: 3, roundRestSeconds: 60, items: [{ id: "i6", sets: 1 }] });
    // Hand-set targets in authoring form drop the preset's default ladder.
    expect(block(r.doc, "b3").items[0]).not.toHaveProperty("ladder");
    expect(block(r.doc, "b4")).toMatchObject({ minutes: 8, intervalSeconds: 60, items: [{ target: { reps: 5 } }, { target: { reps: 12 } }] });
  });
  it("rejects invalid meta and names the failing block", () => {
    expect(buildDoc({ name: "", blocks: [] }, LIB).ok).toBe(false);
    const r = buildDoc({ name: "x", blocks: [{ kind: "timed" }, { kind: "emom", minutes: 0 }] } as never, LIB);
    expect(r).toMatchObject({ ok: false, error: { opIndex: 1 } });
  });
});

describe("applyOps", () => {
  it("is pure and deterministic", () => {
    const doc = upperA();
    const before = structuredClone(doc);
    const batch = ops({ op: "addBlock", block: { preset: "amrap" } }, { op: "addItems", blockId: "b5", exercises: ["push-up", "pull-up"] });
    const a = ok(applyOps(doc, batch, LIB));
    const b = ok(applyOps(doc, batch, LIB));
    expect(doc).toEqual(before);
    expect(a).toEqual(b);
    expect(a.created).toEqual(["b5", "i9", "i10"]);
  });
  it("allocates 1 + max, not 1 + count", () => {
    const doc = ok(applyOps(upperA(), ops({ op: "removeBlock", blockId: "b1" }), LIB)).doc;
    expect(nextBlockId(doc)).toBe("b5");
    expect(nextItemId(doc)).toBe("i9");
    expect(nextBlockId(emptyDoc({ name: "x" }))).toBe("b1");
  });
  it("is all-or-nothing and names the failing op", () => {
    const doc = upperA();
    const r = applyOps(doc, ops({ op: "setMeta", name: "Renamed" }, { op: "removeBlock", blockId: "b9" }), LIB);
    expect(r).toEqual({ ok: false, error: { opIndex: 1, message: expect.stringContaining("b9") } });
  });
  it("re-validates after each op: a patch that breaks a kind rule fails at that op", () => {
    const r = applyOps(upperA(), ops({ op: "setMeta", focus: "x" }, { op: "setPrescription", itemId: "i6", prescription: { targets: [{ reps: 5 }] } }), LIB);
    expect(r).toMatchObject({ ok: false, error: { opIndex: 1, message: expect.stringContaining("drop") } });
  });
  it("rejects unknown exercise ids and points at search_exercises; archived ids are allowed", () => {
    const r = applyOps(upperA(), ops({ op: "replaceItem", itemId: "i1", exercise: "moon-walk" }), LIB);
    expect(r).toMatchObject({ ok: false, error: { opIndex: 0, message: expect.stringMatching(/moon-walk.*search_exercises/) } });
    expect(applyOps(upperA(), ops({ op: "replaceItem", itemId: "i1", exercise: "old-move" }), LIB).ok).toBe(true);
  });

  it("setMeta", () => {
    const d = ok(applyOps(upperA(), ops({ op: "setMeta", name: "Upper B", notes: "n" }), LIB)).doc;
    expect([d.name, d.focus, d.notes]).toEqual(["Upper B", "Horizontal push, vertical pull", "n"]);
  });
  it("addBlock at a position, clamped past the end", () => {
    const d = ok(applyOps(upperA(), ops({ op: "addBlock", at: 0, block: { kind: "free", targetMinutes: 10 } }, { op: "addBlock", at: 99, block: { preset: "tabata" } }), LIB)).doc;
    expect(d.blocks.map((b) => b.id)).toEqual(["b5", "b1", "b2", "b3", "b4", "b6"]);
    expect(block(d, "b5")).toMatchObject({ kind: "free", targetMinutes: 10 });
  });
  it("addBlock with items and partial prescriptions merges over the kind default", () => {
    const d = ok(applyOps(emptyDoc({ name: "x" }), ops({ op: "addBlock", block: { kind: "sets", items: ["push-up", { exercise: "pull-up", sets: 5 }] } }), LIB)).doc;
    expect(block(d, "b1").items).toEqual([
      { id: "i1", exercise: "push-up", sets: 3, targets: [{ reps: 10 }] },
      { id: "i2", exercise: "pull-up", sets: 5, targets: [{ reps: 10 }] },
    ]);
  });
  it("removeBlock", () => {
    expect(ok(applyOps(upperA(), ops({ op: "removeBlock", blockId: "b2" }), LIB)).doc.blocks.map((b) => b.id)).toEqual(["b1", "b3", "b4"]);
  });
  it("moveBlock, clamped", () => {
    const d = ok(applyOps(upperA(), ops({ op: "moveBlock", blockId: "b1", to: 2 }, { op: "moveBlock", blockId: "b4", to: 50 }), LIB)).doc;
    expect(d.blocks.map((b) => b.id)).toEqual(["b2", "b3", "b1", "b4"]);
  });
  it("updateBlock patches kind fields and leaves the rest", () => {
    const d = ok(applyOps(upperA(), ops({ op: "updateBlock", blockId: "b4", patch: { minutes: 10, title: "end" } }), LIB)).doc;
    expect(block(d, "b4")).toMatchObject({ minutes: 10, intervalSeconds: 60, title: "end" });
    expect(applyOps(upperA(), ops({ op: "updateBlock", blockId: "b4", patch: { rounds: 3 } }), LIB).ok).toBe(false);
  });
  it("updateBlock mode switch reshapes targets (straight -> pyramid -> drop -> straight)", () => {
    let d = upperA();
    d = ok(applyOps(d, ops({ op: "updateBlock", blockId: "b2", patch: { mode: "pyramid" } }), LIB)).doc;
    // A ladder derived from the first target with step 2; kg copied from the top.
    expect(block(d, "b2")).toMatchObject({ mode: "pyramid", restSeconds: 30, rounds: 1 });
    expect(block(d, "b2").items[0]).toMatchObject({ sets: 7, ladder: { top: { reps: 8, kg: 16 }, step: 2 } });
    expect((block(d, "b2").items[0] as { targets: { reps: number }[] }).targets.map((t) => t.reps)).toEqual([2, 4, 6, 8, 6, 4, 2]);
    d = ok(applyOps(d, ops({ op: "updateBlock", blockId: "b2", patch: { mode: "drop" } }), LIB)).doc;
    expect(block(d, "b2")).toMatchObject({ mode: "drop", restSeconds: 0 });
    expect(block(d, "b2").items[0]).toMatchObject({ sets: 1, targets: [{ reps: 8, kg: 16 }, { reps: 6, kg: 16 }, { reps: 4, kg: 16 }, { reps: 2, kg: 16 }] });
    d = ok(applyOps(d, ops({ op: "updateBlock", blockId: "b2", patch: { mode: "straight" } }), LIB)).doc;
    expect(block(d, "b2")).toMatchObject({ mode: "straight", restSeconds: 90, rounds: 1 });
    expect(block(d, "b2").items[0]).toEqual({ id: "i4", exercise: "db-floor-press", sets: 3, targets: [{ reps: 8, kg: 16 }] });
  });
  it("setPrescription with a ladder calculates the chain exactly like the shared ladder function (the MCP path)", () => {
    let d = ok(applyOps(upperA(), ops({ op: "updateBlock", blockId: "b2", patch: { mode: "pyramid" } }), LIB)).doc;
    d = ok(applyOps(d, ops({ op: "setPrescription", itemId: "i5", prescription: { ladder: { top: { reps: 11 }, step: 2 } } }), LIB)).doc;
    const item = block(d, "b2").items[1] as { sets: number; targets: object[] };
    expect(item).toMatchObject({ sets: 11, ladder: { top: { reps: 11 }, step: 2 } });
    expect(item.targets).toEqual([1, 3, 5, 7, 9, 11, 9, 7, 5, 3, 1].map((reps) => ({ reps })));
    // Too long a chain is rejected with a reason, not clamped.
    const r = applyOps(d, ops({ op: "setPrescription", itemId: "i5", prescription: { ladder: { top: { reps: 100 }, step: 1 } } }), LIB);
    expect(r).toMatchObject({ ok: false, error: { opIndex: 0, message: expect.stringContaining("max 40") } });
  });
  it("a v1-shaped drop block from MCP is rejected with a reason, not stored with another meaning", () => {
    const r = buildDoc(
      {
        name: "x",
        blocks: [{ kind: "sets", mode: "drop", restSeconds: 60, items: [{ exercise: "db-skull-crusher", sets: 3, targets: [{ reps: 12, kg: 10 }, { reps: 10, kg: 8 }, { reps: 8, kg: 6 }] }] }],
      } as never,
      LIB,
    );
    expect(r).toMatchObject({ ok: false, error: { opIndex: 0, message: expect.stringContaining("a drop set is one set; use the block's rounds to repeat it") } });
  });
  it("addBlock in authoring form takes a ladder per item", () => {
    const d = ok(
      buildDoc({ name: "x", blocks: [{ kind: "sets", mode: "drop", rounds: 2, items: [{ exercise: "push-up", ladder: { top: { reps: 10, kg: 8 }, step: 3 } }] }] } as never, LIB),
    ).doc;
    expect(block(d, "b1")).toMatchObject({ mode: "drop", rounds: 2, restSeconds: 0, roundRestSeconds: 90 });
    expect(block(d, "b1").items[0]).toMatchObject({ sets: 1, targets: [{ reps: 10, kg: 8 }, { reps: 7, kg: 8 }, { reps: 4, kg: 8 }, { reps: 1, kg: 8 }] });
  });
  it("changeKind keeps ids, exercises, title and note; prescriptions reset", () => {
    const withNote = ok(applyOps(upperA(), ops({ op: "updateBlock", blockId: "b4", patch: { note: "go" } }), LIB)).doc;
    const d = ok(applyOps(withNote, ops({ op: "changeKind", blockId: "b4", preset: "amrap" }), LIB)).doc;
    expect(block(d, "b4")).toEqual({
      id: "b4",
      kind: "amrap",
      title: "finisher",
      note: "go",
      minutes: expect.any(Number),
      items: [
        { id: "i7", exercise: "pull-up", target: { reps: 10 } },
        { id: "i8", exercise: "push-up", target: { reps: 10 } },
      ],
    });
    expect(applyOps(upperA(), ops({ op: "changeKind", blockId: "b4" }), LIB).ok).toBe(false);
  });
  it("addItems appends or inserts with the kind's new-item prescription", () => {
    const d = ok(applyOps(upperA(), ops({ op: "addItems", blockId: "b1", exercises: ["push-up"], at: 0 }, { op: "addItems", blockId: "b4", exercises: ["side-plank"] }), LIB)).doc;
    expect(block(d, "b1").items.map((i) => i.id)).toEqual(["i9", "i1", "i2", "i3"]);
    expect(block(d, "b4").items[2]).toEqual({ id: "i10", exercise: "side-plank", target: { reps: 10 } });
  });
  it("removeItem by id alone", () => {
    expect(block(ok(applyOps(upperA(), ops({ op: "removeItem", itemId: "i2" }), LIB)).doc, "b1").items.map((i) => i.id)).toEqual(["i1", "i3"]);
    expect(applyOps(upperA(), ops({ op: "removeItem", itemId: "i99" }), LIB).ok).toBe(false);
  });
  it("moveItem within a block keeps the item; across kinds it gets the target's default", () => {
    let d = ok(applyOps(upperA(), ops({ op: "moveItem", itemId: "i3", toBlockId: "b1", at: 0 }), LIB)).doc;
    expect(block(d, "b1").items.map((i) => i.id)).toEqual(["i3", "i1", "i2"]);
    d = ok(applyOps(d, ops({ op: "moveItem", itemId: "i7", toBlockId: "b2" }), LIB)).doc;
    expect(block(d, "b2").items[2]).toEqual({ id: "i7", exercise: "pull-up", sets: 4, targets: [{ reps: 8 }] });
    expect(block(d, "b4").items.map((i) => i.id)).toEqual(["i8"]);
  });
  it("moveItem across blocks of the same kind keeps the prescription", () => {
    const d = ok(applyOps(upperA(), ops({ op: "updateBlock", blockId: "b3", patch: { mode: "straight" } }, { op: "moveItem", itemId: "i4", toBlockId: "b3" }), LIB)).doc;
    expect(block(d, "b3").items[1]).toEqual({ id: "i4", exercise: "db-floor-press", sets: 4, targets: [{ reps: 8, kg: 16 }] });
  });
  it("moveItem into a sets block with another mode gives the item that block's default (MCP and builder drag alike)", () => {
    // straight (1 target) -> drop: a new exercise in the drop block copies its last item's chain.
    let d = ok(applyOps(upperA(), ops({ op: "moveItem", itemId: "i4", toBlockId: "b3" }), LIB)).doc;
    expect(block(d, "b3").items[1]).toEqual({ id: "i4", exercise: "db-floor-press", sets: 1, targets: [{ reps: 12, kg: 10 }, { reps: 10, kg: 8 }, { reps: 8, kg: 6 }] });
    // drop chain -> straight: the target block's last item (1 target) is copied.
    d = ok(applyOps(upperA(), ops({ op: "moveItem", itemId: "i6", toBlockId: "b2", at: 0 }), LIB)).doc;
    expect(block(d, "b2").items[0]).toEqual({ id: "i6", exercise: "db-skull-crusher", ...pick(block(upperA(), "b2").items[1]!) });
    expect(block(d, "b2").items[0]).toMatchObject({ targets: [expect.anything()] });
  });
  it("replaceItem keeps the prescription", () => {
    const d = ok(applyOps(upperA(), ops({ op: "replaceItem", itemId: "i4", exercise: "push-up" }), LIB)).doc;
    expect(block(d, "b2").items[0]).toEqual({ id: "i4", exercise: "push-up", sets: 4, targets: [{ reps: 8, kg: 16 }] });
  });
  it("setPrescription validates with the block's kind", () => {
    const d = ok(applyOps(upperA(), ops({ op: "setPrescription", itemId: "i7", prescription: { target: { seconds: 40 } } }), LIB)).doc;
    expect(block(d, "b4").items[0]).toEqual({ id: "i7", exercise: "pull-up", target: { seconds: 40 } });
    expect(applyOps(upperA(), ops({ op: "setPrescription", itemId: "i1", prescription: { target: { reps: 1 } } }), LIB).ok).toBe(false);
  });
});
