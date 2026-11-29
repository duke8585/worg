/**
 * `sets`: Rounds > Sets > Reps, with rest timers. All items of one block are done in turn (1 item = straight,
 * 2 = superset, 3+ = giant set); an item with fewer sets (or a shorter chain) drops out of the later ones. Exercises
 * done separately are separate blocks.
 *
 * Mode (decisions.md: a toggle on sets, not separate kinds; schema v2 ladder model, rationale.md item 55):
 *   straight  `sets` x the single target, restSeconds between sets. No rounds (rounds 1).
 *   pyramid   each target is one set (sets = targets.length), restSeconds between sets, the pyramid repeats `rounds` times.
 *   drop      the whole targets chain is ONE set (sets 1); restSeconds between drops (0 = one tap segment), `rounds` repeats.
 * roundRestSeconds is the rest between rounds (pyramid, drop). `ladder` {top, step} is the generator of a pyramid or
 * drop chain (shared/ladder.ts); `targets` stays the truth the runner plays, single steps may be hand-edited.
 */
import { z } from "zod";
import { exerciseLabel, type Library } from "../exercise";
import { GLOSSARY, SETS_DEFAULTS } from "../glossary";
import { chainTop, fitLadder, type Ladder, ladderChain, LadderSchema, ladderProblem, MAX_STEPS, maxTarget } from "../ladder";
import { countdownCues, isLeftRight, type Line, lineOf, type Segment } from "../runner/program";
import { formatTarget, isTimed, type Target, TargetSchema } from "../target";
import { type BlockOf, defineKind, EditRejected } from "./kind";

export const SetsModeSchema = z.enum(["straight", "pyramid", "drop"]);
export type SetsMode = z.infer<typeof SetsModeSchema>;

const fields = {
  mode: SetsModeSchema,
  /** Rest after each set of the group (straight, pyramid) or between drops (drop). */
  restSeconds: z.number().int().min(0).max(600),
  rounds: z.number().int().min(1).max(20),
  roundRestSeconds: z.number().int().min(0).max(600),
};
const prescription = {
  sets: z.number().int().min(1).max(MAX_STEPS),
  targets: z.array(TargetSchema).min(1).max(MAX_STEPS),
  ladder: LadderSchema.optional(),
};
type SetsBlock = BlockOf<"sets", typeof fields, typeof prescription>;
type Prescription = { sets: number; targets: Target[]; ladder?: Ladder };

const REST: Record<SetsMode, number> = {
  straight: SETS_DEFAULTS.straightRestSeconds,
  pyramid: SETS_DEFAULTS.pyramidRestSeconds,
  drop: SETS_DEFAULTS.dropRestSeconds,
};
const DEFAULT_TOP: Target = { reps: 12 };
const DEFAULT_STEP = 4;

/** A pyramid or drop prescription from a ladder: `sets` is derived (pyramid: one per step, drop: 1). */
function fromLadder(mode: "pyramid" | "drop", ladder: Ladder, prev: readonly Target[]): Prescription {
  const targets = ladderChain(mode, ladder, prev);
  return { sets: mode === "pyramid" ? targets.length : 1, targets, ladder };
}

const MODE_DEFAULT: Record<SetsMode, () => Prescription> = {
  straight: () => ({ sets: 3, targets: [{ reps: 10 }] }),
  pyramid: () => fromLadder("pyramid", { top: DEFAULT_TOP, step: DEFAULT_STEP }, []),
  drop: () => fromLadder("drop", { top: DEFAULT_TOP, step: DEFAULT_STEP }, []),
};
const PRESET_MODE: Record<string, SetsMode> = { drop: "drop", pyramid: "pyramid" };

/** The shape rule of each mode (table in the header). */
const TARGETS_RULE: Record<SetsMode, { ok: (p: Prescription) => boolean; needs: string }> = {
  straight: { ok: (p) => p.targets.length === 1 && p.ladder === undefined, needs: "exactly one target and no ladder" },
  pyramid: { ok: (p) => p.targets.length === p.sets, needs: "one target per set" },
  drop: { ok: (p) => p.targets.length >= 2 && p.sets === 1, needs: "a chain of at least two targets done as one set (sets 1)" },
};

