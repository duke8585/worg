/**
 * Fillers: pick exercises for a block. Pure, used by builder buttons and MCP fill_block alike.
 * A filler returns exercise ids, never a doc: the caller turns them into ONE addItems op, so the
 * result goes through the same applyOps path as any edit (and ops stay deterministic: randomness
 * is spent here, before an op exists).
 */
import { MAX_BLOCK_ITEMS } from "./itemLimits";
import { z } from "zod";
import { EquipmentSchema, type Exercise, type ExerciseId, type Library, libraryOf, MUSCLE_GROUPS, type MuscleGroup, MuscleGroupSchema } from "./exercise";
import type { BlockId } from "./kinds/kind";
import type { EditOp } from "./workout/ops";
import { exerciseIds, type WorkoutDoc } from "./workout/doc";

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
  z.object({ mode: z.literal("random"), filter: ExerciseFilterSchema, count: z.number().int().min(1).max(MAX_BLOCK_ITEMS) }),
  /** MCP form of the search picker: take the top `count` matches. The builder lets the user tick instead. */
  z.object({ mode: z.literal("search"), query: z.string().min(1).max(200), filter: ExerciseFilterSchema, count: z.number().int().min(1).max(MAX_BLOCK_ITEMS) }),
]);
export type FillRequest = z.infer<typeof FillRequestSchema>;

/**
 * Search picker ranking: every query word must match name, a muscle-group id or label, a tag or
 * an equipment value (case-insensitive); name matches rank first. Archived exercises excluded.
 * Same ranking backs MCP search_exercises and the builder's picker sheet.
 */
export function searchExercises(lib: Library, query: string, filter: ExerciseFilter): Exercise[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: { e: Exercise; inName: number }[] = [];
  for (const e of eligible(lib, filter)) {
    const name = e.name.toLowerCase();
    const haystack = [name, ...e.groups.flatMap((g) => [g, GROUP_LABEL.get(g)!.toLowerCase()]), ...e.tags.map((t) => t.toLowerCase()), ...e.equipment];
    if (!words.every((w) => haystack.some((h) => h.includes(w)))) continue;
    hits.push({ e, inName: words.filter((w) => name.includes(w)).length });
  }
  return hits.sort((a, b) => b.inName - a.inName || a.e.name.localeCompare(b.e.name)).map((h) => h.e);
}

/**
 * searchExercises, optionally with the archived exercises too: they are searched as a separate library and listed
 * after the active hits. REST, MCP search_exercises and the Exercises page's "show archived" share it.
 */
export function findExercises(lib: Library, query: string, filter: ExerciseFilter, includeArchived = false): Exercise[] {
  const active = searchExercises(lib, query, filter);
  if (!includeArchived) return active;
  const archived = [...lib.values()].filter((e) => e.archivedAt !== null);
  const hits = new Set(searchExercises(libraryOf(archived.map((e) => ({ ...e, archivedAt: null }))), query, filter).map((e) => e.id));
  return [...active, ...archived.filter((e) => hits.has(e.id))];
}

const GROUP_LABEL: ReadonlyMap<MuscleGroup, string> = new Map(MUSCLE_GROUPS.map((g) => [g.id, g.label]));
const anyOf = <T>(wanted: readonly T[], have: readonly T[]): boolean => wanted.length === 0 || have.some((x) => wanted.includes(x));

/** Active exercises passing every present constraint of the filter. */
function eligible(lib: Library, f: ExerciseFilter): Exercise[] {
  return [...lib.values()].filter(
    (e) =>
      e.archivedAt === null &&
      anyOf(f.groups, e.groups) &&
      anyOf(f.tags, e.tags) &&
      anyOf(f.equipment, e.equipment) &&
      anyOf(f.intensity, [e.intensity]) &&
      (f.availableEquipment === undefined || e.equipment.every((kit) => f.availableEquipment!.includes(kit))),
  );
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
  const pool = eligible(lib, filter).filter((e) => !exclude.has(e.id));
  const groups = (filter.groups.length > 0 ? filter.groups : [...new Set(pool.flatMap((e) => e.groups))]).filter((g) => pool.some((e) => e.groups.includes(g)));
  const byGroup = new Map(groups.map((g) => [g, shuffle(pool.filter((e) => e.groups.includes(g)), rng)]));
  const order = shuffle(groups, rng);
  const picked: Exercise[] = [];
  const used = new Set<ExerciseId>();
  // Round-robin over the groups (equal weight per group, not per exercise); a group with nothing left is skipped.
  for (let cursor = 0, misses = 0; picked.length < count && misses < order.length; cursor++) {
    const candidates = byGroup.get(order[cursor % order.length]!)!.filter((e) => !used.has(e.id));
    if (candidates.length === 0) {
      misses++;
      continue;
    }
    misses = 0;
    const next = pickLeastRedundant(candidates, picked, rng);
    picked.push(next);
    used.add(next.id);
  }
  return picked.map((e) => e.id);
}

/** EB: two exercises are redundant when they share at least this many muscle groups. */
const REDUNDANT_GROUP_OVERLAP = 2;

/** Among a group's candidates, prefer those overlapping the fewest already-chosen exercises, then pick randomly (EB). */
function pickLeastRedundant(candidates: readonly Exercise[], chosen: readonly Exercise[], rng: () => number): Exercise {
  const penalty = (c: Exercise) => chosen.filter((p) => c.groups.filter((g) => p.groups.includes(g)).length >= REDUNDANT_GROUP_OVERLAP).length;
  const penalties = candidates.map(penalty);
  const lowest = Math.min(...penalties);
  const least = candidates.filter((_, n) => penalties[n] === lowest);
  return least[Math.floor(rng() * least.length)]!;
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let n = out.length - 1; n > 0; n--) {
    const k = Math.floor(rng() * (n + 1));
    [out[n], out[k]] = [out[k]!, out[n]!];
  }
  return out;
}

/** Resolve a fill request against a doc into the op to apply. `rng` is injected (tests, reproducible seeds). */
export function fillOp(doc: WorkoutDoc, blockId: BlockId, req: FillRequest, lib: Library, rng: () => number): EditOp | { error: string } {
  const block = doc.blocks.find((b) => b.id === blockId);
  if (!block) return { error: `no block ${blockId}` };
  const inWorkout = new Set(exerciseIds(doc));
  let exercises: ExerciseId[];
  if (req.mode === "random") {
    exercises = randomPick(lib, req.filter, req.count, inWorkout, rng);
    if (exercises.length < req.count) {
      // Fall back to repeating exercises from other blocks, never ones already in this block.
      const inBlock = new Set([...block.items.map((i) => i.exercise), ...exercises]);
      exercises = [...exercises, ...randomPick(lib, req.filter, req.count - exercises.length, inBlock, rng)];
    }
  } else {
    exercises = searchExercises(lib, req.query, req.filter)
      .filter((e) => !inWorkout.has(e.id))
      .slice(0, req.count)
      .map((e) => e.id);
  }
  if (exercises.length === 0) return { error: `no exercise matches ${JSON.stringify(req)}` };
  return { op: "addItems", blockId, exercises };
}
