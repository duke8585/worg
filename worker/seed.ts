/**
 * Seed (U3): exercise-blocks' library and presets, imported into worg. Data comes from worker/seedData.ts, a generated
 * copy of EB (scripts/vendor-eb-seed.mjs); this file is the mapping.
 *
 *   exercises  EB id kept (presets reference it), EB equipment tags (dumbbell, trx, hyper-bench) move to `equipment`,
 *              every other tag stays a tag, missing intensity/sideMode get EB's defaults (work, single), and the
 *              exercises in EB_GROUP_OVERRIDES get worg's finer muscle groups instead of EB's.
 *   presets    one `timed` block, one round, items in EB's play order (stable sort warmup -> work -> peak, as EB's
 *              buildWorkout does). EB plays a preset as one work block per exercise (default 60s, the total for both
 *              sides, halfway beep) and then waits; worg's `timed` gives the same work block and a halfway beep for
 *              leftRight exercises, and replaces EB's open rest with a fixed short rest (rationale.md, reconciliation).
 *
 *   programs   one per A/B preset pair (Lower + Core, Upper, Mobility, HIIT): a loop of A then B, with a soft rhythm.
 *   plan       a worg-only demo of program plans: one sets workout (burpees + Jefferson curl, PLAN_WORKOUT) and a 3-week
 *              plan over it and two presets (PLAN_PROGRAM) with week sections, slot notes, an override that applies
 *              (Jefferson curl heavier in weeks 2 and 3) and one that is stale (written for an exercise the item does not
 *              hold, as after a workout edit).
 *
 * Idempotent: existing exercise ids are left as they are (edits survive a reseed), and a preset whose workout id exists
 * is skipped, except a never-published one (a seed that stopped between create and publish), which gets published.
 * Workouts are written through workoutStore with via "seed", so revisions record the seed as their source. A program
 * whose id exists is skipped; one whose workouts are missing is reported as failed.
 */
import { type ExerciseId, ExerciseIdSchema, type ExerciseInput, ExerciseInputSchema, type Library, type MuscleGroup } from "../shared/exercise";
import type { WorkoutDocInput } from "../shared/workout/doc";
import type { ProgramDocInput } from "../shared/program/doc";
import { insertExercisesKeepingIds, loadLibrary } from "./exercises";
import { slugify } from "./slug";
import { knownWorkoutIds, programStore } from "./programs";
import { EB_EXERCISES, EB_PRESETS, type EbExercise, type EbPreset } from "./seedData";
import { workoutStore } from "./workouts";

/** The EB tags that name kit (EB inventory v13). Everything else in EB's tags is a tag in worg too. */
export const EB_EQUIPMENT_TAGS: ReadonlySet<string> = new Set(["dumbbell", "trx", "hyper-bench"]);

/** EB knows only the big muscle groups; these EB exercises get worg's finer ones (grip, lower leg, small joints). */
export const EB_GROUP_OVERRIDES: Readonly<Record<string, readonly MuscleGroup[]>> = {
  "db-hammer-curl": ["biceps", "forearms"],
  "dead-hang": ["back", "shoulders", "forearms"],
  "farmer-carry": ["core", "back", "forearms"],
  "suitcase-carry": ["core", "back", "forearms"],
  "short-foot-doming": ["feet"],
  "banded-big-toe-press": ["feet"],
  "toe-yoga-splits": ["feet"],
  "chin-nod": ["neck"],
  "hip-flexor-stretch": ["quads", "hip_flexors"],
  "band-face-pull-external-rotation": ["shoulders", "back", "rotator_cuff"],
  "trx-face-pull": ["shoulders", "back", "rotator_cuff"],
};

/** EB's default timer (src/lib/storage.ts exerciseSeconds: 60) and the rest worg puts between exercises. */
export const EB_TIMER = { workSeconds: 60, restSeconds: 15 } as const;

const RANK = { warmup: 0, work: 1, peak: 2 } as const;

export function ebExercise(e: EbExercise): { id: ExerciseId; input: ExerciseInput } {
  return {
    id: ExerciseIdSchema.parse(e.id),
    input: ExerciseInputSchema.parse({
      name: e.name,
      groups: EB_GROUP_OVERRIDES[e.id] ?? e.groups,
      tags: e.tags.filter((t) => !EB_EQUIPMENT_TAGS.has(t)),
      equipment: e.tags.filter((t) => EB_EQUIPMENT_TAGS.has(t)),
      intensity: e.intensity ?? "work",
      sideMode: e.sideMode ?? "single",
      description: e.description,
      notes: e.notes,
      links: e.links ?? [],
      videoUrl: e.videoUrl,
    }),
  };
}

/** An EB preset in worg's authoring form. Ids not in `lib` are dropped (EB reports them as missing and plays the rest). */
export function ebPresetDoc(p: EbPreset, lib: Library): { input: WorkoutDocInput; missing: string[] } {
  const known = p.exerciseIds.filter((id) => lib.has(id as ExerciseId));
  const missing = p.exerciseIds.filter((id) => !lib.has(id as ExerciseId));
  const rank = (id: string) => RANK[lib.get(id as ExerciseId)!.intensity];
  const items = known.map((id, n) => ({ id, n })).sort((a, b) => rank(a.id) - rank(b.id) || a.n - b.n);
  return {
    input: {
      name: p.name,
      focus: p.focus,
      notes: `From exercise-blocks preset "${p.id}": ${EB_TIMER.workSeconds}s per exercise (total for both sides, beep at the half to switch), warmups first.`,
      blocks: [{ kind: "timed", title: "Circuit", ...EB_TIMER, rounds: 1, items: items.map((i) => i.id as ExerciseId) }],
    },
    missing,
  };
}