/**
 * The one place in the app that converts an item between modes; the builder toggle and MCP updateBlock({mode}) both
 * land here. Keeps the top target: into straight 3 sets of it, into pyramid/drop its ladder (or one derived from the
 * top with step 2 reps / 10 s, widened until it fits).
 */
function reshape(p: Prescription, to: SetsMode): Prescription {
  const top = p.ladder?.top ?? maxTarget(p.targets);
  if (to === "straight") return { sets: 3, targets: [top] };
  const ladder = p.ladder && ladderProblem(to, p.ladder) === null ? p.ladder : fitLadder(to, top, p.ladder?.step);
  return fromLadder(to, ladder, []);
}

const docs = [
  `\`sets\`: Rounds > Sets > Reps with rest timers. All items of the block are done in turn, one set each, then the rest (2 items = ${GLOSSARY.superset.term.toLowerCase()}, 3+ = ${GLOSSARY.giantSet.term.toLowerCase()}); an item with fewer sets or a shorter chain drops out at the end.`,
  `Fields: \`mode\` straight|pyramid|drop; \`restSeconds\`: ${GLOSSARY.restBetweenSets.term.toLowerCase()} (straight, default ${REST.straight}; pyramid, default ${REST.pyramid}) or ${GLOSSARY.restBetweenDrops.term.toLowerCase()} (drop, default ${REST.drop}: the chain is one tap); \`rounds\` (pyramid/drop: how often the whole chain repeats, default ${SETS_DEFAULTS.rounds}; straight must be 1); \`roundRestSeconds\`: ${GLOSSARY.restBetweenRounds.term.toLowerCase()} (default ${SETS_DEFAULTS.roundRestSeconds}).`,
  "Item: `targets` (list of {reps}|{seconds}, optional kg), `sets`, optional `ladder` {top: target, step}. straight: `sets` x the one target. pyramid: each target is one set (`sets` = number of targets, derived). drop: the whole chain is one set (`sets` 1, derived).",
  "Ladder (pyramid/drop): send `ladder` without `targets` and the chain is calculated in the unit of the top: drop = top, top-step, top-2*step ... while > 0 (top 11 step 2 -> 11 9 7 5 3 1); pyramid mirrors it with the top in the middle (1 3 5 7 9 11 9 7 5 3 1). kg is never calculated: a step keeps the kg it had at the same index, else copies the top's. `targets` without `ladder` hand-sets the chain and drops the ladder (`ladder: null` drops it too); both together are stored as given. `sets` must be left out for pyramid and drop (a drop set is one set; repeat it with `rounds`).",
  'Example: {"kind":"sets","mode":"drop","rounds":3,"roundRestSeconds":60,"items":[{"exercise":"db-skull-crusher","ladder":{"top":{"reps":12,"kg":10},"step":2}}]}',
  'Example: {"kind":"sets","mode":"pyramid","items":[{"exercise":"push-up","ladder":{"top":{"reps":11},"step":2}}]}',
].join("\n");

