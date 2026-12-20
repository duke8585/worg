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
import { MAX_BLOCK_ITEMS } from "../itemLimits";
import { NOTES_MARKDOWN } from "../markdown";
import { z } from "zod";
import { ExerciseIdSchema, type Library } from "../exercise";
import { type BlockId, BlockIdSchema, EditRejected, type ItemId, ItemIdSchema } from "../kinds/kind";
import { type Block, BlockKindSchema, BlockSchema, createBlock, type Item, newItemIn, patchBlock, setItemPrescription } from "../kinds/registry";
import { BlockInputSchema, emptyDoc, unknownExercises, type WorkoutDoc, type WorkoutDocInput, WorkoutDocInputSchema, WorkoutDocSchema } from "./doc";

/** Position in a list. Omitted = append. Out-of-range is clamped (dragging past the end is not an error). */
const At = z.number().int().min(0).optional();

export const EditOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("setMeta"), name: z.string().trim().min(1).max(80).optional(), focus: z.string().max(120).optional(), notes: z.string().max(4000).describe(NOTES_MARKDOWN).optional() }),
  /** Full authoring form: `{preset:"drop"}` from a palette tile, or a complete block from Claude. */
  z.object({ op: z.literal("addBlock"), at: At, block: BlockInputSchema }),
  z.object({ op: z.literal("removeBlock"), blockId: BlockIdSchema }),
  z.object({ op: z.literal("moveBlock"), blockId: BlockIdSchema, to: z.number().int().min(0) }),
  /** Title, note and any kind field (`rounds`, `mode`, `restSeconds`, ...). Validated by the kind's patch schema. */
  z.object({ op: z.literal("updateBlock"), blockId: BlockIdSchema, patch: z.record(z.string(), z.unknown()) }),
  /** Same exercises, new kind (or preset). Prescriptions reset to the new kind's defaults; title/note kept. */
  z.object({ op: z.literal("changeKind"), blockId: BlockIdSchema, kind: BlockKindSchema.optional(), preset: z.string().optional() }),
  z.object({ op: z.literal("addItems"), blockId: BlockIdSchema, exercises: z.array(ExerciseIdSchema).min(1).max(MAX_BLOCK_ITEMS), at: At }),
  /** Item ids are unique across the doc, so items are addressed without their block. */
  z.object({ op: z.literal("removeItem"), itemId: ItemIdSchema }),
  /** Within or across blocks. The item keeps its prescription if the target block accepts it, else it gets the target's default (another kind, or a sets mode with a different target rule). */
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
  let d = structuredClone(doc);
  const created: string[] = [];
  for (const [opIndex, op] of ops.entries()) {
    try {
      d = applyOne(d, op, lib, created);
    } catch (e) {
      if (e instanceof EditRejected) return { ok: false, error: { opIndex, message: e.message } };
      throw e;
    }
    // After EVERY op, so the error names the op. Affordable: docs are <= 30 blocks.
    const parsed = WorkoutDocSchema.safeParse(d);
    if (!parsed.success) return { ok: false, error: { opIndex, message: humanize(parsed.error) } };
    d = parsed.data;
    const unknown = unknownExercises(d, lib);
    if (unknown.length > 0) return { ok: false, error: { opIndex, message: `unknown exercise ids: ${unknown.join(", ")}. Find ids with search_exercises, or create the exercise first.` } };
  }
  return { ok: true, doc: d, created };
}

/**
 * Create a doc from authoring input: emptyDoc(meta) + one addBlock per block. Same validation as edits.
 * Block i is op i, so an error's opIndex names the failing block; opIndex -1 means the input itself (meta) is invalid.
 */
export function buildDoc(input: WorkoutDocInput, lib: Library): ApplyResult {
  const parsed = WorkoutDocInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: { opIndex: -1, message: humanize(parsed.error) } };
  const { name, focus, notes, blocks } = parsed.data;
  const start = emptyDoc({ name, ...(focus === undefined ? {} : { focus }), ...(notes === undefined ? {} : { notes }) });
  return applyOps(
    start,
    blocks.map((block) => ({ op: "addBlock", block })),
    lib,
  );
}

const humanize = (e: z.ZodError): string =>
  e.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

const clamp = (at: number | undefined, length: number): number => (at === undefined ? length : Math.min(at, length));
const insertAt = <T>(list: readonly T[], at: number | undefined, ...xs: T[]): T[] => {
  const n = clamp(at, list.length);
  return [...list.slice(0, n), ...xs, ...list.slice(n)];
};

function findBlock(d: WorkoutDoc, id: string): { block: Block; index: number } {
  const index = d.blocks.findIndex((b) => b.id === id);
  if (index < 0) throw new EditRejected(`no block ${id}; block ids: ${d.blocks.map((b) => b.id).join(", ") || "none"}`);
  return { block: d.blocks[index]!, index };
}
function findItem(d: WorkoutDoc, id: string): { block: Block; index: number; item: Item } {
  for (const [index, block] of d.blocks.entries()) {
    const item = block.items.find((i) => i.id === id);
    if (item) return { block, index, item };
  }
  throw new EditRejected(`no item ${id}`);
}
const withBlock = (d: WorkoutDoc, index: number, block: Block): WorkoutDoc => ({ ...d, blocks: d.blocks.map((b, n) => (n === index ? block : b)) });
const withoutItem = (b: Block, id: string): Block => ({ ...b, items: b.items.filter((i) => i.id !== id) }) as Block;
const withItem = (b: Block, item: Item, at?: number): Block => ({ ...b, items: insertAt(b.items as Item[], at, item) }) as Block;

