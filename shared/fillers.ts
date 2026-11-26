/**
 * Fillers: pick exercises for a block. Pure, used by builder buttons and MCP fill_block alike.
 * A filler returns exercise ids, never a doc: the caller turns them into ONE addItems op, so the
 * result goes through the same applyOps path as any edit (and ops stay deterministic: randomness
 * is spent here, before an op exists).
 */
import { z } from "zod";
import { EquipmentSchema, type Exercise, type ExerciseId, type Library, MuscleGroupSchema } from "./exercise";
import type { BlockId } from "./kinds/kind";
import type { EditOp } from "./workout/ops";
import type { WorkoutDoc } from "./workout/doc";

/** Shared filter for both fillers. All present constraints AND together; within a list, any-of. */
export const ExerciseFilterSchema = z.object({
  groups: z.array(MuscleGroupSchema).default([]),
  tags: z.array(z.string()).default([]),
  equipment: z.array(EquipmentSchema).default([]),
  /** Only exercises usable with this equipment (bodyweight always allowed). Distinct from `equipment` (requires one of). */
  availableEquipment: z.array(EquipmentSchema).optional(),
  intensity: z.array(z.enum(["warmup", "work", "peak"])).default([]),
});
export type ExerciseFilter = z.infer<typeof ExerciseFilterSchema>;

export const FillRequestSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("random"), filter: ExerciseFilterSchema, count: z.number().int().min(1).max(20) }),
  /** MCP form of the search picker: take the top `count` matches. The builder lets the user tick instead. */
  z.object({ mode: z.literal("search"), query: z.string().min(1).max(200), filter: ExerciseFilterSchema, count: z.number().int().min(1).max(20) }),
]);
export type FillRequest = z.infer<typeof FillRequestSchema>;

/**
 * Search picker ranking: every query word must match name, a muscle-group id or label, a tag or
 * an equipment value (case-insensitive); name matches rank first. Archived exercises excluded.
 * Same ranking backs MCP search_exercises and the builder's picker sheet.
 */
export function searchExercises(lib: Library, query: string, filter: ExerciseFilter): Exercise[] {
  throw new Error("not implemented");
}

/**
 * EB's balanced random pick (exercise-blocks/src/lib/routine.ts generateRoutine), ported:
 * round-robin weighted equally per selected muscle group, avoid stacking patterns that share >= 2
 * groups, no duplicates when enough are eligible, archived excluded.
 * `exclude`: ids already in the target block (and, by default, the whole workout) so a refill
 * doesn't repeat. Falls back to allowing workout-level repeats, then fewer than `count`, never block-level dupes.
 * EB's warmup-fraction/intensity ordering is dropped: in worg the block's position says warmup vs work.
 */
export function randomPick(lib: Library, filter: ExerciseFilter, count: number, exclude: ReadonlySet<ExerciseId>, rng: () => number): ExerciseId[] {
  throw new Error("not implemented");
}

/** Resolve a fill request against a doc into the op to apply. `rng` is injected (tests, reproducible seeds). */
export function fillOp(doc: WorkoutDoc, blockId: BlockId, req: FillRequest, lib: Library, rng: () => number): EditOp | { error: string } {
  // TODO: exclude = ids in doc; random -> randomPick; search -> searchExercises(...).filter(not excluded).slice(0, count)
  //       zero results -> { error: "no exercise matches ..." } with the filter echoed
  //       else { op: "addItems", blockId, exercises }
  throw new Error("not implemented");
}
