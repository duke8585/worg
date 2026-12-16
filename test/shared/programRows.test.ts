import { expect, it } from "vitest";
import { applyProgramOps, buildProgramDoc } from "../../shared/program/ops";
import { programDrop, programRows } from "../../src/builder/programRows";

const known = new Set(["a", "b", "c", "d"]);
const plan = buildProgramDoc({
  name: "Plan", mode: "once", slots: [...known],
  sections: [{ at: 0, title: "Week 1" }, { at: 2, title: "Week 2", note: "Easy" }],
}, known);
if (!plan.ok) throw Error(plan.error.message);
const doc = plan.doc;
const rows = programRows(doc);
function drop(id: string, index: number) {
  const ops = programDrop(rows, id, index);
  if (!ops) throw Error("Invalid drop");
  const result = applyProgramOps(doc, ops, known);
  if (!result.ok) throw Error(result.error.message);
  return result.doc;
}

it("distinguishes drops immediately above and below the same divider", () => {
  const above = drop("s4", 3);
  const below = drop("s4", 4);
  expect(above.slots).toEqual(below.slots);
  expect(above.sections?.[1]?.from).toBe("s3");
  expect(below.sections?.[1]?.from).toBe("s4");
  expect(drop("s2", 3).sections?.[1]?.from).toBe("s2");
  expect(drop("s3", 3).sections?.[1]?.from).toBe("s4");
});

it("moves just the divider with its note and rejects empty weeks", () => {
  const moved = drop("sec:s3", 2);
  expect(moved.slots).toEqual(doc.slots);
  expect(moved.sections?.[1]).toEqual({ title: "Week 2", from: "s2", note: "Easy" });
  expect(programDrop(rows, "sec:s3", 1)).toBeNull();
  expect(programDrop(rows, "sec:s3", 5)).toBeNull();
});
