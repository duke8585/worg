import { describe, expect, it } from "vitest";
import { chainSummary, fitLadder, inferStep, ladderChain, ladderProblem, ladderValues, MAX_STEPS, topIndex } from "../../shared/ladder";

describe("ladderValues", () => {
  it("drop: top first, then down by the step while > 0", () => {
    expect(ladderValues("drop", 11, 2)).toEqual([11, 9, 7, 5, 3, 1]);
    expect(ladderValues("drop", 10, 3)).toEqual([10, 7, 4, 1]);
    expect(ladderValues("drop", 12, 5)).toEqual([12, 7, 2]);
  });
  it("pyramid: mirrored, always odd, top in the middle", () => {
    expect(ladderValues("pyramid", 11, 2)).toEqual([1, 3, 5, 7, 9, 11, 9, 7, 5, 3, 1]);
    expect(ladderValues("pyramid", 10, 3)).toEqual([1, 4, 7, 10, 7, 4, 1]);
    expect(ladderValues("pyramid", 12, 5)).toEqual([2, 7, 12, 7, 2]);
    for (const [top, step] of [[11, 2], [10, 3], [12, 5], [5, 9], [20, 1]] as const) expect(ladderValues("pyramid", top, step).length % 2).toBe(1);
  });
  it("a step at or above the top gives the top alone", () => {
    expect(ladderValues("drop", 5, 9)).toEqual([5]);
    expect(ladderValues("pyramid", 5, 5)).toEqual([5]);
  });
});

describe("ladderChain", () => {
  it("keeps the unit of the top", () => {
    expect(ladderChain("drop", { top: { seconds: 40 }, step: 15 })).toEqual([{ seconds: 40 }, { seconds: 25 }, { seconds: 10 }]);
  });
  it("kg: a step keeps its kg at the same index, else copies the top's; the top always takes the top's kg", () => {
    const prev = [{ reps: 3, kg: 10 }, { reps: 5 }, { reps: 7, kg: 12 }];
    expect(ladderChain("pyramid", { top: { reps: 5, kg: 20 }, step: 2 }, prev)).toEqual([{ reps: 1, kg: 10 }, { reps: 3, kg: 20 }, { reps: 5, kg: 20 }, { reps: 3, kg: 20 }, { reps: 1, kg: 20 }]);
    expect(ladderChain("drop", { top: { reps: 5 }, step: 2 }, prev)).toEqual([{ reps: 5 }, { reps: 3 }, { reps: 1, kg: 12 }]);
  });
  it("topIndex is first for a drop and the middle for a pyramid", () => {
    expect(topIndex("drop", 6)).toBe(0);
    expect(topIndex("pyramid", 11)).toBe(5);
  });
});

describe("ladder limits and defaults", () => {
  it("ladderProblem: too many steps, or a drop with nothing to drop", () => {
    expect(ladderProblem("pyramid", { top: { reps: 20 }, step: 1 })).toBeNull();
    expect(ladderValues("pyramid", 20, 1)).toHaveLength(39);
    expect(ladderProblem("pyramid", { top: { reps: 21 }, step: 1 })).toMatch(`max ${MAX_STEPS}`);
    expect(ladderProblem("drop", { top: { reps: 3 }, step: 3 })).toMatch(/no drop/);
  });
  it("fitLadder widens the step until it fits and makes a drop possible", () => {
    expect(fitLadder("pyramid", { reps: 50 })).toEqual({ top: { reps: 50 }, step: 3 });
    expect(fitLadder("drop", { reps: 1 })).toEqual({ top: { reps: 2 }, step: 1 });
    expect(fitLadder("drop", { reps: 10, kg: 5 })).toEqual({ top: { reps: 10, kg: 5 }, step: 2 });
  });
  it("inferStep reads the step below the top of a chain without a ladder", () => {
    expect(inferStep("drop", [{ reps: 12 }, { reps: 10 }, { reps: 8 }])).toBe(2);
    expect(inferStep("pyramid", [{ reps: 8 }, { reps: 12 }, { reps: 9 }])).toBe(3);
    expect(inferStep("pyramid", [{ reps: 8 }])).toBe(2);
  });
  it("chainSummary", () => {
    expect(chainSummary("pyramid", ladderChain("pyramid", { top: { reps: 11 }, step: 2 }))).toBe("11 sets, 61 reps");
    expect(chainSummary("drop", ladderChain("drop", { top: { reps: 11 }, step: 2 }))).toBe("1 set with 5 drops");
    expect(chainSummary("pyramid", [{ seconds: 20 }, { seconds: 30 }, { seconds: 20 }])).toBe("3 sets, 70s");
  });
});
