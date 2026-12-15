/**
 * THE list of block kinds. Adding a kind = one new file in shared/kinds/ + one entry in KINDS
 * (+ one editor in src/builder/kindEditors.tsx, which fails to compile until added).
 *
 * Everything kind-dependent outside shared/kinds goes through the functions below; they hold the
 * single correlated-union cast in the codebase, so no other file dispatches on `block.kind`.
 */
import { z } from "zod";
import type { ExerciseId, Library } from "../exercise";
import type { Segment } from "../runner/timeline";
import { amrap } from "./amrap";
import { emom } from "./emom";
import { free } from "./free";
import { type CreateInput, EditRejected, type KindModule, type PaletteEntry } from "./kind";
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

/** The one discriminated union, derived from KINDS (not a second hand-written list). */
export const BlockSchema: z.ZodType<Block> = z.discriminatedUnion(
  "kind",
  Object.values(KINDS).map((k) => k.schema) as unknown as [z.ZodObject<{ kind: z.ZodLiteral<BlockKind> }>],
) as unknown as z.ZodType<Block>;

// ---- dispatch: the only place that crosses from a Block to its module ----
// One cast, here. TS can't correlate KINDS[b.kind] with b's narrowed type (microsoft/TypeScript#30581).
type AnyKindModule = Pick<KindModule, "label" | "docs" | "palette" | "schema" | "patchSchema" | "prescriptionSchema"> & {
  create(input: CreateInput): Block;
  newItem(block: Block, exercise: ExerciseId, lib: Library): Record<string, unknown>;
  applyPatch(block: Block, patch: Record<string, unknown>): Block;
  applyPrescription(block: Block, current: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown>;
  publishProblems(block: Block, lib: Library): string[];
  compile(block: Block, lib: Library): Segment[];
  estimateSeconds(block: Block, lib: Library): number | null;
  summarize(block: Block, lib: Library): string[];
  variant(block: Block): string | null;
  facets(block: Block): string[];
};
const mod = (kind: BlockKind): AnyKindModule => KINDS[kind] as unknown as AnyKindModule;

export const compileBlock = (b: Block, lib: Library): Segment[] => mod(b.kind).compile(b, lib);
export const estimateBlockSeconds = (b: Block, lib: Library): number | null => mod(b.kind).estimateSeconds(b, lib);
export const summarizeBlock = (b: Block, lib: Library): string[] => mod(b.kind).summarize(b, lib);
export const blockPublishProblems = (b: Block, lib: Library): string[] => mod(b.kind).publishProblems(b, lib);
export const blockVariant = (b: Block): string | null => mod(b.kind).variant(b);
/** Labels shown beside the kind (sets: mode, superset / giant set). */
export const blockFacets = (b: Block): string[] => mod(b.kind).facets(b);

const issues = (e: z.ZodError): string => e.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

/** For ops.ts only. Parse `patch` with the kind's patchSchema, then applyPatch. Throws EditRejected on a bad patch. */
export const patchBlock = (b: Block, patch: unknown): Block => {
  const m = mod(b.kind);
  const parsed = m.patchSchema.safeParse(patch);
  if (!parsed.success) throw new EditRejected(`${b.id} (${b.kind}): ${issues(parsed.error)}`);
  return m.applyPatch(b, parsed.data as Record<string, unknown>);
};
/**
 * For ops.ts only. Merge over the item's current prescription (the kind's applyPrescription, a shallow merge unless the
 * kind generates fields), parse with the kind's prescriptionSchema, set it on the item.
 */
export const setItemPrescription = (b: Block, itemId: Item["id"], prescription: unknown): Block => {
  const at = b.items.findIndex((i) => i.id === itemId);
  if (at < 0) throw new EditRejected(`item ${itemId} is not in block ${b.id}`);
  const { id, exercise, ...current } = b.items[at]!;
  const m = mod(b.kind);
  let merged: Record<string, unknown>;
  try {
    merged = m.applyPrescription(b, current, prescription as Record<string, unknown>);
  } catch (e) {
    if (e instanceof EditRejected) throw new EditRejected(`item ${itemId} (${b.kind}): ${e.message}`);
    throw e;
  }
  const parsed = m.prescriptionSchema.safeParse(merged);
  if (!parsed.success) throw new EditRejected(`item ${itemId} (${b.kind}): ${issues(parsed.error)}`);
  const items = b.items.map((i, n) => (n === at ? { id, exercise, ...(parsed.data as object) } : i));
  return { ...b, items } as Block;
};
/** For ops.ts only. The prescription a new exercise gets in `b`. */
export const newItemIn = (b: Block, id: Item["id"], exercise: ExerciseId, lib: Library): Item =>
  ({ id, exercise, ...mod(b.kind).newItem(b, exercise, lib) }) as Item;

const PRESET_TO_KIND: ReadonlyMap<string, BlockKind> = (() => {
  const map = new Map<string, BlockKind>();
  for (const kind of BLOCK_KINDS) {
    for (const p of KINDS[kind].palette) {
      if (map.has(p.preset)) throw new Error(`palette preset "${p.preset}" is defined by both ${map.get(p.preset)} and ${kind}`);
      map.set(p.preset, kind);
    }
  }
  return map;
})();

/**
 * Create a block from a palette preset or a bare kind. `preset` wins: "drop" resolves to sets.
 * For ops.ts only.
 */
export const createBlock = (spec: { kind?: BlockKind; preset?: string }, input: Omit<CreateInput, "preset">): Block => {
  if (spec.preset !== undefined) {
    const kind = PRESET_TO_KIND.get(spec.preset);
    if (!kind) throw new EditRejected(`unknown preset "${spec.preset}"; presets: ${[...PRESET_TO_KIND.keys()].join(", ")}`);
    return mod(kind).create({ ...input, preset: spec.preset });
  }
  if (spec.kind === undefined) throw new EditRejected(`a block needs a kind or preset; kinds: ${BLOCK_KINDS.join(", ")}`);
  return mod(spec.kind).create(input);
};

// ---- builder and MCP metadata, derived ----

export type PaletteTile = PaletteEntry & { kind: BlockKind };
/** Builder palette, in KINDS order. Preset keys are unique across kinds (asserted at module load). */
export const PALETTE: readonly PaletteTile[] = BLOCK_KINDS.flatMap((kind) => KINDS[kind].palette.map((p) => ({ ...p, kind })));
export const kindLabel = (k: BlockKind): string => KINDS[k].label;

/**
 * Generated reference for the MCP edit_workout / create_workout descriptions and the
 * `worg://kinds` resource: every kind's docs + presets. Never hand-written elsewhere.
 */
export function kindsReference(): string {
  const sections = BLOCK_KINDS.map((kind) => {
    const k = KINDS[kind];
    const presets = k.palette.map((p) => `\`${p.preset}\` (${p.label}: ${p.blurb})`).join(", ");
    return `### ${k.label}\n${k.docs}\nPresets: ${presets}`;
  });
  return [
    "## Block kinds",
    "Every block has `id` (assigned), `kind`, optional `title` and `note`, and `items` (exercise ids plus the kind's item fields). Pick a kind with `kind` or a palette `preset`.",
    ...sections,
  ].join("\n\n");
}
