import { describe, expect, it } from "vitest";
import { libraryOf } from "../../shared/exercise";
import { checkPublishable, CURRENT_SCHEMA_VERSION, emptyDoc, exerciseIds, unknownExercises, type WorkoutDoc, WorkoutDocSchema } from "../../shared/workout/doc";
import { docToMarkdown, estimateSeconds, indexRows } from "../../shared/workout/derive";
import { UPPER_A } from "../../shared/workout/examples";
import { applyOps, buildDoc, type EditOp } from "../../shared/workout/ops";
import { mapBlocks, NewerDocError, readDoc, STEPS, StoredDocError, upcast } from "../../shared/workout/upcast";
import { exercise, LIB } from "./fixtures";

const upperA = (): WorkoutDoc => {
  const r = buildDoc(UPPER_A, LIB);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const edit = (doc: WorkoutDoc, ...ops: unknown[]): WorkoutDoc => {
  const r = applyOps(doc, ops as EditOp[], LIB);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};

describe("WorkoutDocSchema", () => {
  it("rejects duplicate block ids and item ids shared across blocks", () => {
    const doc = upperA();
    const dupBlock = { ...doc, blocks: [doc.blocks[0], { ...doc.blocks[0], items: [] }] };
    expect(WorkoutDocSchema.safeParse(dupBlock).success).toBe(false);
    const b4 = doc.blocks[3]!;
    const dupItem = { ...doc, blocks: [...doc.blocks.slice(0, 3), { ...b4, items: [{ ...b4.items[0]!, id: "i1" }, b4.items[1]] }] };
    const r = WorkoutDocSchema.safeParse(dupItem);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("i1");
  });
});

describe("checkPublishable", () => {
  it("brands a ready doc", () => {
    const r = checkPublishable(upperA(), LIB);
    expect(r.ok).toBe(true);
  });
  it("reports an empty workout, empty blocks by id, and unknown exercises", () => {
    expect(checkPublishable(emptyDoc({ name: "x" }), LIB)).toEqual({ ok: false, problems: [{ message: expect.stringMatching(/block/) }] });
    const d = edit(upperA(), { op: "addBlock", block: { preset: "tabata" } }, { op: "addBlock", block: { kind: "free" } });
    const r = checkPublishable(d, LIB);
    expect(r).toEqual({ ok: false, problems: [{ blockId: "b5", message: expect.any(String) }] });
    const smaller = libraryOf([...LIB.values()].filter((e) => e.id !== "pull-up"));
    expect(checkPublishable(upperA(), smaller)).toEqual({ ok: false, problems: [{ message: expect.stringContaining("pull-up") }] });
  });
  it("allows archived exercises", () => {
    expect(checkPublishable(edit(upperA(), { op: "replaceItem", itemId: "i1", exercise: "old-move" }), LIB).ok).toBe(true);
  });
});

describe("exercise references", () => {
  it("exerciseIds lists each id once in order of first use", () => {
    const d = edit(upperA(), { op: "addItems", blockId: "b1", exercises: ["push-up"] });
    expect(exerciseIds(d)).toEqual(["wall-angels", "db-halo", "dead-hang", "push-up", "db-floor-press", "trx-face-pull", "db-skull-crusher", "pull-up"]);
  });
  it("unknownExercises ignores archived", () => {
    const lib = libraryOf([exercise("push-up", ["chest"], { archivedAt: "2026-01-01T00:00:00.000Z" })]);
    expect(unknownExercises(upperA(), lib)).toContain("pull-up");
    expect(unknownExercises(upperA(), lib)).not.toContain("push-up");
  });
});

describe("readDoc / upcast", () => {
  it("reads a current doc from JSON", () => {
    const doc = upperA();
    expect(readDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });
  it("refuses a doc newer than this build with a distinct error", () => {
    const newer = { ...upperA(), schemaVersion: CURRENT_SCHEMA_VERSION + 1 };
    expect(() => readDoc(newer)).toThrow(NewerDocError);
    try {
      readDoc(newer);
    } catch (e) {
      expect((e as StoredDocError).schemaVersion).toBe(CURRENT_SCHEMA_VERSION + 1);
    }
  });
  it("an invalid stored doc is a StoredDocError, not a newer one", () => {
    expect(() => readDoc({ schemaVersion: 1, name: "x", blocks: [{ kind: "yoga" }] })).toThrow(StoredDocError);
    expect(() => readDoc({ schemaVersion: 1, name: "x", blocks: [{ kind: "yoga" }] })).not.toThrow(NewerDocError);
    expect(() => readDoc({ name: "x", blocks: [] })).toThrow(StoredDocError);
    expect(() => readDoc("nope")).toThrow(StoredDocError);
  });
  it("runs every step from the stored version up to the target, in order", () => {
    const steps = {
      2: (d: Record<string, unknown>) => ({ ...d, schemaVersion: 2, trail: [...(d.trail as string[]), "to2"] }),
      3: (d: Record<string, unknown>) => ({ ...d, schemaVersion: 3, trail: [...(d.trail as string[]), "to3"] }),
    };
    expect(upcast({ schemaVersion: 1, trail: [] }, steps, 3)).toEqual({ schemaVersion: 3, trail: ["to2", "to3"] });
    expect(upcast({ schemaVersion: 2, trail: [] }, steps, 3)).toEqual({ schemaVersion: 3, trail: ["to3"] });
  });
  it("has a contiguous step chain from 2 to the current version", () => {
    const keys = Object.keys(STEPS).map(Number).sort((a, b) => a - b);
    expect(keys).toEqual(Array.from({ length: CURRENT_SCHEMA_VERSION - 1 }, (_, n) => n + 2));
  });
  it("mapBlocks touches only blocks of the given kind", () => {
    const doc = { blocks: [{ kind: "sets", a: 1 }, { kind: "emom" }] };
    expect(mapBlocks(doc, "sets", (b) => ({ ...b, tempo: null }))).toEqual({ blocks: [{ kind: "sets", a: 1, tempo: null }, { kind: "emom" }] });
  });
});

describe("derive", () => {
  it("indexRows: one row per item with block position, kind and variant", () => {
    const rows = indexRows(upperA(), "draft");
    expect(rows).toHaveLength(8);
    expect(rows[3]).toEqual({ layer: "draft", blockId: "b2", itemId: "i4", blockPosition: 1, blockKind: "sets", variant: "straight", exerciseId: "db-floor-press" });
    expect(rows[5]).toMatchObject({ blockKind: "sets", variant: "drop", exerciseId: "db-skull-crusher" });
    expect(rows[7]).toMatchObject({ blockKind: "emom", variant: null, blockPosition: 3 });
  });
  it("estimateSeconds sums blocks and is null when any block is open-ended", () => {
    expect(estimateSeconds(upperA(), LIB)).toBeNull();
    const timedOnly = edit(upperA(), { op: "removeBlock", blockId: "b2" }, { op: "removeBlock", blockId: "b3" });
    // timed: 3 x 45 + 2 x 15 = 165; emom: 8 x 60 = 480
    expect(estimateSeconds(timedOnly, LIB)).toBe(645);
    expect(estimateSeconds(emptyDoc({ name: "x" }), LIB)).toBe(0);
  });
  it("docToMarkdown shows block and item ids, names and archived exercises", () => {
    const md = docToMarkdown(edit(upperA(), { op: "replaceItem", itemId: "i2", exercise: "old-move" }), LIB);
    expect(md).toContain("## Upper A");
    expect(md).toContain("[b1] warmup");
    expect(md).toContain("[i1] wall angels");
    expect(md).toContain("[i2] Old move (archived)");
    expect(md).toContain("[b4] finisher");
    expect(md).toContain("Pull-up x5");
  });
});
