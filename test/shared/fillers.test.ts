import { describe, expect, it } from "vitest";
import { type ExerciseId, libraryOf, type MuscleGroup } from "../../shared/exercise";
import { ExerciseFilterSchema, fillOp, randomPick, searchExercises } from "../../shared/fillers";
import { buildDoc } from "../../shared/workout/ops";
import { UPPER_A } from "../../shared/workout/examples";
import { bid, exercise, LIB, seeded } from "./fixtures";

const filter = (f: object = {}) => ExerciseFilterSchema.parse(f);
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("searchExercises", () => {
  it("matches name, muscle group id or label, tag and equipment; every word must match", () => {
    expect(ids(searchExercises(LIB, "push", filter()))).toEqual(["push-up"]);
    expect(ids(searchExercises(LIB, "triceps", filter()))).toEqual(expect.arrayContaining(["db-floor-press", "db-skull-crusher", "push-up"]));
    expect(ids(searchExercises(LIB, "Cardio/HIIT", filter()))).toEqual([]);
    expect(ids(searchExercises(LIB, "bar", filter()))).toEqual(["pull-up"]);
    expect(ids(searchExercises(LIB, "trx", filter()))).toEqual(["trx-face-pull"]);
    expect(ids(searchExercises(LIB, "dumbbell triceps", filter()))).toEqual(["db-floor-press", "db-skull-crusher"]);
  });
  it("ranks name matches first", () => {
    const lib = libraryOf([exercise("row", ["back"], { tags: ["press"] }), exercise("bench-press", ["chest"])]);
    expect(ids(searchExercises(lib, "press", filter()))).toEqual(["bench-press", "row"]);
  });
  it("excludes archived exercises and applies the filter", () => {
    expect(ids(searchExercises(LIB, "old move", filter()))).toEqual([]);
    expect(ids(searchExercises(LIB, "", filter({ groups: ["core"] })))).toEqual(["side-plank"]);
    expect(ids(searchExercises(LIB, "", filter({ equipment: ["TRX"] })))).toEqual(["trx-face-pull"]);
    expect(ids(searchExercises(LIB, "", filter({ intensity: ["warmup"] })))).toEqual(expect.arrayContaining(["wall-angels", "db-halo", "dead-hang"]));
  });
  it("availableEquipment keeps bodyweight moves and those needing only what is there", () => {
    const found = ids(searchExercises(LIB, "", filter({ availableEquipment: ["trx"] })));
    expect(found).toContain("trx-face-pull");
    expect(found).toContain("push-up");
    expect(found).not.toContain("db-halo");
  });
});

describe("randomPick", () => {
  const groups: MuscleGroup[] = ["chest", "back"];
  const lib = libraryOf([
    ...Array.from({ length: 8 }, (_, n) => exercise(`chest-${n}`, ["chest"])),
    exercise("back-0", ["back"]),
    exercise("back-1", ["back"]),
    exercise("back-gone", ["back"], { archivedAt: "2026-01-01T00:00:00.000Z" }),
  ]);
  it("weights equally per selected group, not per exercise", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const picked = randomPick(lib, filter({ groups }), 4, new Set(), seeded(seed));
      expect(picked.filter((id) => id.startsWith("back")), `seed ${seed}`).toHaveLength(2);
    }
  });
  it("never repeats, never picks archived or excluded, and returns fewer when the pool runs out", () => {
    const picked = randomPick(lib, filter({ groups: ["back"] }), 5, new Set(["back-0" as ExerciseId]), seeded(3));
    expect(picked).toEqual(["back-1"]);
    const all = randomPick(lib, filter({ groups }), 10, new Set(), seeded(5));
    expect(new Set(all).size).toBe(10);
  });
  it("is reproducible for a seed", () => {
    expect(randomPick(lib, filter({ groups }), 4, new Set(), seeded(9))).toEqual(randomPick(lib, filter({ groups }), 4, new Set(), seeded(9)));
  });
  it("avoids stacking exercises that share two or more groups", () => {
    const lib2 = libraryOf([
      exercise("squat", ["quads", "glutes"]),
      exercise("lunge", ["quads", "glutes"]),
      exercise("leg-ext", ["quads"]),
    ]);
    for (let seed = 1; seed <= 10; seed++) {
      const picked = randomPick(lib2, filter({ groups: ["quads"] }), 2, new Set(), seeded(seed));
      expect(picked, `seed ${seed}`).toContain("leg-ext");
    }
  });
});

describe("fillOp", () => {
  const doc = (() => {
    const r = buildDoc(UPPER_A, LIB);
    if (!r.ok) throw new Error(r.error.message);
    return r.doc;
  })();
  it("random: one addItems op avoiding exercises already in the workout", () => {
    const op = fillOp(doc, bid("b1"), { mode: "random", filter: filter({ groups: ["chest", "triceps", "core"] }), count: 1 }, LIB, seeded(1));
    expect(op).toEqual({ op: "addItems", blockId: "b1", exercises: ["side-plank"] });
  });
  it("random: falls back to workout-level repeats but never repeats within the block", () => {
    const op = fillOp(doc, bid("b1"), { mode: "random", filter: filter({ groups: ["chest"] }), count: 5 }, LIB, seeded(2));
    if ("error" in op) throw new Error(op.error);
    if (op.op !== "addItems") throw new Error(op.op);
    expect([...op.exercises].sort()).toEqual(["db-floor-press", "push-up"]);
  });
  it("search: top matches not already in the workout", () => {
    expect(fillOp(doc, bid("b4"), { mode: "search", query: "plank", filter: filter(), count: 3 }, LIB, seeded(1))).toEqual({
      op: "addItems",
      blockId: "b4",
      exercises: ["side-plank"],
    });
  });
  it("no match -> error echoing the request; unknown block -> error", () => {
    expect(fillOp(doc, bid("b1"), { mode: "search", query: "zzz", filter: filter(), count: 3 }, LIB, seeded(1))).toEqual({ error: expect.stringContaining("zzz") });
    expect(fillOp(doc, bid("b9"), { mode: "search", query: "push", filter: filter(), count: 3 }, LIB, seeded(1))).toEqual({ error: expect.stringContaining("b9") });
  });
});
