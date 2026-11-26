/**
 * Edit operations: the one edit semantics shared by the builder (dispatches on every interaction)
 * and MCP (edit_workout(ops)). Also how docs are BUILT: buildDoc runs addBlock ops, so a
 * create_workout and a builder session can't disagree about defaults or validation.
 *
 * Properties:
 * - Pure and deterministic: (doc, ops, lib) -> doc. No clock, no randomness (fillers resolve to
 *   addItems BEFORE an op is formed), no id generator: ids are "b<n>"/"i<n>" with n = 1 + max in doc.
 * - All-or-nothing: a batch either applies fully or returns the first failing op's index and message.
 * - Closed: the doc is re-parsed with WorkoutDocSchema after every op, so no op (and no kind's
 *   applyPatch) can produce a doc that breaks a schema or a kind's refine rule.
 * - Kind-agnostic: structure is handled here; anything kind-specific is delegated to registry
 *   (createBlock, patchBlock, setItemPrescription, newItemIn). There is no `switch (kind)` here.
 */
import { z } from "zod";
import { ExerciseIdSchema, type Library } from "../exercise";
import { BlockIdSchema, ItemIdSchema } from "../kinds/kind";
import { BlockKindSchema } from "../kinds/registry";
import { BlockInputSchema, type WorkoutDoc, type WorkoutDocInput } from "./doc";

/** Position in a list. Omitted = append. Out-of-range is clamped (dragging past the end is not an error). */
const At = z.number().int().min(0).optional();

export const EditOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setMeta"), name: z.string().trim().min(1).max(80).optional(), focus: z.string().max(120).optional(), notes: z.string().max(4000).optional() }),
  /** Full authoring form: `{preset:"drop"}` from a palette tile, or a complete block from Claude. */
  z.object({ op: z.literal("addBlock"), at: At, block: BlockInputSchema }),
  z.object({ op: z.literal("removeBlock"), blockId: BlockIdSchema }),
  z.object({ op: z.literal("moveBlock"), blockId: BlockIdSchema, to: z.number().int().min(0) }),
  /** Title, note and any kind field (`rounds`, `mode`, `restSeconds`, ...). Validated by the kind's patch schema. */
  z.object({ op: z.literal("updateBlock"), blockId: BlockIdSchema, patch: z.record(z.string(), z.unknown()) }),
  /** Same exercises, new kind (or preset). Prescriptions reset to the new kind's defaults; title/note kept. */
  z.object({ op: z.literal("changeKind"), blockId: BlockIdSchema, kind: BlockKindSchema.optional(), preset: z.string().optional() }),
  z.object({ op: z.literal("addItems"), blockId: BlockIdSchema, exercises: z.array(ExerciseIdSchema).min(1).max(20), at: At }),
  /** Item ids are unique across the doc, so items are addressed without their block. */
  z.object({ op: z.literal("removeItem"), itemId: ItemIdSchema }),
  /** Within or across blocks. Across kinds the item gets the target block's default prescription. */
  z.object({ op: z.literal("moveItem"), itemId: ItemIdSchema, toBlockId: BlockIdSchema, at: At }),
  /** Swap the exercise, keep the prescription ("use trx-row instead of db-row"). */
  z.object({ op: z.literal("replaceItem"), itemId: ItemIdSchema, exercise: ExerciseIdSchema }),
  /** Targets/sets of one item. Shape is the block kind's prescription (sets: {sets, targets}; emom/amrap: {target}). */
  z.object({ op: z.literal("setPrescription"), itemId: ItemIdSchema, prescription: z.record(z.string(), z.unknown()) }),
]);
export type EditOp = z.infer<typeof EditOpSchema>;

export type OpError = { opIndex: number; message: string };
export type ApplyResult =
  | { ok: true; doc: WorkoutDoc; /** ids allocated by this batch, in op order: lets the builder select what it just added and Claude refer to it. */ created: string[] }
  | { ok: false; error: OpError };

/**
 * Apply a batch. `lib` is needed by kinds' newItem (copying a sensible default for a timed exercise)
 * and to reject exercise ids that don't exist; archived ids are allowed but stay archived.
 */
export function applyOps(doc: WorkoutDoc, ops: readonly EditOp[], lib: Library): ApplyResult {
  // TODO:
  //   let d = structuredClone(doc); const created = []
  //   for (const [i, op] of ops.entries()):
  //     try d = applyOne(d, op, lib, created) catch (e: OpRejection) return { ok:false, error:{ opIndex:i, message:e.message } }
  //     const parsed = WorkoutDocSchema.safeParse(d)        // after EVERY op, so the error names the op
  //     if (!parsed.success) return { ok:false, error:{ opIndex:i, message: humanize(parsed.error) } }
  //   Per-op parsing is affordable (docs are <= 30 blocks) and possible because every op leaves a valid
  //   doc: the only multi-field reshaping (sets mode) happens inside one op via the kind's applyPatch.
  //   Unknown exercise ids -> error naming them and pointing at search_exercises.
  throw new Error("not implemented");
}

/** Create a doc from authoring input: emptyDoc(meta) + one addBlock per block. Same validation as edits. */
export function buildDoc(input: WorkoutDocInput, lib: Library): ApplyResult {
  throw new Error("not implemented");
}

// TODO applyOne(d, op, lib, created): switch (op.op) — exhaustive with `satisfies never` default.
//   addBlock:   id = nextBlockId(d); items = input.items.map(x => ({ id: nextItemId, exercise })) ;
//               b = registry.createBlock({kind, preset}, {id, title, items})
//               b = registry.patchBlock(b, rest-of-input-fields)        // kind fields like minutes/mode
//               for item inputs with extra fields: b = registry.setItemPrescription(b, itemId, extras)
//               insert at clamp(at)
//   updateBlock: registry.patchBlock(block, op.patch)   // kind owns validation + reshaping (sets mode)
//   changeKind:  registry.createBlock({kind, preset}, {id: same, title: same, items: same ids/exercises}); keep note
//   addItems:    for each exercise: registry.newItemIn(block, nextItemId(d), exercise, lib)
//   moveItem:    same kind ? keep prescription : registry.newItemIn(target, item.id, item.exercise, lib)
//   replaceItem / removeItem / moveBlock / removeBlock / setMeta: plain structural edits
//   setPrescription: registry.setItemPrescription(block, itemId, op.prescription)

/** "b<n>" with n = 1 + highest existing; deterministic so replays and tests are stable. */
export function nextBlockId(doc: WorkoutDoc): string {
  throw new Error("not implemented");
}
/** "i<n>" with n = 1 + highest existing item id anywhere in the doc. */
export function nextItemId(doc: WorkoutDoc): string {
  throw new Error("not implemented");
}