/** The soft week suggestion every seeded A/B program gets (advisory, shown on the card). */
export const SEED_RHYTHM = "A and B in turn, 2-3 times a week, a rest day between";

/**
 * The EB presets come in A/B pairs ("Upper A", "Upper B"). Each pair whose name stem is shared becomes one program named
 * after the stem, slots A then B labelled "A" and "B", in EB's preset order.
 */
export function ebPrograms(presets: readonly EbPreset[]): ProgramDocInput[] {
  const pairs = new Map<string, { workout: string; label: string }[]>();
  for (const p of presets) {
    const m = p.name.match(/^(.*\S)\s+([AB])$/);
    if (!m) continue;
    const slots = pairs.get(m[1]!) ?? [];
    slots.push({ workout: slugify(p.name), label: m[2]! });
    pairs.set(m[1]!, slots);
  }
  return [...pairs].map(([name, slots]) => ({ name, rhythm: SEED_RHYTHM, mode: "loop", slots: slots.sort((a, b) => a.label.localeCompare(b.label)) }));
}

/** The plan demo's workout: b1 is a straight superset, i1 burpees 3 x 10, i2 Jefferson curl 3 x 8 @ 8kg. */
export const PLAN_WORKOUT = {
  name: "Hinge + burpees",
  focus: "Posterior chain, conditioning",
  notes: "Seed demo for program plans: the 3-week plan changes the Jefferson curl weight per week.",
  blocks: [
    {
      kind: "sets",
      mode: "straight",
      title: "Superset",
      restSeconds: 60,
      items: [
        { exercise: "burpee-no-push-up", sets: 3, targets: [{ reps: 10 }] },
        { exercise: "jefferson-curl", sets: 3, targets: [{ reps: 8, kg: 8 }] },
      ],
    },
  ],
} as unknown as WorkoutDocInput; // literal slugs are not branded; buildDoc validates them

const jefferson = (kg: number) => ({ op: "setPrescription", itemId: "i2", for: "jefferson-curl", prescription: { targets: [{ reps: 8, kg }] } });
/** Written for burpees with push-up; the item holds burpees without: shown as not applied. */
const staleBurpee = { op: "setPrescription", itemId: "i1", for: "burpee-with-push-up", prescription: { targets: [{ reps: 12 }] } };
/** One week: A (the plan workout, with this week's note and changes), B, C. */
const week = (a: { note?: string; overrides?: unknown[] } = {}) => [{ workout: "hinge-burpees", label: "A", ...a }, { workout: "upper-a", label: "B" }, { workout: "lower-core-a", label: "C" }];

/** The plan demo: 3 workouts x 3 weeks, mode once. */
export const PLAN_PROGRAM = {
  name: "3-week plan",
  rhythm: "A, B, C in a week, a rest day between",
  mode: "once",
  notes: "Seed demo for program plans: weeks as sections, slot notes, and per-slot changes written through MCP.",
  slots: [
    ...week(),
    ...week({ note: "Jefferson curl heavier this week", overrides: [jefferson(12)] }),
    ...week({ note: "Last week: go heavy", overrides: [jefferson(14), staleBurpee] }),
  ],
  sections: [
    { at: 0, title: "Week 1", note: "Learn the movements" },
    { at: 3, title: "Week 2" },
    { at: 6, title: "Week 3", note: "Deload if tired" },
  ],
} as unknown as ProgramDocInput;

export type SeedReport = {
  exercises: { inserted: number; existing: number };
  workouts: { published: string[]; existing: string[]; failed: { id: string; reason: string }[]; missingExercises: Record<string, string[]> };
  programs: { created: string[]; existing: string[]; failed: { id: string; reason: string }[] };
};

export async function seed(db: D1Database, user: string, now: string = new Date().toISOString()): Promise<SeedReport> {
  const rows = EB_EXERCISES.map(ebExercise);
  const inserted = await insertExercisesKeepingIds(db, rows, user, now);
  const lib = await loadLibrary(db);
  const store = workoutStore(db, { user, via: "seed" }, async () => lib);
  const report: SeedReport = {
    exercises: { inserted: inserted.length, existing: rows.length - inserted.length },
    workouts: { published: [], existing: [], failed: [], missingExercises: {} },
    programs: { created: [], existing: [], failed: [] },
  };
  const inputs = [
    ...EB_PRESETS.map((preset) => {
      const { input, missing } = ebPresetDoc(preset, lib);
      if (missing.length > 0) report.workouts.missingExercises[preset.id] = missing;
      return input;
    }),
    PLAN_WORKOUT,
  ];
  for (const input of inputs) {
    const id = slugify(input.name);
    // Anything already at this id (published, archived, or someone's draft) is left alone: the seed only publishes what it creates.
    if (await store.get(id)) {
      report.workouts.existing.push(id);
      continue;
    }
    const created = await store.create(input);
    if (!created.ok) {
      report.workouts.failed.push({ id, reason: JSON.stringify(created) });
      continue;
    }
    const view = created.view;
    const published = await store.publish(view.id, view.version);
    if (published.ok) report.workouts.published.push(view.id);
    else report.workouts.failed.push({ id: view.id, reason: JSON.stringify(published) });
  }
  const programs = programStore(db, { user, via: "seed" }, () => knownWorkoutIds(db));
  for (const input of [...ebPrograms(EB_PRESETS), PLAN_PROGRAM]) {
    const id = slugify(input.name);
    if (await programs.get(id)) {
      report.programs.existing.push(id);
      continue;
    }
    const created = await programs.create(input);
    if (created.ok) report.programs.created.push(created.view.id);
    else report.programs.failed.push({ id, reason: JSON.stringify(created) });
  }
  return report;
}
