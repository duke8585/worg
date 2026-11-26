/**
 * `emom`: every minute on the minute for N minutes; minute m shows item m mod n
 * (2 items = odd/even alternation). `intervalSeconds` generalises to E2MOM etc.; default 60.
 */
import { z } from "zod";
import { TargetSchema } from "../target";
import { defineKind } from "./kind";

export const emom = defineKind({
  kind: "emom",
  label: "EMOM",
  docs: [
    "`emom`: every minute on the minute. Minute 1 does item 1, minute 2 item 2, ... cycling.",
    "Fields: `minutes` (total intervals), `intervalSeconds` (default 60).",
    "Item: `target` ({reps} or {seconds}, optional kg).",
    'Example: {"kind":"emom","minutes":8,"intervalSeconds":60,"items":[{"exercise":"pull-up","target":{"reps":5}},{"exercise":"push-up","target":{"reps":12}}]}',
  ].join("\n"),
  palette: [{ preset: "emom", label: "EMOM", blurb: "a set at the top of every minute" }],
  fields: {
    minutes: z.number().int().min(1).max(60),
    // No .default() here: patch schemas derive from these fields (see kind.ts). create() sets 60.
    intervalSeconds: z.number().int().min(15).max(600),
  },
  prescription: { target: TargetSchema },
  create({ id, title, items }) {
    // TODO: minutes 8, intervalSeconds 60, each item target {reps:10}
    throw new Error("not implemented");
  },
  newItem: () => ({ target: { reps: 10 } }),
  publishProblems(block) {
    throw new Error("not implemented");
  },
  compile(block, lib) {
    // TODO: for m in 0..minutes-1: one work segment, countdown(intervalSeconds), line = cycle(items, m) with its target,
    //   heading "Minute m+1/N", start auto, end clock. No rest segments: the rest is the remainder of the minute.
    throw new Error("not implemented");
  },
  estimateSeconds: (block) => block.minutes * block.intervalSeconds,
  summarize(block, lib) {
    // TODO: "8 min, alternating: pull-up x5 / push-up x12"
    throw new Error("not implemented");
  },
  variant: () => null,
});
