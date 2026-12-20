/**
 * The contract every block kind implements. A kind module is the ONLY place that knows a kind's
 * fields, its item prescription, its defaults, its cross-field rules, how it plays and how it reads.
 *
 * Structural edits (add/move/remove blocks and items, swap an exercise) are NOT here: they are
 * kind-agnostic and live once in workout/ops.ts. A kind only answers what those generic ops cannot:
 * "what does a fresh item look like in this block?", "how does this block play?".
 *
 * Internal to shared/kinds. Outside code reaches kinds only through registry.ts (biome
 * noRestrictedImports, see module-map.md), so nobody writes `switch (block.kind)` elsewhere.
 */
import { itemLimit } from "../itemLimits";
import { z } from "zod";
import { type ExerciseId, ExerciseIdSchema, type Library } from "../exercise";
import type { Segment } from "../runner/timeline";

export const BlockIdSchema = z.string().regex(/^b[1-9][0-9]*$/).brand<"BlockId">();
export type BlockId = z.infer<typeof BlockIdSchema>;
/** Unique across the whole doc (not per block), so moveItem between blocks keeps the id. */
export const ItemIdSchema = z.string().regex(/^i[1-9][0-9]*$/).brand<"ItemId">();
export type ItemId = z.infer<typeof ItemIdSchema>;

const envelope = {
  id: BlockIdSchema,
  /** "warmup", "strength", "finisher". Free text, shown as the block heading. */
  title: z.string().trim().max(60).optional(),
  note: z.string().max(1000).optional(),
};
const itemBase = { id: ItemIdSchema, exercise: ExerciseIdSchema };

/** The block type a kind's shapes produce: envelope + kind literal + flat fields + items with prescription. */
export type BlockOf<K extends string, F extends z.ZodRawShape, P extends z.ZodRawShape> = {
  id: BlockId;
  kind: K;
  title?: string;
  note?: string;
  items: ({ id: ItemId; exercise: ExerciseId } & InferShape<P>)[];
} & InferShape<F>;
/** z.infer of an object shape, except that an empty shape adds nothing (z.infer gives Record<string, never>, which no item satisfies). */
type InferShape<S extends z.ZodRawShape> = [keyof S] extends [never] ? unknown : z.infer<z.ZodObject<S>>;
export type ItemOf<B extends { items: unknown[] }> = B["items"][number];
/** Fields updateBlock may change: everything except id, kind and items. */
export type PatchOf<B> = Partial<Omit<B, "id" | "kind" | "items">>;
/** Fields setPrescription may change on one item. */
export type PrescriptionOf<B extends { items: unknown[] }> = Omit<ItemOf<B>, "id" | "exercise">;

/** A builder palette tile. "Drop set" and "Pyramid" are palette entries of `sets`, not kinds (decisions.md). */
export type PaletteEntry = {
  /** Stable key used by addBlock.preset and changeKind.preset, e.g. "drop". Unique across all kinds (checked in registry.ts). */
  preset: string;
  label: string;
  /** One line under the tile and in the generated MCP kinds reference. */
  blurb: string;
};

/** Input to `create`: ids are already allocated by ops.ts, the one id allocator. */
export type CreateInput = {
  id: BlockId;
  preset?: string;
  title?: string;
  items: { id: ItemId; exercise: ExerciseId }[];
};

