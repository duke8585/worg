/**
 * Everything derived from a doc: index rows, duration estimate, text rendering.
 * The doc is the source of truth; nothing here is stored except index rows, which worker/workouts.ts
 * rewrites in the same D1 batch as the doc they come from (so they can't drift) and which
 * `rebuildIndex` can regenerate wholesale after an index-shape change.
 */
import { type ExerciseId, exerciseLabel, type Library } from "../exercise";
import { type BlockKind, blockVariant, estimateBlockSeconds, kindLabel, summarizeBlock } from "../kinds/registry";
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
  /** Primary key part of `workout_exercises` (migrations/0001_init.sql). */
  itemId: string;
  blockPosition: number;
  blockKind: BlockKind;
  /** registry.blockVariant: sets mode ("drop"/"pyramid"/"straight"), null for other kinds. */
  variant: string | null;
  exerciseId: ExerciseId;
};

export function indexRows(doc: WorkoutDoc, layer: IndexLayer): IndexRow[] {
  return doc.blocks.flatMap((b, blockPosition) => {
    const variant = blockVariant(b);
    return b.items.map((i) => ({ layer, blockId: b.id, itemId: i.id, blockPosition, blockKind: b.kind, variant, exerciseId: i.exercise }));
  });
}

/** Sum of registry.estimateBlockSeconds; null if any block is open-ended. Shown on cards, used by search_workouts max_minutes. */
export function estimateSeconds(doc: WorkoutDoc, lib: Library): number | null {
  let total = 0;
  for (const b of doc.blocks) {
    const s = estimateBlockSeconds(b, lib);
    if (s === null) return null;
    total += s;
  }
  return total;
}

/**
 * Markdown view for MCP get_workout and the share/print view:
 *   ## Upper A (b1..b4 ids shown so Claude can address blocks)
 *   1. [b1] warmup - timed 45s/15s x 1: wall-angels (i1), db-halo (i2), dead-hang (i3)
 *   ...
 * Archived exercises are rendered "(archived)".
 */
export function docToMarkdown(doc: WorkoutDoc, lib: Library): string {
  const out = [`## ${doc.name}`];
  if (doc.focus) out.push(doc.focus);
  if (doc.notes) out.push("", doc.notes);
  out.push("");
  for (const [n, b] of doc.blocks.entries()) {
    const [settings, ...itemLines] = summarizeBlock(b, lib);
    const title = b.title ? `${b.title} · ` : "";
    out.push(`${n + 1}. [${b.id}] ${title}${kindLabel(b.kind)}: ${settings}`);
    if (b.note) out.push(`   ${b.note}`);
    for (const [k, i] of b.items.entries()) out.push(`   - [${i.id}] ${itemLines[k] ?? exerciseLabel(lib, i.exercise)}`);
  }
  return out.join("\n");
}
