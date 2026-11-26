/**
 * `timed`: work/rest intervals x rounds, cycling items A -> B -> C each round. Covers tabata and
 * circuits. Items carry no prescription; the block's interval times every item.
 * leftRight exercises: the work interval is the total for both sides, with a halfway beep to switch (EB behaviour).
 */
import { z } from "zod";
import { defineKind } from "./kind";

export const timed = defineKind({
  kind: "timed",
  label: "Intervals",
  docs: [
    "`timed`: work/rest intervals. Each round goes through all items in order.",
    "Fields: `workSeconds`, `restSeconds` (after each item, skipped after the very last), `rounds`, optional `roundRestSeconds` (between rounds, replaces the item rest there).",
    'Example (tabata): {"kind":"timed","workSeconds":20,"restSeconds":10,"rounds":8,"items":[{"exercise":"burpee"}]}',
  ].join("\n"),
  palette: [
    { preset: "circuit", label: "Circuit", blurb: "work/rest through a list, n rounds" },
    { preset: "tabata", label: "Tabata", blurb: "20s on / 10s off x 8" },
  ],
  fields: {
    workSeconds: z.number().int().min(5).max(3600),
    restSeconds: z.number().int().min(0).max(600),
    rounds: z.number().int().min(1).max(50),
    roundRestSeconds: z.number().int().min(0).max(600).optional(),
  },
  prescription: {},
  create({ id, preset, title, items }) {
    // TODO: tabata -> 20/10 x 8; circuit/undefined -> 45/15 x 3
    throw new Error("not implemented");
  },
  newItem: () => ({}),
  publishProblems(block) {
    // TODO: no items -> problem
    throw new Error("not implemented");
  },
  compile(block, lib) {
    // TODO: for r in rounds, for i in items: work countdown(workSeconds, cues: countdownCues(workSeconds, sideMode==="leftRight"))
    //   heading "Round r+1/R · i+1/N"; then rest countdown unless last overall; between rounds use roundRestSeconds ?? restSeconds.
    //   All segments start "auto", end "clock".
    throw new Error("not implemented");
  },
  estimateSeconds(block) {
    // TODO: rounds * items * work + rests (as compile lays them out). Derive from compile() to avoid two formulas:
    //   sum of countdown seconds over compile(block, lib).
    throw new Error("not implemented");
  },
  summarize(block, lib) {
    throw new Error("not implemented");
  },
  variant: () => null,
});
