import { type Exercise, type ExerciseId, type Library, libraryOf, type MuscleGroup } from "../../shared/exercise";
import type { BlockId, ItemId } from "../../shared/kinds/kind";

export const xid = (s: string) => s as ExerciseId;
export const bid = (s: string) => s as BlockId;
export const iid = (s: string) => s as ItemId;

export function exercise(id: string, groups: MuscleGroup[], extra: Partial<Exercise> = {}): Exercise {
  return {
    id: xid(id),
    name: id.replace(/-/g, " "),
    groups,
    tags: [],
    equipment: [],
    intensity: "work",
    sideMode: "single",
    links: [],
    archivedAt: null,
    updatedAt: "2026-11-26T00:00:00.000Z",
    ...extra,
  };
}

export const LIB: Library = libraryOf([
  exercise("wall-angels", ["shoulders", "back"], { intensity: "warmup" }),
  exercise("db-halo", ["shoulders"], { equipment: ["dumbbell"], intensity: "warmup" }),
  exercise("dead-hang", ["back"], { intensity: "warmup" }),
  exercise("db-floor-press", ["chest", "triceps"], { equipment: ["dumbbell"], name: "DB floor press" }),
  exercise("trx-face-pull", ["back", "shoulders"], { equipment: ["trx"] }),
  exercise("db-skull-crusher", ["triceps"], { equipment: ["dumbbell"] }),
  exercise("pull-up", ["back", "biceps"], { name: "Pull-up", tags: ["bar"] }),
  exercise("push-up", ["chest", "triceps"], { name: "Push-up" }),
  exercise("side-plank", ["core"], { sideMode: "leftRight", name: "Side plank" }),
  exercise("old-move", ["chest"], { archivedAt: "2026-01-01T00:00:00.000Z", name: "Old move" }),
]);

/** Deterministic rng (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
