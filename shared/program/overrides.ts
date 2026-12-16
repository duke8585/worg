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
import { emptyDoc, type WorkoutDoc } from "../workout/doc";
import { applyOps, type EditOp } from "../workout/ops";
import { formatTarget, TargetSchema } from "../target";
import type { BlockNumberField, Override } from "./doc";
import type { SkipReason } from "./progress";

export type OverrideResult =
  /** `describe`: the change in words against the doc it was applied to ("Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg"). */
  | { override: Override; ok: true; describe: string }
  | { override: Override; ok: false; reason: string; describe: string };

const nameOf = (lib: Library, id: ExerciseId): string => lib.get(id)?.name ?? id;

/** The EditOp an override runs, without its guard. */
function editOp(o: Override): EditOp {
  return o.op === "setPrescription" ? { op: "setPrescription", itemId: o.itemId, prescription: o.prescription } : { op: "updateBlock", blockId: o.blockId, patch: o.patch };
}

/** "Block 2": a block by its position, as the working lines name it. */
const blockAt = (doc: WorkoutDoc, block: Block): string => `Block ${doc.blocks.indexOf(block) + 1}`;

/**
 * Why the override cannot apply to `doc` before running it, or null. Reasons name exercises and block positions, never
 * internal ids: a person reads them.
 */
function guardProblem(doc: WorkoutDoc, o: Override, lib: Library): string | null {
  if (o.op === "setPrescription") {
    const item = doc.blocks.flatMap((b) => b.items).find((i) => i.id === o.itemId);
    if (!item) {
      const still = doc.blocks.some((b) => b.items.some((i) => i.exercise === o.for));
      return still
        ? `the ${nameOf(lib, o.for)} it was written for was removed (another ${nameOf(lib, o.for)} in this workout is a different entry)`
        : `${nameOf(lib, o.for)} was removed from this workout`;
    }
    if (item.exercise !== o.for) return `${nameOf(lib, o.for)} was replaced by ${nameOf(lib, item.exercise)}`;
    return null;
  }
  const block = doc.blocks.find((b) => b.id === o.blockId);
  if (!block) return `the ${kindLabel(o.for)} block it was written for was removed`;
  if (block.kind !== o.for) return `${blockAt(doc, block)} is now ${kindLabel(block.kind)}, not ${kindLabel(o.for)}`;
  return null;
}

/** An op's error message with item and block ids replaced by exercise names and block positions. */
function readable(doc: WorkoutDoc, message: string, lib: Library): string {
  const items = new Map(doc.blocks.flatMap((b) => b.items.map((i) => [i.id as string, nameOf(lib, i.exercise)])));
  const blocks = new Map(doc.blocks.map((b, n) => [b.id as string, `Block ${n + 1}`]));
  return message.replace(/\bitem (i[1-9]\d*)\b/g, (m, id: string) => (items.has(id) ? items.get(id)! : m)).replace(/\b(b[1-9]\d*)\b/g, (m, id: string) => blocks.get(id) ?? m);
}

type Applied = { ok: true; doc: WorkoutDoc } | { ok: false; reason: string };

/** Apply one override, or say why not. Never throws. */
function applyOne(doc: WorkoutDoc, o: Override, lib: Library): Applied {
  const problem = guardProblem(doc, o, lib);
  if (problem) return { ok: false, reason: problem };
  try {
    const r = applyOps(doc, [editOp(o)], lib);
    return r.ok ? { ok: true, doc: r.doc } : { ok: false, reason: readable(doc, r.error.message, lib) };
  } catch (e) {
    return { ok: false, reason: readable(doc, e instanceof Error ? e.message : String(e), lib) };
  }
}

/**
 * Replay `overrides` in order on `doc`, each run once. A failing one is recorded and skipped; the doc stays as it was
 * before it. Each `describe` is against the doc before that override, so a second change to one item reads from the first.
 */
export function applyOverrides(doc: WorkoutDoc, overrides: readonly Override[], lib: Library): { doc: WorkoutDoc; results: OverrideResult[] } {
  let current = doc;
  const results: OverrideResult[] = [];
  for (const override of overrides) {
    const r = applyOne(current, override, lib);
    const describe = describeWith(current, override, r, lib);
    if (r.ok) {
      current = r.doc;
      results.push({ override, ok: true, describe });
    } else results.push({ override, ok: false, reason: r.reason, describe });
  }
  return { doc: current, results };
}

/** "Block 2 (Sets)" or the block's title: how a block reads in an override line. */
function blockName(doc: WorkoutDoc, block: Block): string {
  return block.title ? `${block.title} (${kindLabel(block.kind)})` : `${blockAt(doc, block)} (${kindLabel(block.kind)})`;
}

