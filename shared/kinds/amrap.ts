/** `amrap`: as many rounds as possible in N minutes over a list of items. */
import { z } from "zod";
import { TargetSchema } from "../target";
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
  create({ id, title, items }) {
    throw new Error("not implemented");
  },
  newItem: () => ({ target: { reps: 10 } }),
  publishProblems(block) {
    throw new Error("not implemented");
  },
  compile(block, lib) {
    // TODO: ONE segment: countdown(minutes*60), lines = all items with targets, roundCounter: true,
    //   cues: countdownCues(minutes*60, true): one halfway beep, then 3-2-1 and end (owner decision 2026-11-26).
    //   Per-minute ticks could later be an optional block field; adding it needs no migration.
    throw new Error("not implemented");
  },
  estimateSeconds: (block) => block.minutes * 60,
  summarize(block, lib) {
    throw new Error("not implemented");
  },
  variant: () => null,
});
