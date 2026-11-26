/**
 * THE list of block kinds. Adding a kind = one new file in shared/kinds/ + one entry in KINDS
 * (+ one editor in src/builder/kindEditors.tsx, which fails to compile until added).
 *
 * Everything kind-dependent outside shared/kinds goes through the functions below; they hold the
 * single correlated-union cast in the codebase, so no other file dispatches on `block.kind`.
 */
import { z } from "zod";
import type { ExerciseId, Library } from "../exercise";
import type { Segment } from "../runner/program";
import { amrap } from "./amrap";
import { emom } from "./emom";
import { free } from "./free";
import type { CreateInput, PaletteEntry } from "./kind";
import { sets } from "./sets";
import { timed } from "./timed";

/** Order = builder palette order and MCP docs order. */
const KINDS = { free, timed, emom, amrap, sets } as const;

export type BlockKind = keyof typeof KINDS;
export const BLOCK_KINDS = Object.keys(KINDS) as BlockKind[];
export const BlockKindSchema = z.enum(BLOCK_KINDS as [BlockKind, ...BlockKind[]]);

/** Block type per kind, inferred from each module's schema. */
export type BlockByKind = { [K in BlockKind]: z.infer<(typeof KINDS)[K]["schema"]> };
/** The block union. Every consumer types against this; narrowing on `kind` works as usual. */
export type Block = BlockByKind[BlockKind];
export type Item = Block["items"][number];

/**
 * The one discriminated union, derived from KINDS (not a second hand-written list).
 * TODO: z.discriminatedUnion("kind", Object.values(KINDS).map((k) => k.schema) as [..]) with one tuple cast.
 */
export const BlockSchema: z.ZodType<Block> = undefined as never;

// ---- dispatch: the only place that crosses from a Block to its module ----
// TODO: const mod = <K extends BlockKind>(b: BlockByKind[K]) => KINDS[b.kind] as unknown as KindModule<K, ...>
// One cast, here. TS can't correlate KINDS[b.kind] with b's narrowed type (microsoft/TypeScript#30581).

export const compileBlock = (b: Block, lib: Library): Segment[] => {
  throw new Error("not implemented");
};
export const estimateBlockSeconds = (b: Block, lib: Library): number | null => {
  throw new Error("not implemented");
};
export const summarizeBlock = (b: Block, lib: Library): string[] => {
  throw new Error("not implemented");
};
export const blockPublishProblems = (b: Block, lib: Library): string[] => {
  throw new Error("not implemented");
};
export const blockVariant = (b: Block): string | null => {
  throw new Error("not implemented");
};

/** For ops.ts only. Parse `patch` with the kind's patchSchema, then applyPatch. Throws OpError on a bad patch. */
export const patchBlock = (b: Block, patch: unknown): Block => {
  throw new Error("not implemented");
};
/** For ops.ts only. Parse with the kind's prescriptionSchema and set it on the item. */
export const setItemPrescription = (b: Block, itemId: Item["id"], prescription: unknown): Block => {
  throw new Error("not implemented");
};
/** For ops.ts only. The prescription a new exercise gets in `b`. */
export const newItemIn = (b: Block, id: Item["id"], exercise: ExerciseId, lib: Library): Item => {
  throw new Error("not implemented");
};

/**
 * Create a block from a palette preset or a bare kind. `preset` wins: "drop" resolves to sets.
 * For ops.ts only.
 */
export const createBlock = (spec: { kind?: BlockKind; preset?: string }, input: Omit<CreateInput, "preset">): Block => {
  // TODO: kind = spec.preset ? PRESET_TO_KIND[spec.preset] : spec.kind; error when neither / unknown preset.
  throw new Error("not implemented");
};

// ---- builder and MCP metadata, derived ----

export type PaletteTile = PaletteEntry & { kind: BlockKind };
/** Builder palette, in KINDS order. Preset keys are unique across kinds (asserted at module load). */
export const PALETTE: readonly PaletteTile[] = [];
export const kindLabel = (k: BlockKind): string => KINDS[k].label;

/**
 * Generated reference for the MCP edit_workout / create_workout descriptions and the
 * `worg://kinds` resource: every kind's docs + presets. Never hand-written elsewhere.
 */
export function kindsReference(): string {
  throw new Error("not implemented");
}
