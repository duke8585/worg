/**
 * Built-in examples for the help page: one tiny block per kind and per sets variant, with short clocks (10s work,
 * 5s rest) so "Try it" plays through quickly. They live in code, never in the database, and run against their own
 * in-memory library of "Exercise A/B/C", so a demo works for anyone and nothing about it is stored.
 * test/shared/demos.test.ts checks every kind and every sets variant has one, and that each builds and compiles.
 */
import { type Exercise, type ExerciseId, type Library, libraryOf } from "../exercise";
import { GLOSSARY, type GlossaryKey } from "../glossary";
import type { BlockInput, WorkoutDoc } from "./doc";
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

export type Demo = {
  /** URL key: /help/try/<id>. */
  id: string;
  /** The explanation, from the shared glossary. */
  glossary: GlossaryKey;
  /** One block, in authoring form. Its kind and its facets (sets: mode, superset / giant set) come from the built block. */
  block: BlockInput;
};

const A = "exercise-a" as ExerciseId;
const B = "exercise-b" as ExerciseId;
const C = "exercise-c" as ExerciseId;
const tenReps = { reps: 10 };

/** In help page order: the registry's kind order (the jump chips), then the sets variants. */
export const DEMOS: readonly Demo[] = [
  { id: "free", glossary: "free", block: { kind: "free", targetMinutes: 0.5, items: [A] } },
  { id: "timed", glossary: "timed", block: { kind: "timed", workSeconds: 10, restSeconds: 5, rounds: 2, items: [A, B] } },
  { id: "emom", glossary: "emom", block: { kind: "emom", minutes: 4, intervalSeconds: 15, items: [{ exercise: A, target: { reps: 3 } }, { exercise: B, target: { reps: 3 } }] } },
  {
    id: "emom-all",
    glossary: "emomAll",
    block: { kind: "emom", allEachMinute: true, minutes: 4, intervalSeconds: 15, items: [{ exercise: A, target: { reps: 3 } }, { exercise: B, target: { reps: 3 } }] },
  },
  { id: "amrap", glossary: "amrap", block: { kind: "amrap", minutes: 1, items: [{ exercise: A, target: { reps: 5 } }, { exercise: B, target: { reps: 5 } }] } },
  { id: "straight", glossary: "straight", block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 3, targets: [tenReps] }] } },
  { id: "superset", glossary: "superset", block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 2, targets: [tenReps] }, { exercise: B, sets: 2, targets: [tenReps] }] } },
  {
    id: "giant-set",
    glossary: "giantSet",
    block: { kind: "sets", restSeconds: 5, items: [{ exercise: A, sets: 2, targets: [tenReps] }, { exercise: B, sets: 2, targets: [tenReps] }, { exercise: C, sets: 2, targets: [tenReps] }] },
  },
  { id: "pyramid", glossary: "pyramid", block: { kind: "sets", mode: "pyramid", restSeconds: 5, items: [{ exercise: A, ladder: { top: { reps: 7 }, step: 2 } }] } },
  { id: "drop", glossary: "dropSet", block: { kind: "sets", mode: "drop", rounds: 2, roundRestSeconds: 5, items: [{ exercise: A, ladder: { top: { reps: 12, kg: 20 }, step: 4 } }] } },
];

export const demoById = (id: string): Demo | undefined => DEMOS.find((d) => d.id === id);

/** The demo as a one-block workout, built with the same ops as any workout. Throws on a broken demo (a bug, tested). */
export function demoDoc(demo: Demo): WorkoutDoc {
  const r = buildDoc({ name: `Demo: ${GLOSSARY[demo.glossary].term}`, blocks: [demo.block] }, DEMO_LIBRARY);
  if (!r.ok) throw new Error(`demo ${demo.id}: ${r.error.message}`);
  return r.doc;
}