/** The item's summary line without the exercise label in front ("3 x 8 @ 8kg"). */
function itemDetail(block: Block, itemId: string, lib: Library): string | null {
  const at = block.items.findIndex((i) => i.id === itemId);
  if (at < 0) return null;
  const line = summarizeBlock(block, lib)[1 + at] ?? "";
  const label = exerciseLabel(lib, block.items[at]!.exercise);
  return line.startsWith(label) ? line.slice(label.length).trim() : line;
}

const targetText = (t: unknown): string => {
  const parsed = TargetSchema.safeParse(t);
  return parsed.success ? formatTarget(parsed.data) : JSON.stringify(t);
};

/** A prescription patch in words, for a change that has no before/after: "3 sets, 8 @ 12kg". */
export function prescriptionText(p: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(p)) {
    if (key === "sets") parts.push(`${String(value)} sets`);
    else if (key === "targets" && Array.isArray(value)) parts.push(value.map(targetText).join(" / "));
    else if (key === "target") parts.push(targetText(value));
    else if (key === "ladder")
      parts.push(
        value && typeof value === "object" && "top" in value ? `ladder from ${targetText((value as { top: unknown }).top)}, step ${String((value as { step?: unknown }).step)}` : "no ladder",
      );
    else parts.push(`${key} ${JSON.stringify(value)}`);
  }
  return parts.join(", ") || "nothing";
}

const BLOCK_FIELD_TEXT: Record<BlockNumberField, (v: number) => string> = {
  rounds: (v) => `${v} rounds`,
  restSeconds: (v) => `rest ${v}s`,
  roundRestSeconds: (v) => `round rest ${v}s`,
  minutes: (v) => `${v} min`,
  workSeconds: (v) => `work ${v}s`,
  intervalSeconds: (v) => `every ${v}s`,
  targetMinutes: (v) => `target ${v} min`,
};

/** A block patch in words: "rest 90s, 4 rounds". */
export function patchText(p: Record<string, unknown>): string {
  return (
    Object.entries(p)
      .map(([key, value]) => (key in BLOCK_FIELD_TEXT && typeof value === "number" ? BLOCK_FIELD_TEXT[key as BlockNumberField](value) : `${key} ${JSON.stringify(value)}`))
      .join(", ") || "nothing"
  );
}

/**
 * A human line for one override against `base` (the doc it would apply to): "Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @
 * 12kg", "Block 2 (Sets): rest 60s -> rest 90s". When it cannot apply, what it would set: "Jefferson curl: would set
 * 8 @ 12kg".
 */
export function describeOverride(base: WorkoutDoc, override: Override, lib: Library): string {
  return describeWith(base, override, applyOne(base, override, lib), lib);
}

function describeWith(base: WorkoutDoc, override: Override, r: Applied, lib: Library): string {
  if (override.op === "setPrescription") {
    const head = nameOf(lib, override.for);
    if (!r.ok) return `${head}: would set ${prescriptionText(override.prescription)}`;
    const before = base.blocks.find((b) => b.items.some((i) => i.id === override.itemId))!;
    const after = r.doc.blocks.find((b) => b.id === before.id)!;
    const [from, to] = [itemDetail(before, override.itemId, lib), itemDetail(after, override.itemId, lib)];
    return from === to ? `${head}: ${to} (unchanged)` : `${head}: ${from} -> ${to}`;
  }
  const block = base.blocks.find((b) => b.id === override.blockId);
  const name = block ? blockName(base, block) : `${kindLabel(override.for)} block`;
  if (!r.ok || !block) return `${name}: would set ${patchText(override.patch)}`;
  const after = r.doc.blocks.find((b) => b.id === block.id)!;
  const [from, to] = [summarizeBlock(block, lib)[0], summarizeBlock(after, lib)[0]];
  return from === to ? `${name}: ${patchText(override.patch)} (unchanged)` : `${name}: ${from} -> ${to}`;
}

/** Why a slot's overrides cannot be checked at all: its workout cannot be run (progress.ts skipReason). */
export const unavailableReason = (why: SkipReason): string =>
  why === "archived" ? "the workout is archived" : why === "not published" ? "the workout has no published version" : "the workout does not exist";

/** Every override as not applied for one reason (the workout is archived, unpublished), each still described in words. */
export function notApplied(overrides: readonly Override[], reason: string, lib: Library): OverrideResult[] {
  const none = emptyDoc({ name: "none" });
  return overrides.map((override) => ({ override, ok: false, reason, describe: describeOverride(none, override, lib) }));
}
