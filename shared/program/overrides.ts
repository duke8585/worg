/**
 * Slot overrides (doc.ts OverrideSchema) replayed on a workout: "week 2: Jefferson curl 12 kg, burpees untouched"
 * without copying the workout. Pure; the runner, the program page and MCP call the same functions.
 *
 * Each override is the workout's own EditOp (shared/workout/ops.ts applyOps) behind a guard: the item still holds the
 * exercise it was written for, the block still has the kind. A failed guard or op skips that override with a reason and
 * keeps the doc as it was before it; the others still apply. There is no fallback to an older workout revision: the slot
 * runs the CURRENT published workout minus the broken override (decisions.md "Programs", plans).
 */
import { type ExerciseId, exerciseLabel, type Library } from "../exercise";
import { type Block, kindLabel, summarizeBlock } from "../kinds/registry";
import type { WorkoutDoc } from "../workout/doc";
import { applyOps, type EditOp } from "../workout/ops";
import type { Override } from "./doc";

export type OverrideResult =
  /** `describe`: the change in words against the doc it was applied to ("Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg"). */
  | { override: Override; ok: true; describe: string }
  | { override: Override; ok: false; reason: string; describe: string };

const nameOf = (lib: Library, id: ExerciseId): string => lib.get(id)?.name ?? id;

/** The EditOp an override runs, without its guard. */
function editOp(o: Override): EditOp {
  return o.op === "setPrescription" ? { op: "setPrescription", itemId: o.itemId, prescription: o.prescription } : { op: "updateBlock", blockId: o.blockId, patch: o.patch };
}

/** Why the override cannot apply to `doc` before running it, or null. */
function guardProblem(doc: WorkoutDoc, o: Override, lib: Library): string | null {
  if (o.op === "setPrescription") {
    const item = doc.blocks.flatMap((b) => b.items).find((i) => i.id === o.itemId);
    if (!item) return `${nameOf(lib, o.for)} is no longer in this workout (item ${o.itemId} is gone)`;
    if (item.exercise !== o.for) return `item ${o.itemId} is now ${nameOf(lib, item.exercise)}, not ${nameOf(lib, o.for)}`;
    return null;
  }
  const block = doc.blocks.find((b) => b.id === o.blockId);
  if (!block) return `block ${o.blockId} is no longer in this workout`;
  if (block.kind !== o.for) return `block ${o.blockId} is no longer ${kindLabel(o.for)} (now ${kindLabel(block.kind)})`;
  return null;
}

/** Apply one override, or say why not. Never throws. */
function applyOne(doc: WorkoutDoc, o: Override, lib: Library): { ok: true; doc: WorkoutDoc } | { ok: false; reason: string } {
  const problem = guardProblem(doc, o, lib);
  if (problem) return { ok: false, reason: problem };
  try {
    const r = applyOps(doc, [editOp(o)], lib);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, reason: r.error.message };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Replay `overrides` in order on `doc`. A failing one is recorded and skipped; the doc stays as it was before it. */
export function applyOverrides(doc: WorkoutDoc, overrides: readonly Override[], lib: Library): { doc: WorkoutDoc; results: OverrideResult[] } {
  let current = doc;
  const results: OverrideResult[] = [];
  for (const override of overrides) {
    const describe = describeOverride(current, override, lib);
    const r = applyOne(current, override, lib);
    if (r.ok) {
      current = r.doc;
      results.push({ override, ok: true, describe });
    } else results.push({ override, ok: false, reason: r.reason, describe });
  }
  return { doc: current, results };
}

/** "Block 2 (Sets)" or the block's title: how a block reads in an override line. */
function blockName(doc: WorkoutDoc, block: Block): string {
  const n = doc.blocks.indexOf(block) + 1;
  return block.title ? `${block.title} (${kindLabel(block.kind)})` : `Block ${n} (${kindLabel(block.kind)})`;
}

/** The item's summary line without the exercise label in front ("3 x 8 @ 8kg"). */
function itemDetail(block: Block, itemId: string, lib: Library): string | null {
  const at = block.items.findIndex((i) => i.id === itemId);
  if (at < 0) return null;
  const line = summarizeBlock(block, lib)[1 + at] ?? "";
  const label = exerciseLabel(lib, block.items[at]!.exercise);
  return line.startsWith(label) ? line.slice(label.length).trim() : line;
}

const raw = (value: unknown): string => JSON.stringify(value);

/**
 * A human line for one override against `base` (the doc it would apply to): "Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @
 * 12kg", "Block 2 (Sets): rest 60s -> rest 90s". When it cannot apply, the raw change with what it was written for.
 */
export function describeOverride(base: WorkoutDoc, override: Override, lib: Library): string {
  const r = applyOne(base, override, lib);
  if (override.op === "setPrescription") {
    const head = nameOf(lib, override.for);
    if (!r.ok) return `${head}: ${raw(override.prescription)}`;
    const before = base.blocks.find((b) => b.items.some((i) => i.id === override.itemId))!;
    const after = r.doc.blocks.find((b) => b.id === before.id)!;
    const [from, to] = [itemDetail(before, override.itemId, lib), itemDetail(after, override.itemId, lib)];
    return from === to ? `${head}: ${to} (unchanged)` : `${head}: ${from} -> ${to}`;
  }
  const block = base.blocks.find((b) => b.id === override.blockId);
  if (!r.ok || !block) return `Block ${override.blockId} (${kindLabel(override.for)}): ${raw(override.patch)}`;
  const after = r.doc.blocks.find((b) => b.id === block.id)!;
  const [from, to] = [summarizeBlock(block, lib)[0], summarizeBlock(after, lib)[0]];
  return from === to ? `${blockName(base, block)}: ${raw(override.patch)}` : `${blockName(base, block)}: ${from} -> ${to}`;
}
