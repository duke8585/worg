/**
 * The household exercise library: one shared list, soft-deleted only.
 * Imported by the Worker, the SPA and MCP. Workouts reference exercises by `ExerciseId` (live id).
 */
import { z } from "zod";

/**
 * Started from EB src/types.ts MUSCLE_GROUP_OPTIONS, extended with small groups (grip, lower leg, small joints).
 * Labels and hints live next to ids so the UI, the MCP schemas and worg://muscle-groups derive from one list.
 * `hint` says what a group covers where neighbours overlap; it is what an MCP client reads to pick groups.
 */
export const MUSCLE_GROUPS = [
  { id: "spine_flexion_extension", label: "Spine flex/extend", hint: "spinal flexion, extension and rotation mobility (cat-cow, Jefferson curl, bridges)" },
  { id: "neck", label: "Neck", hint: "neck flexors, extensors and side flexors (chin nods, neck curls, harness work)" },
  { id: "glutes", label: "Glutes", hint: "hip extension and glute medius" },
  { id: "hip_flexors", label: "Hip flexors", hint: "iliopsoas and rectus femoris as hip flexors (L-sits, compression, hip flexor stretches)" },
  { id: "abductors", label: "Abductors", hint: "outer hip, moving the leg away from the midline" },
  { id: "adductors", label: "Adductors", hint: "inner thigh, moving the leg toward the midline" },
  { id: "quads", label: "Quads", hint: "knee extension" },
  { id: "hamstrings", label: "Hamstrings", hint: "knee flexion and hip hinge" },
  { id: "calves", label: "Calves", hint: "ankle plantar flexion (calf raises, pogo hops)" },
  { id: "tibialis", label: "Tibialis", hint: "tibialis anterior, ankle dorsiflexion (tib raises, toe walks)" },
  { id: "feet", label: "Feet/toes", hint: "foot intrinsics, arch and toes (short foot, toe yoga, toe curls, toe sits)" },
  { id: "core", label: "Core", hint: "abs, obliques and trunk stability" },
  { id: "shoulders", label: "Shoulders", hint: "deltoids, pressing and raising" },
  { id: "rotator_cuff", label: "Rotator cuff", hint: "shoulder external and internal rotators (face pulls with rotation, band external rotation)" },
  { id: "chest", label: "Chest", hint: "pecs, horizontal pressing" },
  { id: "back", label: "Back", hint: "lats, traps, rhomboids and spinal erectors" },
  { id: "biceps", label: "Biceps", hint: "elbow flexion with the palm up" },
  { id: "triceps", label: "Triceps", hint: "elbow extension" },
  { id: "forearms", label: "Forearms/grip", hint: "wrist flexors and extensors and grip (wrist curls, hammer curls, carries, hangs)" },
  { id: "fingers", label: "Fingers", hint: "finger strength and mobility (hangboard, finger push-ups, finger extensions)" },
  { id: "cardio_hiit", label: "Cardio/HIIT", hint: "conditioning, heart rate" },
] as const;
export const MuscleGroupSchema = z.enum(MUSCLE_GROUPS.map((g) => g.id) as [MuscleGroup, ...MuscleGroup[]]);
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number]["id"];

/** The groups field's schema description: MCP clients pick groups from it when they write an exercise. */
const GROUPS_GUIDE = `Every muscle group the exercise meaningfully trains, small groups included next to the main mover (DB hammer curl: biceps, forearms; farmer carry: core, back, forearms). Ids: ${MUSCLE_GROUPS.map((g) => `${g.id}: ${g.hint}`).join("; ")}.`;

/**
 * First-class equipment (EB encoded it as tags). Free text, normalized to a slug on input, so new kit needs no
 * deploy ("Kettle Bell" -> "kettle-bell"). There is no list in code: the picker chips and the MCP
 * `worg://equipment` resource are the distinct values in use, derived from the library (owner decision 2026-11-26).
 */
export const EquipmentSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
  .pipe(z.string().min(1));
export type Equipment = z.infer<typeof EquipmentSchema>;

/** The equipment values in use, sorted; the only source for suggestions. */
export function equipmentInUse(library: Library): Equipment[] {
  const inUse = new Set<Equipment>();
  for (const e of library.values()) if (e.archivedAt === null) for (const kit of e.equipment) inUse.add(kit);
  return [...inUse].sort();
}

/** Slug, e.g. "db-floor-press". Branded so a block-item id or workout id can't be passed where an exercise id is meant. */
export const ExerciseIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .max(80)
  .brand<"ExerciseId">();
export type ExerciseId = z.infer<typeof ExerciseIdSchema>;

export const IntensitySchema = z.enum(["warmup", "work", "peak"]);
export const SideModeSchema = z.enum(["leftRight", "single"]);

/** What a writer (editor, MCP put_exercise, seed) supplies. */
export const ExerciseInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  groups: z.array(MuscleGroupSchema).min(1).describe(GROUPS_GUIDE),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  equipment: z.array(EquipmentSchema).default([]),
  intensity: IntensitySchema.default("work"),
  sideMode: SideModeSchema.default("single"),
  cue: z.string().trim().max(300).describe("A short form cue, ideally one line, shown in small type under the name while the exercise runs.").optional(),
  description: z.string().max(2000).optional(),
  notes: z.string().max(4000).optional(),
  links: z.array(z.object({ label: z.string().max(80), url: z.url() })).max(10).default([]),
  videoUrl: z.url().optional(),
});
export type ExerciseInput = z.infer<typeof ExerciseInputSchema>;

/** Stored exercise. `archivedAt` set = soft-deleted; references from workouts still resolve and render as archived. */
export type Exercise = ExerciseInput & {
  id: ExerciseId;
  archivedAt: string | null;
  /** Optimistic concurrency token for put_exercise, same pattern as fridge-door's expected_updated_at. */
  updatedAt: string;
};

/** The read model every pure function in shared/ takes: lookup by id, including archived exercises. */
export type Library = ReadonlyMap<ExerciseId, Exercise>;

export const libraryOf = (exercises: readonly Exercise[]): Library => new Map(exercises.map((e) => [e.id, e]));

/** YouTube search for the exercise, filtered to Shorts. `sp` is the value YouTube's own "Shorts" filter button links to. */
export const shortsSearchUrl = (name: string): string => `https://www.youtube.com/results?search_query=${encodeURIComponent(name)}&sp=EgIQCQ%253D%253D`;

/** How an exercise reads in summaries and markdown: its name, "L/R" for leftRight, "(archived)", or the bare id when unknown. */
export function exerciseLabel(lib: Library, id: ExerciseId): string {
  const e = lib.get(id);
  if (!e) return id;
  return `${e.name}${e.sideMode === "leftRight" ? " L/R" : ""}${e.archivedAt ? " (archived)" : ""}`;
}
