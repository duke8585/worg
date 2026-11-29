/**
 * Built-in examples for the help page: one tiny block per kind and per sets variant, with short clocks (10s work,
 * 5s rest) so "Try it" plays through quickly. They live in code, never in the database, and run against their own
 * in-memory library of "Exercise A/B/C", so a demo works for anyone and nothing about it is stored.
 * test/shared/demos.test.ts checks every kind and every sets variant has one, and that each builds and compiles.
 */
import { type Exercise, type ExerciseId, type Library, libraryOf } from "../exercise";
import type { GlossaryKey } from "../glossary";
import type { BlockKind } from "../kinds/registry";
import type { WorkoutDoc, WorkoutDocInput } from "./doc";
import { buildDoc } from "./ops";

const demoExercise = (letter: "A" | "B" | "C"): Exercise => ({
  id: `exercise-${letter.toLowerCase()}` as ExerciseId,
  name: `Exercise ${letter}`,
  groups: ["core"],
  tags: [],
  equipment: [],
  intensity: "work",
  sideMode: "single",
  links: [],
  archivedAt: null,
  updatedAt: "2026-11-29T00:00:00.000Z",
});

export const DEMO_LIBRARY: Library = libraryOf([demoExercise("A"), demoExercise("B"), demoExercise("C")]);

/** The sets variants the help page explains: the three modes, and the groups straight sets form with 2 / 3+ items. */
export type SetsVariant = "straight" | "superset" | "giantSet" | "pyramid" | "drop";

export type Demo = {
  /** URL key: /help/try/<id>. */
  id: string;
  kind: BlockKind;
  /** Sets only. */
  variant?: SetsVariant;
  /** Second pill on the card, e.g. "pyramid". */
  pill?: string;
  /** The explanation, from the shared glossary. */
  glossary: GlossaryKey;
  /** One block, in authoring form. */
  block: Record<string, unknown>;
};

const A = "exercise-a";
const B = "exercise-b";
const C = "exercise-c";
const ten = { seconds: 10 };

/** In help page order. */
export const DEMOS: readonly Demo[] = [
  { id: "timed", kind: "timed", glossary: "timed", block: { kind: "timed", workSeconds: 10, restSeconds: 5, rounds: 2, items: [A, B] } },
  { id: "emom", kind: "emom", glossary: "emom", block: { kind: "emom", minutes: 4, intervalSeconds: 15, items: [{ exercise: A, target: { reps: 3 } }, { exercise: B, target: { reps: 3 } }] } },
  { id: "amrap", kind: "amrap", glossary: "amrap", block: { kind: "amrap", minutes: 1, items: [{ exercise: A, target: { reps: 5 } }, { exercise: B, target: { reps: 5 } }] } },
  { id: "free", kind: "free", glossary: "free", block: { kind: "free", targetMinutes: 0.5, items: [A] } },
  { id: "straight", kind: "sets", variant: "straight", pill: "straight", glossary: "straight", block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 3, targets: [ten] }] } },
  {
    id: "superset",
    kind: "sets",
    variant: "superset",
    pill: "superset",
    glossary: "superset",
    block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 2, targets: [ten] }, { exercise: B, sets: 2, targets: [ten] }] },
  },
  {
    id: "giant-set",
    kind: "sets",
    variant: "giantSet",
    pill: "giant set",
    glossary: "giantSet",
    block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 2, targets: [ten] }, { exercise: B, sets: 2, targets: [ten] }, { exercise: C, sets: 2, targets: [ten] }] },
  },
  {
    id: "pyramid",
    kind: "sets",
    variant: "pyramid",
    pill: "pyramid",
    glossary: "pyramid",
    block: { kind: "sets", mode: "pyramid", restSeconds: 5, items: [{ exercise: A, ladder: { top: { seconds: 15 }, step: 5 } }] },
  },
  {
    id: "drop",
    kind: "sets",
    variant: "drop",
    pill: "drop set",
    glossary: "dropSet",
    block: { kind: "sets", mode: "drop", rounds: 2, roundRestSeconds: 5, items: [{ exercise: A, ladder: { top: { seconds: 12 }, step: 4 } }] },
  },
];

export const demoById = (id: string): Demo | undefined => DEMOS.find((d) => d.id === id);

/** The demo as a one-block workout, built with the same ops as any workout. Throws on a broken demo (a bug, tested). */
export function demoDoc(demo: Demo): WorkoutDoc {
  const input = { name: `Demo: ${demo.pill ?? demo.kind}`, blocks: [demo.block] } as unknown as WorkoutDocInput;
  const r = buildDoc(input, DEMO_LIBRARY);
  if (!r.ok) throw new Error(`demo ${demo.id}: ${r.error.message}`);
  return r.doc;
}
