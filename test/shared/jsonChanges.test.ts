import { expect, it } from "vitest";
import { jsonChanges } from "../../src/lib/jsonChanges";

it("shows only changed targets, including added and removed values", () => {
  const before = { items: [{ reps: 10 }, { targets: [{ reps: 8, kg: 8 }, { reps: 0 }] }] };
  const after = { items: [{ reps: 10 }, { targets: [{ reps: 8, kg: 12, seconds: 5 }] }] };
  expect(jsonChanges(before, after)).toEqual([
    { path: "workout.items[1].targets[0].kg", before: 8, after: 12 },
    { path: "workout.items[1].targets[0].seconds", before: undefined, after: 5 },
    { path: "workout.items[1].targets[1]", before: { reps: 0 }, after: undefined },
  ]);
  expect(jsonChanges(before, structuredClone(before))).toEqual([]);
});