export const sets = defineKind({
  kind: "sets",
  label: "Sets",
  docs,
  palette: [
    { preset: "straight", label: "Sets", blurb: "e.g. 4 x 8, rest 90s" },
    { preset: "superset", label: "Superset", blurb: "two exercises alternated per set" },
    { preset: "drop", label: "Drop set", blurb: "one set dropping from the top, no rest" },
    { preset: "pyramid", label: "Pyramid", blurb: "up to the top and back down, one set per step" },
  ],
  fields,
  prescription,
  refine: (block) => [
    ...(block.mode === "straight" && block.rounds !== 1 ? [`straight sets have no rounds (rounds ${block.rounds}); use sets`] : []),
    ...block.items.flatMap((i) => {
      const rule = TARGETS_RULE[block.mode];
      return rule.ok(i) ? [] : [`item ${i.id}: ${block.mode} needs ${rule.needs} (${i.sets} sets, ${i.targets.length} targets${i.ladder ? ", ladder" : ""})`];
    }),
  ],
  create({ id, preset, title, items }) {
    const mode = (preset && PRESET_MODE[preset]) || "straight";
    return {
      id,
      kind: "sets",
      ...(title === undefined ? {} : { title }),
      mode,
      restSeconds: REST[mode],
      rounds: SETS_DEFAULTS.rounds,
      roundRestSeconds: SETS_DEFAULTS.roundRestSeconds,
      items: items.map((i) => ({ ...i, ...MODE_DEFAULT[mode]() })),
    };
  },
  newItem(block) {
    const last = block.items.at(-1);
    if (!last) return MODE_DEFAULT[block.mode]();
    const { id: _id, exercise: _e, ...p } = last;
    return structuredClone(p);
  },
  applyPatch(block, patch) {
    const next = { ...block, ...patch };
    if (next.mode !== block.mode) {
      const to = next.mode;
      return {
        ...next,
        restSeconds: patch.restSeconds ?? REST[to],
        rounds: patch.rounds ?? (to === "straight" ? 1 : block.rounds),
        items: block.items.map((i) => ({ id: i.id, exercise: i.exercise, ...reshape(i, to) })),
      };
    }
    return next;
  },
  applyPrescription(block, current, patch) {
    const merged: Record<string, unknown> = { ...current, ...patch };
    if (block.mode === "straight") return merged;
    const mode = block.mode;
    if (patch.ladder === null) delete merged.ladder;
    else if (patch.ladder !== undefined) {
      const ladder = LadderSchema.safeParse(patch.ladder);
      // An invalid ladder is left for the prescription parse, which names the field.
      if (ladder.success) {
        const problem = ladderProblem(mode, ladder.data);
        if (problem) throw new EditRejected(problem);
        if (patch.targets === undefined) merged.targets = ladderChain(mode, ladder.data, current.targets);
      }
    } else if (patch.targets !== undefined) delete merged.ladder;
    if (Array.isArray(merged.targets)) {
      const derived = mode === "pyramid" ? merged.targets.length : 1;
      // A v1-shaped `sets` (drop: repeat the chain) would silently change meaning; refuse it instead.
      if (patch.sets !== undefined && patch.sets !== derived) {
        throw new EditRejected(
          mode === "drop"
            ? `a drop set is one set; use the block's rounds to repeat it (got sets ${String(patch.sets)})`
            : `pyramid sets come from the ladder (one per step, here ${derived}); leave sets out (got sets ${String(patch.sets)})`,
        );
      }
      merged.sets = derived;
    }
    return merged;
  },
  publishProblems: (block) => (block.items.length === 0 ? ["add at least one exercise"] : []),
  compile: (block, lib) => compileSets(block, lib),
  estimateSeconds(block, lib) {
    const all = block.items.flatMap((i) => i.targets);
    if (all.length === 0 || !all.every(isTimed)) return null;
    let total = 0;
    for (const s of compileSets(block, lib)) {
      if (s.clock.type === "countdown") total += s.clock.seconds;
      else for (const t of s.lines[0]?.drops ?? []) total += isTimed(t) ? t.seconds : 0;
    }
    return total;
  },
  summarize(block, lib) {
    return [settingsLine(block), ...block.items.map((i) => `${exerciseLabel(lib, i.exercise)} ${describe(block.mode, i)}`)];
  },
  variant: (block) => block.mode,
  facets: (block) => [block.mode, ...groupOf(block)],
});

/** The one place that names a group: 2 items are a superset, 3 or more a giant set. */
const groupOf = (block: SetsBlock): string[] => (block.items.length === 2 ? ["superset"] : block.items.length > 2 ? ["giant set"] : []);

const LETTERS = "ABCDEFGHIJKLMNOPQRST";

function settingsLine(block: SetsBlock): string {
  const group = groupOf(block).map((g) => `${g}, `).join("");
  const rounds = block.rounds > 1 ? `, ${block.rounds} rounds, ${block.roundRestSeconds}s between rounds` : "";
  if (block.mode === "straight") return `${group}rest ${block.restSeconds}s`;
  if (block.mode === "pyramid") return `${group}pyramid, rest ${block.restSeconds}s between sets${rounds}`;
  const drops = block.restSeconds > 0 ? `rest ${block.restSeconds}s between drops` : "no rest between drops";
  return `${group}drop set, ${drops}${rounds}`;
}

function describe(mode: SetsMode, i: Prescription): string {
  const ladder = i.ladder ? ` (top ${formatTarget(i.ladder.top)}, step ${i.ladder.step})` : "";
  if (mode === "pyramid") return `${i.targets.map(formatTarget).join(" / ")}${ladder}`;
  if (mode === "drop") return `${i.targets.map(formatTarget).join(" -> ")}${ladder}`;
  return `${i.sets} x ${formatTarget(i.targets[0]!)}`;
}

