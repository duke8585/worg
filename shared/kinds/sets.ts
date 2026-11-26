/**
 * `sets`: sets x targets with a rest timer. All items of one block form one group that cycles
 * A / AB / ABC (1 item = straight, 2 = superset, 3+ = giant set). Exercises done separately are
 * separate blocks.
 *
 * Mode (decisions.md: a toggle on sets, not separate kinds):
 *   straight  every set uses the item's single target          targets.length === 1
 *   pyramid   set i uses targets[i]                            targets.length === sets
 *   drop      every set runs the whole targets chain, no rest  targets.length >= 2
 *
 * Items in one block may have different `sets` counts (side-plank 3 x 30s with floor press 4 x 8):
 * round r includes only items with sets > r.
 */
import { z } from "zod";
import { exerciseLabel, type Library } from "../exercise";
import { countdownCues, isLeftRight, lineOf, type Segment } from "../runner/program";
import { formatTarget, isTimed, type Target, TargetSchema } from "../target";
import { type BlockOf, defineKind } from "./kind";

export const SetsModeSchema = z.enum(["straight", "pyramid", "drop"]);
export type SetsMode = z.infer<typeof SetsModeSchema>;

const fields = {
  mode: SetsModeSchema,
  restSeconds: z.number().int().min(0).max(600),
};
const prescription = {
  sets: z.number().int().min(1).max(20),
  targets: z.array(TargetSchema).min(1).max(20),
};
type SetsBlock = BlockOf<"sets", typeof fields, typeof prescription>;
type Prescription = { sets: number; targets: Target[] };

const MODE_DEFAULT: Record<SetsMode, () => Prescription> = {
  straight: () => ({ sets: 3, targets: [{ reps: 10 }] }),
  pyramid: () => ({ sets: 3, targets: [{ reps: 12 }, { reps: 10 }, { reps: 8 }] }),
  drop: () => ({ sets: 3, targets: [{ reps: 12 }, { reps: 10 }, { reps: 8 }] }),
};
const PRESET_MODE: Record<string, SetsMode> = { drop: "drop", pyramid: "pyramid" };

/** The length rule of each mode (table in the header). */
const TARGETS_RULE: Record<SetsMode, { ok: (p: Prescription) => boolean; needs: string }> = {
  straight: { ok: (p) => p.targets.length === 1, needs: "exactly one target" },
  pyramid: { ok: (p) => p.targets.length === p.sets, needs: "one target per set" },
  drop: { ok: (p) => p.targets.length >= 2, needs: "a chain of at least two targets" },
};

/** A starting point to edit, not a recommendation: two fewer reps at 80% of the load (rounded to 0.5 kg). */
function lighter(t: Target): Target {
  const kg = t.kg === undefined ? {} : { kg: Math.max(0.5, Math.round(t.kg * 0.8 * 2) / 2) };
  return isTimed(t) ? { seconds: t.seconds, ...kg } : { reps: Math.max(1, t.reps - 2), ...kg };
}

/** The one place in the app that converts between modes; the builder toggle and MCP updateBlock({mode}) both land here. */
function reshape(p: Prescription, to: SetsMode): Prescription {
  const first = p.targets[0]!;
  if (TARGETS_RULE[to].ok(p)) return p;
  if (to === "straight") return { ...p, targets: [first] };
  if (to === "pyramid") return { ...p, targets: Array.from({ length: p.sets }, () => first) };
  return { ...p, targets: [first, lighter(first)] };
}

