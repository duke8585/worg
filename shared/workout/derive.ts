/**
 * Everything derived from a doc: index rows, duration estimate, text rendering.
 * The doc is the source of truth; nothing here is stored except index rows, which worker/workouts.ts
 * rewrites in the same D1 batch as the doc they come from (so they can't drift) and which
 * `rebuildIndex` can regenerate wholesale after an index-shape change.
 */
import type { ExerciseId, Library } from "../exercise";
import type { BlockKind } from "../kinds/registry";
import type { WorkoutDoc } from "./doc";

/**
 * Which copy of the workout a row describes. Both are indexed so "drafts using X" and
 * "published workouts using X" are each one query; the run list filters layer = 'published'.
 */
export type IndexLayer = "published" | "draft";

/** One row of `workout_exercises`. One per item (an exercise used twice yields two rows). */
export type IndexRow = {
  layer: IndexLayer;
  blockId: string;
  blockPosition: number;
  blockKind: BlockKind;
  /** registry.blockVariant: sets mode ("drop"/"pyramid"/"straight"), null for other kinds. */
  variant: string | null;
  exerciseId: ExerciseId;
};

export function indexRows(doc: WorkoutDoc, layer: IndexLayer): IndexRow[] {
  throw new Error("not implemented");
}

/** Sum of registry.estimateBlockSeconds; null if any block is open-ended. Shown on cards, used by search_workouts max_minutes. */
export function estimateSeconds(doc: WorkoutDoc, lib: Library): number | null {
  throw new Error("not implemented");
}

/**
 * Markdown view for MCP get_workout and the share/print view:
 *   ## Upper A (b1..b4 ids shown so Claude can address blocks)
 *   1. [b1] warmup - timed 45s/15s x 1: wall-angels (i1), db-halo (i2), dead-hang (i3)
 *   ...
 * Archived exercises are rendered "(archived)".
 */
export function docToMarkdown(doc: WorkoutDoc, lib: Library): string {
  throw new Error("not implemented");
}
