/**
 * The ladder: how a pyramid or a drop set is calculated from a top value and a step. The ONE place the chain is
 * computed, used by the sets kind (setPrescription, mode switches, MCP) and by the builder (bars, "differs" stripes),
 * so a ladder set over MCP gives exactly the builder's chain.
 *
 *   drop     top first, then top - step, top - 2*step, ... while > 0   top 11 step 2 -> 11 9 7 5 3 1
 *   pyramid  the same chain mirrored, top in the middle (always odd)    top 11 step 2 -> 1 3 5 7 9 11 9 7 5 3 1
 *
 * The ladder runs on the unit of the top target (reps, or seconds). Weight is never calculated: each step keeps the kg
 * it had at the same index, else copies the top's kg (or none). The top step always takes the top's kg.
 */
import { z } from "zod";
import { amountOf, isTimed, type Target, TargetSchema, withAmount } from "./target";

export type LadderMode = "pyramid" | "drop";

export const LadderSchema = z.object({ top: TargetSchema, step: z.number().int().min(1).max(3600) }).strict();
export type Ladder = z.infer<typeof LadderSchema>;

/** Longest chain a ladder may produce (a pyramid of top 20 step 1 is 39 steps). Also the targets cap of a sets item. */
export const MAX_STEPS = 40;

/** The amounts alone. Never empty for top >= 1. */
export function ladderValues(mode: LadderMode, top: number, step: number): number[] {
  const down: number[] = [];
  for (let v = top; v > 0; v -= step) down.push(v);
  return mode === "drop" ? down : [...down.slice(1).reverse(), ...down];
}

/** Index of the top step in a chain of `length`: first for a drop, middle for a pyramid. */
export const topIndex = (mode: LadderMode, length: number): number => (mode === "drop" ? 0 : Math.floor(length / 2));

/** The chain as targets. `prev` (the item's current targets) only supplies per-step kg by index. */
export function ladderChain(mode: LadderMode, ladder: Ladder, prev: readonly Target[] = []): Target[] {
  const values = ladderValues(mode, amountOf(ladder.top), ladder.step);
  const top = topIndex(mode, values.length);
  return values.map((v, k) => withAmount(ladder.top, v, k === top ? ladder.top.kg : (prev[k]?.kg ?? ladder.top.kg)));
}

/** Why a ladder can't be used for `mode`, or null. Drop needs a chain of at least two steps. */
export function ladderProblem(mode: LadderMode, ladder: Ladder): string | null {
  const n = ladderValues(mode, amountOf(ladder.top), ladder.step).length;
  if (n > MAX_STEPS) return `top ${amountOf(ladder.top)} step ${ladder.step} gives ${n} steps (max ${MAX_STEPS}); use a bigger step`;
  if (mode === "drop" && n < 2) return `top ${amountOf(ladder.top)} step ${ladder.step} gives no drop; use a step smaller than the top`;
  return null;
}

/**
 * Which step of a chain is its top, the same everywhere (builder bars, runner, help page): the ladder's top index when
 * the chain has a ladder, else the largest step.
 */
export const chainTop = (mode: LadderMode, targets: readonly Target[], hasLadder: boolean): number =>
  hasLadder ? topIndex(mode, targets.length) : targets.indexOf(maxTarget(targets));

/** The largest target (first if tied): the top of a chain that has no ladder (hand-written or from schema v1). */
export const maxTarget = (targets: readonly Target[]): Target => targets.reduce((best, t) => (amountOf(t) > amountOf(best) ? t : best));

/** Default step when a ladder is derived from one target (mode switch): 2 reps, or 10 seconds. */
export const defaultStep = (t: Target): number => (isTimed(t) ? 10 : 2);

/**
 * A valid ladder for `mode` starting from one target: `step` (default `defaultStep`) is raised until the chain fits
 * MAX_STEPS, and a top too small for a drop is raised to 2 (step 1).
 */
export function fitLadder(mode: LadderMode, top: Target, step = defaultStep(top)): Ladder {
  let t = top;
  let s = step;
  if (mode === "drop" && amountOf(t) < 2) t = withAmount(t, 2, t.kg);
  if (mode === "drop" && s >= amountOf(t)) s = Math.max(1, amountOf(t) - 1);
  while (ladderProblem(mode, { top: t, step: s }) !== null) s++;
  return { top: t, step: s };
}

/** A best guess at the step of a chain without a ladder, for display only (the builder's Step field). */
export function inferStep(mode: LadderMode, targets: readonly Target[]): number {
  const at = mode === "drop" ? 0 : targets.indexOf(maxTarget(targets));
  const next = targets[at + 1];
  const diff = next === undefined ? 0 : amountOf(targets[at]!) - amountOf(next);
  return diff > 0 ? diff : defaultStep(targets[0]!);
}

/** "11 sets, 61 reps" (pyramid) or "1 set with 5 drops" (drop). Totals only when every step has the same unit. */
export function chainSummary(mode: LadderMode, targets: readonly Target[]): string {
  if (mode === "drop") {
    const drops = targets.length - 1;
    return `1 set with ${drops} ${drops === 1 ? "drop" : "drops"}`;
  }
  const n = targets.length;
  const sets = `${n} ${n === 1 ? "set" : "sets"}`;
  if (targets.every(isTimed)) return `${sets}, ${targets.reduce((s, t) => s + t.seconds, 0)}s`;
  if (targets.every((t) => !isTimed(t))) return `${sets}, ${targets.reduce((s, t) => s + amountOf(t), 0)} reps`;
  return sets;
}
