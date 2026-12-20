/**
 * `emom`: every minute on the minute for N minutes; each interval shows all items or rotates one at a time
 * (2 items = odd/even alternation). `intervalSeconds` generalises to E2MOM etc.; default 60.
 */
import { z } from "zod";
import { exerciseLabel } from "../exercise";
import { type Cue, countdownCues, isLeftRight, lineOf } from "../runner/timeline";
import { formatTarget, isTimed, TargetSchema } from "../target";
import { cycle, defineKind } from "./kind";

export const emom = defineKind({
  kind: "emom",
  label: "EMOM",
  docs: [
    "`emom`: every minute on the minute. By default, minute 1 does item 1, minute 2 item 2, ... cycling.",
    "Fields: `minutes` (1–60 intervals), `intervalSeconds` (default 60). Up to 30 items. For a rep ladder, rotate one entry per interval with its own target.",
    "Set `allEachMinute` to true to do every item in order within each interval, resting for the remaining time. Multi-item intervals have no automatic side-switch cue.",
    "Item: `target` ({reps} or {seconds}, optional kg).",
    'Example: {"kind":"emom","minutes":8,"intervalSeconds":60,"items":[{"exercise":"pull-up","target":{"reps":5}},{"exercise":"push-up","target":{"reps":12}}]}',
  ].join("\n"),
  palette: [{ preset: "emom", label: "EMOM", blurb: "a set at the top of every minute" }],
  fields: {
    allEachMinute: z.boolean().optional(),
    minutes: z.number().int().min(1).max(60),
    // No .default() here: patch schemas derive from these fields (see kind.ts). create() sets 60.
    intervalSeconds: z.number().int().min(15).max(600),
  },
  prescription: { target: TargetSchema },
  create: ({ id, title, items }) => ({
    id,
    kind: "emom",
    ...(title === undefined ? {} : { title }),
    minutes: 8,
    intervalSeconds: 60,
    items: items.map((i) => ({ ...i, target: { reps: 10 } })),
  }),
  newItem: () => ({ target: { reps: 10 } }),
  publishProblems: (block) => (block.items.length === 0 ? ["add at least one exercise"] : []),
  compile(block, lib) {
    if (block.items.length === 0) return [];
    return Array.from({ length: block.minutes }, (_, m) => {
      const items = block.allEachMinute ? block.items : [cycle(block.items, m)];
      const item = items[0]!;
      // The side switch belongs to the work, not the interval: a timed leftRight target switches at half its seconds.
      // A complex is self-paced, so individual start times are unknown.
      const sideSwitch: Cue[] =
        items.length === 1 && isLeftRight(lib, item.exercise) && isTimed(item.target) ? [{ at: item.target.seconds / 2, sound: "switch" }] : [];
      return {
        blockId: block.id,
        role: "work" as const,
        heading: `Minute ${m + 1}/${block.minutes}`,
        lines: items.map((i) => lineOf(lib, i.exercise, { target: i.target })),
        clock: { type: "countdown" as const, seconds: block.intervalSeconds },
        start: "auto" as const,
        end: "clock" as const,
        cues: [...sideSwitch, ...countdownCues(block.intervalSeconds, false)].sort((a, b) => a.at - b.at),
      };
    });
  },
  estimateSeconds: (block) => block.minutes * block.intervalSeconds,
  summarize(block, lib) {
    const length = block.intervalSeconds === 60 ? `${block.minutes} min` : `${block.minutes} x ${block.intervalSeconds}s`;
    const pattern = block.allEachMinute
      ? ", all exercises each interval"
      : block.items.length === 2
        ? ", alternating"
        : block.items.length > 2
          ? ", rotating"
          : "";
    return [`${length}${pattern}`, ...block.items.map((i) => itemLine(exerciseLabel(lib, i.exercise), i.target))];
  },
  facets: (block) => (block.allEachMinute ? ["all each interval"] : []),
  variant: () => null,
});

const itemLine = (label: string, target: Parameters<typeof formatTarget>[0]): string =>
  isTimed(target) ? `${label} ${formatTarget(target)}` : `${label} x${formatTarget(target)}`;
