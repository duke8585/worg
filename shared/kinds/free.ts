/**
 * `free`: a target duration or an open stopwatch; tap done. "10 min handstand practice".
 * Items are optional (0..n): what to practise, shown as a list. No per-item prescription.
 */
import { z } from "zod";
import { exerciseLabel } from "../exercise";
import { lineOf } from "../runner/timeline";
import { defineKind } from "./kind";

export const free = defineKind({
  kind: "free",
  label: "Free",
  docs: [
    "`free`: open practice. Optional `targetMinutes` (counts up, beeps when reached); without it, a plain stopwatch. Ends when the user taps done.",
    "Items are optional and only listed.",
    'Example: {"kind":"free","title":"handstand practice","targetMinutes":10,"items":[{"exercise":"wall-handstand"}]}',
  ].join("\n"),
  palette: [{ preset: "free", label: "Free", blurb: "practice time or stopwatch" }],
  fields: { targetMinutes: z.number().min(0.5).max(180).optional() },
  prescription: {},
  create: ({ id, title, items }) => ({ id, kind: "free", ...(title === undefined ? {} : { title }), items }),
  newItem: () => ({}),
  /** A free block needs nothing: "10 min mobility" with no items is a valid block. */
  publishProblems: () => [],
  compile(block, lib) {
    const targetSeconds = block.targetMinutes === undefined ? undefined : block.targetMinutes * 60;
    return [
      {
        blockId: block.id,
        role: "work",
        heading: targetSeconds === undefined ? "Stopwatch" : `${block.targetMinutes} min`,
        lines: block.items.map((i) => lineOf(lib, i.exercise)),
        clock: targetSeconds === undefined ? { type: "stopwatch" } : { type: "stopwatch", targetSeconds },
        start: "auto",
        end: "tap",
        cues: targetSeconds === undefined ? [] : [{ at: targetSeconds, sound: "end" }],
      },
    ];
  },
  estimateSeconds: (block) => (block.targetMinutes === undefined ? null : block.targetMinutes * 60),
  summarize: (block, lib) => [block.targetMinutes === undefined ? "open stopwatch" : `${block.targetMinutes} min`, ...block.items.map((i) => exerciseLabel(lib, i.exercise))],
  variant: () => null,
});
