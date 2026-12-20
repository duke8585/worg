import { describe, expect, it } from "vitest";
import { BLOCK_KINDS, blockFacets } from "../../shared/kinds/registry";
import { SetsModeSchema } from "../../shared/kinds/sets";
import { compileTimeline, DEFAULT_READY_SECONDS } from "../../shared/runner/compile";
import { checkPublishable } from "../../shared/workout/doc";
import { DEMO_LIBRARY, DEMOS, demoById, demoDoc } from "../../shared/workout/demos";

const built = DEMOS.map((d) => ({ id: d.id, block: demoDoc(d).blocks[0]! }));

describe("demos", () => {
  it("every registered kind has a demo", () => {
    for (const kind of BLOCK_KINDS) expect(built.some((d) => d.block.kind === kind), kind).toBe(true);
  });
  it("shows rotating and shared EMOM intervals on identical clocks", () => {
    const intervals = (id: string) => compileTimeline(demoDoc(demoById(id)!), DEMO_LIBRARY, 0).segments;
    const rotating = intervals("emom");
    const together = intervals("emom-all");
    expect(together.map((s) => s.clock)).toEqual(rotating.map((s) => s.clock));
    expect(rotating.map((s) => s.lines.map((l) => l.exercise))).toEqual([["exercise-a"], ["exercise-b"], ["exercise-a"], ["exercise-b"]]);
    expect(together.map((s) => s.lines.map((l) => l.exercise))).toEqual(Array(4).fill(["exercise-a", "exercise-b"]));
  });
  it("every sets mode and group variant has a demo", () => {
    for (const facet of [...SetsModeSchema.options, "superset", "giant set"]) {
      expect(built.some((d) => d.block.kind === "sets" && blockFacets(d.block).includes(facet)), facet).toBe(true);
    }
  });
  it("every demo is one block that builds, is publishable, and compiles to segments", () => {
    for (const d of DEMOS) {
      const doc = demoDoc(d);
      expect(doc.blocks, d.id).toHaveLength(1);
      expect(checkPublishable(doc, DEMO_LIBRARY).ok, d.id).toBe(true);
      expect(compileTimeline(doc, DEMO_LIBRARY, DEFAULT_READY_SECONDS).segments.length, d.id).toBeGreaterThan(0);
    }
  });
  it("ids are unique and short clocks keep demos quick", () => {
    expect(new Set(DEMOS.map((d) => d.id)).size).toBe(DEMOS.length);
    expect(demoById("pyramid")?.glossary).toBe("pyramid");
    for (const d of DEMOS) {
      for (const s of compileTimeline(demoDoc(d), DEMO_LIBRARY, DEFAULT_READY_SECONDS).segments) if (s.clock.type === "countdown" && s.role === "rest") expect(s.clock.seconds, d.id).toBeLessThanOrEqual(15);
    }
  });
});