type Item = SetsBlock["items"][number];

/** One work segment: a timed target counts down (halfway beep for leftRight), a reps target waits for a tap. */
function work(block: SetsBlock, lib: Library, heading: string, item: Item, target: Target, extra: Omit<Line, "exercise" | "leftRight" | "target"> = {}): Segment {
  const base = { blockId: block.id, role: "work" as const, heading, lines: [lineOf(lib, item.exercise, { target, ...extra })] };
  return isTimed(target)
    ? { ...base, clock: { type: "countdown", seconds: target.seconds }, start: "auto", end: "clock", cues: countdownCues(target.seconds, isLeftRight(lib, item.exercise)) }
    : { ...base, clock: { type: "none" }, end: "tap", cues: [] };
}

/** The chain shown with a pyramid or drop segment; `at` is the step this segment plays, if it plays one. */
const chainOf = (mode: "pyramid" | "drop", item: Item, at?: number): NonNullable<Line["chain"]> => ({
  targets: item.targets,
  top: chainTop(mode, item.targets, item.ladder !== undefined),
  ...(at === undefined ? {} : { at }),
});

/** A rest. Between sets and rounds it waits for a tap (rack the weights first); between drops it starts by itself. */
const rest = (block: SetsBlock, heading: string, seconds: number, start: "tap" | "auto"): Segment => ({
  blockId: block.id,
  role: "rest",
  heading,
  lines: [],
  clock: { type: "countdown", seconds },
  start,
  end: "clock",
  cues: countdownCues(seconds, false),
});

function compileSets(block: SetsBlock, lib: Library): Segment[] {
  if (block.items.length === 0) return [];
  const letter = (n: number): string => (block.items.length > 1 ? ` · ${LETTERS[n]}` : "");
  if (block.mode === "straight") {
    const out: Segment[] = [];
    const total = Math.max(...block.items.map((i) => i.sets));
    for (let r = 0; r < total; r++) {
      for (const [n, item] of block.items.entries()) if (item.sets > r) out.push(work(block, lib, `Set ${r + 1}/${total}${letter(n)}`, item, item.targets[0]!));
      if (r < total - 1 && block.restSeconds > 0) out.push(rest(block, "Rest", block.restSeconds, "tap"));
    }
    return out;
  }
  const out: Segment[] = [];
  for (let r = 0; r < block.rounds; r++) {
    const round = block.rounds > 1 ? `Round ${r + 1}/${block.rounds} · ` : "";
    if (r > 0 && block.roundRestSeconds > 0) out.push(rest(block, "Rest between rounds", block.roundRestSeconds, "tap"));
    if (block.mode === "pyramid") {
      // Step k of every item in turn, then the rest between sets; a shorter chain drops out at the end.
      const steps = Math.max(...block.items.map((i) => i.targets.length));
      for (let k = 0; k < steps; k++) {
        for (const [n, item] of block.items.entries()) {
          if (item.targets.length > k) out.push(work(block, lib, `${round}Set ${k + 1}/${steps}${letter(n)}`, item, item.targets[k]!, { chain: chainOf(block.mode, item, k) }));
        }
        if (k < steps - 1 && block.restSeconds > 0) out.push(rest(block, "Rest", block.restSeconds, "tap"));
      }
      continue;
    }
    for (const [n, item] of block.items.entries()) {
      if (block.restSeconds === 0) {
        // No rest between drops: the chain runs back to back with no clock of its own, the user taps when the last step is done.
        const line = lineOf(lib, item.exercise, { target: item.targets[0]!, drops: item.targets, chain: chainOf("drop", item) });
        out.push({ blockId: block.id, role: "work", heading: `${round}Drop set${letter(n)}`, lines: [line], clock: { type: "none" }, end: "tap", cues: [] });
        continue;
      }
      const drops = item.targets.length - 1;
      for (const [k, target] of item.targets.entries()) {
        if (k > 0) out.push(rest(block, "Rest", block.restSeconds, "auto"));
        out.push(work(block, lib, `${round}${k === 0 ? "Top" : `Drop ${k}/${drops}`}${letter(n)}`, item, target, { chain: chainOf("drop", item, k) }));
      }
    }
  }
  return out;
}
