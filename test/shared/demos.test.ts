import { describe, expect, it } from "vitest";
import { BLOCK_KINDS } from "../../shared/kinds/registry";
import { SetsModeSchema } from "../../shared/kinds/sets";
import { compileProgram } from "../../shared/runner/compile";
import { checkPublishable } from "../../shared/workout/doc";
import { DEMO_LIBRARY, DEMOS, demoById, demoDoc, type SetsVariant } from "../../shared/workout/demos";

describe("demos", () => {
  it("every registered kind has a demo", () => {
    for (const kind of BLOCK_KINDS) expect(DEMOS.some((d) => d.kind === kind), kind).toBe(true);
  });
  it("every sets mode and group variant has a demo", () => {
    const variants: SetsVariant[] = [...SetsModeSchema.options, "superset", "giantSet"];
    for (const v of variants) expect(DEMOS.some((d) => d.kind === "sets" && d.variant === v), v).toBe(true);
  });
  it("every demo builds, is publishable, and compiles to segments", () => {
    for (const d of DEMOS) {
      const doc = demoDoc(d);
      expect(doc.blocks.map((b) => b.kind), d.id).toEqual([d.kind]);
      expect(checkPublishable(doc, DEMO_LIBRARY).ok, d.id).toBe(true);
      expect(compileProgram(doc, DEMO_LIBRARY).segments.length, d.id).toBeGreaterThan(0);
    }
  });
  it("a sets demo is the variant it claims", () => {
    for (const d of DEMOS.filter((x) => x.kind === "sets")) {
      const b = demoDoc(d).blocks[0]! as { mode: string; items: unknown[] };
      const expected = d.variant === "superset" ? { mode: "straight", n: 2 } : d.variant === "giantSet" ? { mode: "straight", n: 3 } : { mode: d.variant, n: 1 };
      expect([b.mode, b.items.length], d.id).toEqual([expected.mode, expected.n]);
    }
  });
  it("ids are unique and short clocks keep demos quick", () => {
    expect(new Set(DEMOS.map((d) => d.id)).size).toBe(DEMOS.length);
    expect(demoById("pyramid")?.kind).toBe("sets");
    for (const d of DEMOS) {
      for (const s of compileProgram(demoDoc(d), DEMO_LIBRARY).segments) if (s.clock.type === "countdown" && s.role === "rest") expect(s.clock.seconds, d.id).toBeLessThanOrEqual(15);
    }
  });
});
