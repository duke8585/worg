import { expect, it } from "vitest";
import { jsonChanges } from "../../src/lib/jsonChanges";

it("reconstructs both documents with independent line numbers across folds", () => {
  const before = { items: Array.from({ length: 10 }, (_, i) => ({ reps: i })) };
  const after = structuredClone(before);
  after.items.splice(3, 1, { reps: 20 }, { reps: 25 });
  const { groups } = jsonChanges(before, after);
  expect(groups.some(g => g.folded)).toBe(true);
  for (const side of ["old", "next"] as const) {
    const lines = groups.flatMap(g => g.lines).filter(line => line[side]);
    expect(lines.map(line => line[side])).toEqual(lines.map((_, i) => i + 1));
    expect(lines.map(line => line.text).join("\n")).toBe(JSON.stringify(side === "old" ? before : after, null, 2));
  }
  expect(jsonChanges(before, before).groups.map(g => g.folded)).toEqual([false]);
});
