/**
 * `timed`: work/rest intervals x rounds, cycling items A -> B -> C each round. Covers tabata and
 * circuits. Items carry no prescription; the block's interval times every item.
 * leftRight exercises: the work interval is the total for both sides, with a halfway beep to switch (EB behaviour).
 */
import { z } from "zod";
import { exerciseLabel, type Library } from "../exercise";
import { countdownCues, isLeftRight, lineOf, type Segment } from "../runner/program";
import { type BlockOf, defineKind } from "./kind";

const fields = {
  workSeconds: z.number().int().min(5).max(3600),
  restSeconds: z.number().int().min(0).max(600),
  rounds: z.number().int().min(1).max(50),
  roundRestSeconds: z.number().int().min(0).max(600).optional(),
};
type TimedBlock = BlockOf<"timed", typeof fields, Record<never, never>>;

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
  fields,
  prescription: {},
  create: ({ id, preset, title, items }) => ({
    id,
    kind: "timed",
    ...(title === undefined ? {} : { title }),
    ...(preset === "tabata" ? { workSeconds: 20, restSeconds: 10, rounds: 8 } : { workSeconds: 45, restSeconds: 15, rounds: 3 }),
    items,
  }),
  newItem: () => ({}),
  publishProblems: (block) => (block.items.length === 0 ? ["add at least one exercise"] : []),
  compile: (block, lib) => compileTimed(block, lib),
  estimateSeconds(block, lib) {
    let total = 0;
    for (const s of compileTimed(block, lib)) if (s.clock.type === "countdown") total += s.clock.seconds;
    return total;
  },
  summarize(block, lib) {
    const roundRest = block.roundRestSeconds === undefined ? "" : `, ${block.roundRestSeconds}s between rounds`;
    const rounds = `${block.rounds} round${block.rounds === 1 ? "" : "s"}`;
    return [`${block.workSeconds}s work / ${block.restSeconds}s rest x ${rounds}${roundRest}`, ...block.items.map((i) => exerciseLabel(lib, i.exercise))];
  },
  variant: () => null,
});

function compileTimed(block: TimedBlock, lib: Library): Segment[] {
  const out: Segment[] = [];
  const n = block.items.length;
  for (let r = 0; r < block.rounds; r++) {
    for (const [i, item] of block.items.entries()) {
      out.push({
        blockId: block.id,
        role: "work",
        heading: `Round ${r + 1}/${block.rounds} · ${i + 1}/${n}`,
        lines: [lineOf(lib, item.exercise)],
        clock: { type: "countdown", seconds: block.workSeconds },
        start: "auto",
        end: "clock",
        cues: countdownCues(block.workSeconds, isLeftRight(lib, item.exercise)),
      });
      const last = r === block.rounds - 1 && i === n - 1;
      const rest = i === n - 1 ? (block.roundRestSeconds ?? block.restSeconds) : block.restSeconds;
      if (!last && rest > 0) {
        out.push({ blockId: block.id, role: "rest", heading: "Rest", lines: [], clock: { type: "countdown", seconds: rest }, start: "auto", end: "clock", cues: countdownCues(rest, false) });
      }
    }
  }
  return out;
}
