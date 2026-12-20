/**
 * The workout document: the aggregate, read and written whole.
 *
 * Two shapes, on purpose:
 *   WorkoutDocInput  authoring form (create_workout, seed, "big rewrite"): no ids, presets allowed,
 *                    prescriptions optional. Turned into a doc by running addBlock ops (ops.ts), so
 *                    creation and editing share one semantics.
 *   WorkoutDoc       stored form: ids allocated, every block complete per its kind schema.
 *
 * `schemaVersion` lives INSIDE the JSON, so every persisted copy (D1 draft, revision rows, IndexedDB
 * cache) is self-describing and goes through the same readDoc(). There is no separate column to keep in sync.
 */
import { MAX_BLOCK_ITEMS } from "../itemLimits";
import { NOTES_MARKDOWN } from "../markdown";
import { z } from "zod";
import { type ExerciseId, ExerciseIdSchema, type Library } from "../exercise";
import { type Block, BlockKindSchema, BlockSchema, blockPublishProblems } from "../kinds/registry";

export const CURRENT_SCHEMA_VERSION = 2 as const;

const meta = {
  name: z.string().trim().min(1).max(80),
  /** One line: "Horizontal push, vertical pull". */
  focus: z.string().trim().max(120).optional(),
  notes: z.string().max(4000).describe(NOTES_MARKDOWN).optional(),
};

/** Workout ids are plain slugs (worker/slug.ts): program slots, sessions and MCP tools take them. */
export const WorkoutIdSchema = z.string().min(1).max(80);

export const WorkoutDocSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    ...meta,
    blocks: z.array(BlockSchema).max(30),
  })
  .strict()
  .superRefine((doc, ctx) => {
    // Item ids are unique across the WHOLE doc: ops address items by id alone.
    const blocks = new Set<string>();
    const items = new Set<string>();
    for (const b of doc.blocks) {
      if (blocks.has(b.id)) ctx.addIssue({ code: "custom", message: `duplicate block id ${b.id}` });
      blocks.add(b.id);
      for (const i of b.items) {
        if (items.has(i.id)) ctx.addIssue({ code: "custom", message: `duplicate item id ${i.id}` });
        items.add(i.id);
      }
    }
  });
export type WorkoutDoc = z.infer<typeof WorkoutDocSchema>;
export type WorkoutMeta = Pick<WorkoutDoc, "name" | "focus" | "notes">;

/**
 * An item in authoring form: a bare exercise id, or the id plus any prescription fields of the
 * block's kind (validated by that kind when the block is built).
 */
export const ItemInputSchema = z.union([
  ExerciseIdSchema,
  z.looseObject({ exercise: ExerciseIdSchema }),
]);
/**
 * A block in authoring form. `kind` or `preset` (palette key, e.g. "drop") picks the kind; every
 * other field is a kind field, validated by that kind's patch schema. Loose here because the kind
 * is not known until `kind`/`preset` is read; strictness comes from the kind schemas downstream.
 */
export const BlockInputSchema = z.looseObject({
  kind: BlockKindSchema.optional(),
  preset: z.string().optional(),
  title: z.string().optional(),
  note: z.string().optional(),
  items: z.array(ItemInputSchema).max(MAX_BLOCK_ITEMS).optional(),
});
export type BlockInput = z.infer<typeof BlockInputSchema>;

export const WorkoutDocInputSchema = z.object({ ...meta, blocks: z.array(BlockInputSchema).max(30).default([]) });
export type WorkoutDocInput = z.infer<typeof WorkoutDocInputSchema>;

/** A doc that passed publish checks. The revision insert in worker/workouts.ts only accepts this, so a draft can't be published unchecked. */
export type PublishableDoc = WorkoutDoc & { readonly __publishable: unique symbol };

export type DocProblem = { blockId?: Block["id"]; message: string };

/**
 * Readiness for publish: at least one block, every block's kind-specific publishProblems empty,
 * every referenced exercise exists (archived is allowed: decisions.md, it renders as archived).
 */
export function checkPublishable(doc: WorkoutDoc, lib: Library): { ok: true; doc: PublishableDoc } | { ok: false; problems: DocProblem[] } {
  const problems: DocProblem[] = [];
  if (doc.blocks.length === 0) problems.push({ message: "add at least one block" });
  for (const b of doc.blocks) for (const message of blockPublishProblems(b, lib)) problems.push({ blockId: b.id, message });
  const unknown = unknownExercises(doc, lib);
  if (unknown.length > 0) problems.push({ message: `unknown exercises: ${unknown.join(", ")}` });
  return problems.length === 0 ? { ok: true, doc: doc as PublishableDoc } : { ok: false, problems };
}

/** Exercise ids the doc references, in order of first use. Used by the index, fillers' no-dupe rule and reference checks. */
export function exerciseIds(doc: WorkoutDoc): ExerciseId[] {
  return [...new Set(doc.blocks.flatMap((b) => b.items.map((i) => i.exercise)))];
}

/** Ids not in the library at all (typos, never-existed). Writes reject these; archived ids are fine. */
export function unknownExercises(doc: WorkoutDoc, lib: Library): ExerciseId[] {
  return exerciseIds(doc).filter((id) => !lib.has(id));
}

export const emptyDoc = (m: WorkoutMeta): WorkoutDoc => ({ schemaVersion: CURRENT_SCHEMA_VERSION, ...m, blocks: [] });