/** What a kind file writes. Everything else on KindModule is derived by defineKind. */
export type KindSpec<K extends string, F extends z.ZodRawShape, P extends z.ZodRawShape, B = BlockOf<K, F, P>> = {
  kind: K;
  label: string;
  /** Markdown for the MCP kinds reference: fields, units, one JSON example. */
  docs: string;
  palette: readonly PaletteEntry[];
  /** The kind's own block fields (flat beside the envelope). */
  fields: F;
  /** The kind's per-item fields besides id/exercise. `{}` for kinds whose items are timed by the block. */
  prescription: P;
  /**
   * Cross-field rules (sets: straight needs exactly one target per item). Runs on every full parse,
   * which ops.ts does after every op, so no edit path can leave a doc that breaks it.
   */
  refine?: (block: B) => string[];

  create(input: CreateInput): B;
  /** Prescription for a newly added exercise (copy a sibling's when sensible). */
  newItem(block: B, exercise: ExerciseId, lib: Library): PrescriptionOf<B & { items: unknown[] }>;
  /** Override only when one field reshapes others (sets: mode switch rewrites item targets). Default: shallow merge. */
  applyPatch?(block: B, patch: PatchOf<B>): B;
  /**
   * setPrescription's merge, before the strict parse. Override only when one prescription field generates others
   * (sets: a `ladder` calculates `targets`). `patch` is unvalidated. Default: shallow merge over `current`.
   * May throw EditRejected for an edit that can't be applied.
   */
  applyPrescription?(block: B, current: PrescriptionOf<B & { items: unknown[] }>, patch: Record<string, unknown>): Record<string, unknown>;
  /** Readiness beyond structural validity (non-empty, at least one round). Drafts may fail these; publish may not. */
  publishProblems(block: B, lib: Library): string[];
  /** How the block plays. The player knows segments, never kinds. */
  compile(block: B, lib: Library): Segment[];
  /** null = open-ended (stopwatch free block, reps-only sets). */
  estimateSeconds(block: B, lib: Library): number | null;
  /**
   * Lines for MCP markdown and list cards: the block's settings line first, then exactly one line per item in item
   * order (docToMarkdown pairs them with item ids).
   */
  summarize(block: B, lib: Library): string[];
  /** Facet for the derived index: sets -> its mode, others -> null. */
  variant(block: B): string | null;
  /** Labels beside the kind wherever a block is shown (block card pills, help page): sets -> mode and superset / giant set. Default none. */
  facets?(block: B): string[];
};

export type KindModule<K extends string = string, F extends z.ZodRawShape = z.ZodRawShape, P extends z.ZodRawShape = z.ZodRawShape> =
  Required<Omit<KindSpec<K, F, P>, "refine">> & {
    /** Full block schema with `refine` attached. registry.ts folds these into the one discriminated union. */
    schema: z.ZodType<BlockOf<K, F, P>>;
    patchSchema: z.ZodType<PatchOf<BlockOf<K, F, P>>>;
    prescriptionSchema: z.ZodType<PrescriptionOf<BlockOf<K, F, P>>>;
  };

/**
 * The only way to build a KindModule. Builds the three schemas from the shapes so the envelope,
 * the patch shape and the prescription shape are each defined once.
 */
export function defineKind<K extends string, F extends z.ZodRawShape, P extends z.ZodRawShape>(
  spec: KindSpec<K, F, P>,
): KindModule<K, F, P> {
  const item = z.object({ ...itemBase, ...spec.prescription }).strict();
  const schema = z
    .object({ ...envelope, kind: z.literal(spec.kind), items: z.array(item).max(itemLimit(spec.kind)), ...spec.fields })
    .strict()
    .superRefine((b, ctx) => {
      for (const message of spec.refine?.(b as unknown as BlockOf<K, F, P>) ?? []) ctx.addIssue({ code: "custom", message });
    });
  // Built from default-free shapes: zod 4 `.partial()` keeps `.default()`, which would reset defaulted fields on every
  // updateBlock. Defaults live in `spec.create` only (kinds.test.ts parses {} through every patch schema).
  const patchSchema = z.object({ title: envelope.title, note: envelope.note, ...spec.fields }).partial().strict();
  const prescriptionSchema = z.object(spec.prescription).strict();
  const { refine: _refine, ...rest } = spec;
  return {
    ...rest,
    applyPatch: spec.applyPatch ?? ((b, p) => ({ ...b, ...p })),
    applyPrescription: spec.applyPrescription ?? ((_b, current, patch) => ({ ...current, ...patch })),
    facets: spec.facets ?? (() => []),
    schema: schema as unknown as KindModule<K, F, P>["schema"],
    patchSchema: patchSchema as unknown as KindModule<K, F, P>["patchSchema"],
    prescriptionSchema: prescriptionSchema as unknown as KindModule<K, F, P>["prescriptionSchema"],
  };
}

/** A structurally impossible edit (unknown id, bad patch). ops.ts turns it into an OpError naming the op. */
export class EditRejected extends Error {}

/** Item for step n when a kind cycles items A->B->C. */
export const cycle = <T>(items: readonly T[], n: number): T => items[n % items.length]!;
