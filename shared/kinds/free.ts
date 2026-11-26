/**
 * `free`: a target duration or an open stopwatch; tap done. "10 min handstand practice".
 * Items are optional (0..n): what to practise, shown as a list. No per-item prescription.
 */
import { z } from "zod";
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
  create({ id, title, items }) {
    throw new Error("not implemented");
  },
  newItem: () => ({}),
  /** A free block needs nothing: "10 min mobility" with no items is a valid block. */
  publishProblems: () => [],
  compile(block) {
    // TODO: one work segment, clock stopwatch{targetSeconds: targetMinutes*60}, lines = items, start auto, end tap.
    throw new Error("not implemented");
  },
  estimateSeconds: (block) => (block.targetMinutes === undefined ? null : block.targetMinutes * 60),
  summarize(block, lib) {
    throw new Error("not implemented");
  },
  variant: () => null,
});
