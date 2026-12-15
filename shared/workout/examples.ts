/**
 * decisions.md's worked example in authoring form. Doubles as a unit-test fixture
 * (buildDoc(UPPER_A) must succeed, compileTimeline must give the segment counts below) and as the
 * shape the seed import (worker/seed.ts) produces from EB presets.
 */
import type { WorkoutDocInput } from "./doc";

export const UPPER_A = {
  name: "Upper A",
  focus: "Horizontal push, vertical pull",
  blocks: [
    // 3 work segments + 2 rests
    { kind: "timed", title: "warmup", workSeconds: 45, restSeconds: 15, rounds: 1, items: ["wall-angels", "db-halo", "dead-hang"] },
    // 4 rounds x (A, B) work + 3 tap-to-start rests
    {
      preset: "superset",
      title: "strength",
      restSeconds: 90,
      items: [
        { exercise: "db-floor-press", sets: 4, targets: [{ reps: 8, kg: 16 }] },
        { exercise: "trx-face-pull", sets: 4, targets: [{ reps: 8 }] },
      ],
    },
    // 3 rounds of one 12@10 -> 10@8 -> 8@6 drop set (hand-set chain, no rest between drops), 60s between rounds
    {
      preset: "drop",
      title: "drop",
      rounds: 3,
      roundRestSeconds: 60,
      items: [{ exercise: "db-skull-crusher", targets: [{ reps: 12, kg: 10 }, { reps: 10, kg: 8 }, { reps: 8, kg: 6 }] }],
    },
    // 8 one-minute segments alternating
    {
      kind: "emom",
      title: "finisher",
      minutes: 8,
      items: [
        { exercise: "pull-up", target: { reps: 5 } },
        { exercise: "push-up", target: { reps: 12 } },
      ],
    },
  ],
} as unknown as WorkoutDocInput; // literal slugs are not branded; real callers parse with WorkoutDocInputSchema
