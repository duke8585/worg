/** `amrap`: as many rounds as possible in N minutes over a list of items. */
import { z } from "zod";
import { exerciseLabel } from "../exercise";
import { countdownCues, lineOf } from "../runner/timeline";
import { formatTarget, TargetSchema } from "../target";
import { defineKind } from "./kind";

export const amrap = defineKind({
  kind: "amrap",
  label: "AMRAP",
  docs: [
    "`amrap`: as many rounds as possible of the item list within `minutes`.",
    "Fields: `minutes`. Item: `target` ({reps} or {seconds}, optional kg).",
    'Example: {"kind":"amrap","minutes":12,"items":[{"exercise":"air-squat","target":{"reps":15}},{"exercise":"push-up","target":{"reps":10}}]}',
  ].join("\n"),
  palette: [{ preset: "amrap", label: "AMRAP", blurb: "max rounds in a time cap" }],
  fields: { minutes: z.number().int().min(1).max(90) },
  prescription: { target: TargetSchema },
  create: ({ id, title, items }) => ({
    id,
    kind: "amrap",
    ...(title === undefined ? {} : { title }),
    minutes: 12,
    items: items.map((i) => ({ ...i, target: { reps: 10 } })),
  }),
  newItem: () => ({ target: { reps: 10 } }),
  publishProblems: (block) => (block.items.length === 0 ? ["add at least one exercise"] : []),
  compile(block, lib) {
    if (block.items.length === 0) return [];
    const seconds = block.minutes * 60;
    // 3-2-1 and end only: the halfway pacing beep was dropped (owner decision 2026-12-03). Per-minute ticks could later be an optional block field.
    return [
      {
        blockId: block.id,
        role: "work",
        heading: `${block.minutes} min AMRAP`,
        lines: block.items.map((i) => lineOf(lib, i.exercise, { target: i.target })),
        clock: { type: "countdown", seconds },
        start: "auto",
        end: "clock",
        cues: countdownCues(seconds, false),
        roundCounter: true,
      },
    ];
  },
  estimateSeconds: (block) => block.minutes * 60,
  summarize: (block, lib) => [`${block.minutes} min AMRAP`, ...block.items.map((i) => `${exerciseLabel(lib, i.exercise)} ${formatTarget(i.target)}`)],
  variant: () => null,
});
