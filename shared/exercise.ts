/**
 * The household exercise library: one shared list, soft-deleted only.
 * Imported by the Worker, the SPA and MCP. Workouts reference exercises by `ExerciseId` (live id).
 */
import { z } from "zod";

/** From EB src/types.ts MUSCLE_GROUP_OPTIONS. Labels live next to ids so the UI and MCP docs derive from one list. */
export const MUSCLE_GROUPS = [
  { id: "spine_flexion_extension", label: "Spine flex/extend" },
  { id: "glutes", label: "Glutes" },
  { id: "abductors", label: "Abductors" },
  { id: "adductors", label: "Adductors" },
  { id: "quads", label: "Quads" },
  { id: "hamstrings", label: "Hamstrings" },
  { id: "calves", label: "Calves" },
  { id: "core", label: "Core" },
  { id: "shoulders", label: "Shoulders" },
  { id: "chest", label: "Chest" },
  { id: "back", label: "Back" },
  { id: "biceps", label: "Biceps" },
  { id: "triceps", label: "Triceps" },
  { id: "cardio_hiit", label: "Cardio/HIIT" },
] as const;
export const MuscleGroupSchema = z.enum(MUSCLE_GROUPS.map((g) => g.id) as [MuscleGroup, ...MuscleGroup[]]);
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number]["id"];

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
  groups: z.array(MuscleGroupSchema).min(1),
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
