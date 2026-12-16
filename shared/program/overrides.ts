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
import { BLOCK_KINDS, type Block, type BlockKind, kindLabel, summarizeBlock } from "../kinds/registry";
import { emptyDoc, type WorkoutDoc } from "../workout/doc";
import { applyOps, type EditOp } from "../workout/ops";
import { formatTarget, isTimed, TargetSchema } from "../target";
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
    // Neutral on purpose: an authoring mistake (wrong `for`) and a later replaceItem look the same from here.
    if (item.exercise !== o.for) return `written for ${nameOf(lib, o.for)}, but that item is ${nameOf(lib, item.exercise)}`;
    return null;
  }
  const block = doc.blocks.find((b) => b.id === o.blockId);
  if (!block) return `the ${kindLabel(o.for)} block it was written for was removed`;
  if (block.kind !== o.for) return `written for ${kindLabel(o.for)}, but ${blockAt(doc, block)} is ${kindLabel(block.kind)}`;
  return null;
}

/** Field names as a person reads them, in reasons (kind fields) and lines. */
const FIELD_WORDS: Record<string, string> = {
  workSeconds: "work time",
  restSeconds: "rest",
  roundRestSeconds: "round rest",
  intervalSeconds: "interval",
  targetMinutes: "target time",
};
/** Own keys only: a key like "toString" must not find Object.prototype's. */
const word = (key: string): string => (Object.hasOwn(FIELD_WORDS, key) ? FIELD_WORDS[key]! : key);

/**
 * An op's error message in a person's words: item and block ids become exercise names and block positions, kind ids
 * become kind labels, schema paths and field names become plain words ("targets.0.reps: Too small: expected number to
 * be >=1" -> "reps must be at least 1").
 */
function readable(doc: WorkoutDoc, message: string, lib: Library): string {
  const items = new Map(doc.blocks.flatMap((b) => b.items.map((i) => [i.id as string, nameOf(lib, i.exercise)])));
  const blocks = new Map(doc.blocks.map((b, n) => [b.id as string, `Block ${n + 1}`]));
  return message
    .replace(/\bitem (i[1-9]\d*)\b/g, (m, id: string) => (items.has(id) ? items.get(id)! : m))
    .replace(/\b(b[1-9]\d*)\b/g, (m, id: string) => blocks.get(id) ?? m)
    .replace(/\bblocks\.(\d+)(\.[\w.]+)?:/g, (_m, n: string) => `Block ${Number(n) + 1}:`)
    .replace(/\((\w+)\)/g, (m, kind: string) => ((BLOCK_KINDS as readonly string[]).includes(kind) ? `(${kindLabel(kind as BlockKind)})` : m))
    .replace(/\btargets?\.(?:\d+\.)?(?=[a-z])/g, "")
    .replace(/\btargets?\.(\d+)\b/g, (_m, n: string) => `target ${Number(n) + 1}`)
    .replace(/\b(workSeconds|restSeconds|roundRestSeconds|intervalSeconds|targetMinutes)\b/g, (k: string) => word(k))
    .replace(/(\w[\w ]*): Too small: expected (?:number|array) to (?:be|have) >=\s?(\S+)/g, "$1 must be at least $2")
    .replace(/(\w[\w ]*): Invalid input: expected (\w+), received \w+/g, "$1 must be a $2")
    .replace(/(\w[\w ]*): Invalid input\b/g, "$1 is not valid")
    .replace(/(\w[\w ]*): Too big: expected (?:number|array) to (?:be|have) <=\s?(\S+)/g, "$1 must be at most $2");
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

/** Any JSON value as short text; never throws (a hostile object with a bad toString reads as "?"). */
function plain(value: unknown): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return value.map(plain).join(" / ");
  try {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${word(k)} ${plain(v)}`)
      .join(", ");
  } catch {
    return "?";
  }
}

/** "8 reps @ 12kg", "30s"; anything that is not a valid target as its fields ("reps -5"). */
const targetText = (t: unknown): string => {
  const parsed = TargetSchema.safeParse(t);
  if (!parsed.success) return plain(t);
  return isTimed(parsed.data) ? formatTarget(parsed.data) : `${parsed.data.reps} reps${parsed.data.kg === undefined ? "" : ` @ ${parsed.data.kg}kg`}`;
};

/** A prescription patch in words, for a change that has no before/after: "3 sets x 8 reps @ 12kg". Never throws. */
export function prescriptionText(p: Record<string, unknown>): string {
  const parts: string[] = [];
  const { sets, targets, ...rest } = p;
  const chain = Array.isArray(targets) ? targets.map(targetText).join(" / ") : targets === undefined ? null : `targets ${plain(targets)}`;
  if (sets !== undefined && typeof sets === "number" && chain && Array.isArray(targets) && targets.length === 1) parts.push(`${sets} sets x ${chain}`);
  else {
    if (sets !== undefined) parts.push(typeof sets === "number" ? `${sets} sets` : `sets ${plain(sets)}`);
    if (chain) parts.push(chain);
  }
  for (const [key, value] of Object.entries(rest)) {
    if (key === "target") parts.push(targetText(value));
    else if (key === "ladder")
      parts.push(
        value && typeof value === "object" && !Array.isArray(value)
          ? `ladder from ${targetText((value as { top?: unknown }).top)}, step ${plain((value as { step?: unknown }).step)}`
          : "no ladder",
      );
    else parts.push(`${word(key)} ${plain(value)}`);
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

/** A block patch in words: "rest 90s, 4 rounds". Never throws. */
export function patchText(p: Record<string, unknown>): string {
  return (
    Object.entries(p)
      .map(([key, value]) => (key in BLOCK_FIELD_TEXT && typeof value === "number" ? BLOCK_FIELD_TEXT[key as BlockNumberField](value) : `${word(key)} ${plain(value)}`))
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

/** describeLine, total: a stored override with values nobody expected still gets a line instead of breaking a page. */
function describeWith(base: WorkoutDoc, override: Override, r: Applied, lib: Library): string {
  try {
    return describeLine(base, override, r, lib);
  } catch {
    return override.op === "setPrescription" ? `${nameOf(lib, override.for)}: a change that cannot be shown` : `${kindLabel(override.for)} block: a change that cannot be shown`;
  }
}

function describeLine(base: WorkoutDoc, override: Override, r: Applied, lib: Library): string {
  if (override.op === "setPrescription") {
    const head = nameOf(lib, override.for);
    if (!r.ok) return `${head}: would set ${prescriptionText(override.prescription)}`;
    const before = base.blocks.find((b) => b.items.some((i) => i.id === override.itemId))!;
    const after = r.doc.blocks.find((b) => b.id === before.id)!;
    const [from, to] = [itemDetail(before, override.itemId, lib), itemDetail(after, override.itemId, lib)];
    return from === to ? `${head}: ${to} (unchanged)` : `${head}: ${from} -> ${to}`;
  }
  const block = base.blocks.find((b) => b.id === override.blockId);
  // A stale block override is named by the kind it was written for, not the block's kind now.
  const name = !block ? `${kindLabel(override.for)} block` : r.ok ? blockName(base, block) : `${block.title ?? blockAt(base, block)} (${kindLabel(override.for)})`;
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