export const sets = defineKind({
  kind: "sets",
  label: "Sets",
  docs: [
    "`sets`: sets x reps/seconds with a rest timer. All items in the block are done as one group per set (2 items = superset).",
    "Fields: `mode` straight|pyramid|drop, `restSeconds` (after each round of the group).",
    "Item: `sets` (count), `targets` (list of {reps}|{seconds}, optional kg). straight: 1 target. pyramid: one target per set. drop: the chain done back to back each set.",
    'Example: {"kind":"sets","mode":"drop","restSeconds":60,"items":[{"exercise":"db-skull-crusher","sets":3,"targets":[{"reps":12,"kg":10},{"reps":10,"kg":8},{"reps":8,"kg":6}]}]}',
  ].join("\n"),
  palette: [
    { preset: "straight", label: "Sets", blurb: "e.g. 4 x 8, rest 90s" },
    { preset: "superset", label: "Superset", blurb: "two exercises alternated per set" },
    { preset: "drop", label: "Drop set", blurb: "reduce the weight without rest" },
    { preset: "pyramid", label: "Pyramid", blurb: "a different target each set" },
  ],
  fields,
  prescription,
  refine: (block) =>
    block.items.flatMap((i) => {
      const rule = TARGETS_RULE[block.mode];
      return rule.ok(i) ? [] : [`item ${i.id}: ${block.mode} needs ${rule.needs} (${i.sets} sets, ${i.targets.length} targets)`];
    }),
  create({ id, preset, title, items }) {
    const mode = (preset && PRESET_MODE[preset]) || "straight";
    return { id, kind: "sets", ...(title === undefined ? {} : { title }), mode, restSeconds: 90, items: items.map((i) => ({ ...i, ...MODE_DEFAULT[mode]() })) };
  },
  newItem(block) {
    const last = block.items.at(-1);
    return last ? structuredClone({ sets: last.sets, targets: last.targets }) : MODE_DEFAULT[block.mode]();
  },
  applyPatch(block, patch) {
    const next = { ...block, ...patch };
    if (patch.mode === undefined || patch.mode === block.mode) return next;
    const mode = patch.mode;
    return { ...next, items: block.items.map((i) => ({ ...i, ...reshape(i, mode) })) };
  },
  publishProblems: (block) => (block.items.length === 0 ? ["add at least one exercise"] : []),
  compile: (block, lib) => compileSets(block, lib),
  estimateSeconds(block) {
    const all = block.items.flatMap((i) => i.targets);
    if (all.length === 0 || !all.every(isTimed)) return null;
    let total = 0;
    const rounds = Math.max(...block.items.map((i) => i.sets));
    for (let r = 0; r < rounds; r++) {
      for (const i of block.items.filter((x) => x.sets > r)) for (const t of targetsInSet(block.mode, i, r)) total += isTimed(t) ? t.seconds : 0;
      if (r < rounds - 1) total += block.restSeconds;
    }
    return total;
  },
  summarize(block, lib) {
    const group = block.items.length === 2 ? "superset, " : block.items.length > 2 ? "giant set, " : "";
    const mode = block.mode === "straight" ? "" : `${block.mode}, `;
    return [`${group}${mode}rest ${block.restSeconds}s`, ...block.items.map((i) => `${exerciseLabel(lib, i.exercise)} ${describe(block.mode, i)}`)];
  },
  variant: (block) => block.mode,
});

const LETTERS = "ABCDEFGHIJKLMNOPQRST";

/** What one set of an item runs: straight the single target, pyramid target r, drop the whole chain. */
const targetsInSet = (mode: SetsMode, i: Prescription, r: number): Target[] =>
  mode === "pyramid" ? [i.targets[r]!] : mode === "drop" ? i.targets : [i.targets[0]!];

function describe(mode: SetsMode, i: Prescription): string {
  if (mode === "pyramid") return i.targets.map(formatTarget).join(" / ");
  if (mode === "drop") return `${i.sets} x ${i.targets.map(formatTarget).join(" -> ")}`;
  return `${i.sets} x ${formatTarget(i.targets[0]!)}`;
}

function compileSets(block: SetsBlock, lib: Library): Segment[] {
  if (block.items.length === 0) return [];
  const out: Segment[] = [];
  const rounds = Math.max(...block.items.map((i) => i.sets));
  const lettered = block.items.length > 1;
  for (let r = 0; r < rounds; r++) {
    for (const [n, item] of block.items.entries()) {
      if (item.sets <= r) continue;
      const base = { blockId: block.id, role: "work" as const, heading: `Set ${r + 1}/${rounds}${lettered ? ` · ${LETTERS[n]}` : ""}` };
      if (block.mode === "drop") {
        // A drop chain runs back to back with no clock of its own: the user taps when the last step is done.
        out.push({ ...base, lines: [lineOf(lib, item.exercise, { target: item.targets[0]!, drops: item.targets })], clock: { type: "none" }, end: "tap", cues: [] });
        continue;
      }
      const target = targetsInSet(block.mode, item, r)[0]!;
      const line = lineOf(lib, item.exercise, { target });
      out.push(
        isTimed(target)
          ? { ...base, lines: [line], clock: { type: "countdown", seconds: target.seconds }, start: "auto", end: "clock", cues: countdownCues(target.seconds, isLeftRight(lib, item.exercise)) }
          : { ...base, lines: [line], clock: { type: "none" }, end: "tap", cues: [] },
      );
    }
    if (r < rounds - 1 && block.restSeconds > 0) {
      out.push({ blockId: block.id, role: "rest", heading: "Rest", lines: [], clock: { type: "countdown", seconds: block.restSeconds }, start: "tap", end: "clock", cues: countdownCues(block.restSeconds, false) });
    }
  }
  return out;
}