/** One op. Throws EditRejected for an impossible edit; validation of the result is applyOps's job. */
function applyOne(d: WorkoutDoc, op: EditOp, lib: Library, created: string[]): WorkoutDoc {
  switch (op.op) {
    case "setMeta": {
      const { op: _, ...meta } = op;
      return { ...d, ...Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)) };
    }
    case "addBlock": {
      const { kind, preset, title, note, items = [], ...fields } = op.block;
      const id = nextBlockId(d) as BlockId;
      created.push(id);
      let n = idNumber(nextItemId(d));
      const inputs = items.map((x) => (typeof x === "string" ? { exercise: x } : x));
      const withIds = inputs.map(({ exercise, ...prescription }) => {
        const itemId = `i${n++}` as ItemId;
        created.push(itemId);
        return { id: itemId, exercise, prescription };
      });
      let block = createBlock({ kind, preset }, { id, ...(title === undefined ? {} : { title }), items: withIds.map(({ id, exercise }) => ({ id, exercise })) });
      const patch = { ...fields, ...(note === undefined ? {} : { note }) };
      if (Object.keys(patch).length > 0) block = patchBlock(block, patch);
      for (const item of withIds) if (Object.keys(item.prescription).length > 0) block = setItemPrescription(block, item.id, item.prescription);
      return { ...d, blocks: insertAt(d.blocks, op.at, block) };
    }
    case "removeBlock": {
      const { block } = findBlock(d, op.blockId);
      return { ...d, blocks: d.blocks.filter((b) => b !== block) };
    }
    case "moveBlock": {
      const { block } = findBlock(d, op.blockId);
      return { ...d, blocks: insertAt(d.blocks.filter((b) => b !== block), op.to, block) };
    }
    case "updateBlock": {
      const { block, index } = findBlock(d, op.blockId);
      return withBlock(d, index, patchBlock(block, op.patch));
    }
    case "changeKind": {
      const { block, index } = findBlock(d, op.blockId);
      const items = block.items.map(({ id, exercise }) => ({ id, exercise }));
      let next = createBlock({ kind: op.kind, preset: op.preset }, { id: block.id, ...(block.title === undefined ? {} : { title: block.title }), items });
      if (block.note !== undefined) next = { ...next, note: block.note };
      return withBlock(d, index, next);
    }
    case "addItems": {
      const { block, index } = findBlock(d, op.blockId);
      let next = block;
      let n = idNumber(nextItemId(d));
      for (const [k, exercise] of op.exercises.entries()) {
        const id = `i${n++}` as ItemId;
        created.push(id);
        next = withItem(next, newItemIn(next, id, exercise, lib), op.at === undefined ? undefined : op.at + k);
      }
      return withBlock(d, index, next);
    }
    case "removeItem": {
      const { block, index } = findItem(d, op.itemId);
      return withBlock(d, index, withoutItem(block, op.itemId));
    }
    case "moveItem": {
      const { block: from, index: fromIndex, item } = findItem(d, op.itemId);
      const removed = withBlock(d, fromIndex, withoutItem(from, op.itemId));
      const { block: to, index: toIndex } = findBlock(removed, op.toBlockId);
      // Keep the prescription when the target block accepts it (same kind, and for sets the same mode's target rule);
      // otherwise the item gets the target block's default, as a newly added exercise would.
      const kept = to.kind === from.kind ? withItem(to, item, op.at) : null;
      const next = kept && BlockSchema.safeParse(kept).success ? kept : withItem(to, newItemIn(to, item.id, item.exercise, lib), op.at);
      return withBlock(removed, toIndex, next);
    }
    case "replaceItem": {
      const { block, index } = findItem(d, op.itemId);
      return withBlock(d, index, { ...block, items: block.items.map((i) => (i.id === op.itemId ? { ...i, exercise: op.exercise } : i)) } as Block);
    }
    case "setPrescription": {
      const { block, index } = findItem(d, op.itemId);
      return withBlock(d, index, setItemPrescription(block, op.itemId, op.prescription));
    }
    default:
      return op satisfies never;
  }
}

const idNumber = (id: string): number => Number(id.slice(1));
const maxId = (ids: readonly string[]): number => ids.reduce((m, id) => Math.max(m, idNumber(id)), 0);

/** "b<n>" with n = 1 + highest existing; deterministic so replays and tests are stable. */
export function nextBlockId(doc: WorkoutDoc): string {
  return `b${maxId(doc.blocks.map((b) => b.id)) + 1}`;
}
/** "i<n>" with n = 1 + highest existing item id anywhere in the doc. */
export function nextItemId(doc: WorkoutDoc): string {
  return `i${maxId(doc.blocks.flatMap((b) => b.items.map((i) => i.id))) + 1}`;
}
