/**
 * The program document: an ordered rotation of workouts, "if you feel like training, do the next thing".
 *
 * Lighter than a workout on purpose (decisions.md "Programs", 2026-12-14): one JSON doc per program, edits go live, no
 * draft, publish or revisions. Same doc discipline otherwise: `schemaVersion` inside the JSON, stored JSON read only through
 * readProgramDoc (upcast, then parse), pure ops in ops.ts shared by the SPA and MCP.
 *
 * Two shapes, as for workouts:
 *   ProgramDocInput  authoring form (create_program, seed): slots are workout ids or {workout, label}, no slot ids.
 *   ProgramDoc       stored form: slot ids allocated from `slotSeq`.
 *
 * Where a person stands is NOT in here: it is derived from their sessions (progress.ts).
 *
 * schemaVersion 2 (decisions.md "Programs", plans): optional `sections` (weeks), and per slot an optional `note` and
 * `overrides` (changes to the slot's workout for that run, replayed by overrides.ts). The step from 1 is the identity:
 * every new field is optional; the bump makes an older SPA build prompt to reload instead of failing `.strict()`.
 */
import { z } from "zod";
import { NOTES_MARKDOWN } from "../markdown";
import { readVersioned, type Steps } from "../storedDoc";
import { ExerciseIdSchema } from "../exercise";
import { BlockIdSchema, ItemIdSchema } from "../kinds/kind";
import { BlockKindSchema } from "../kinds/registry";
import { WorkoutIdSchema } from "../workout/doc";

export const CURRENT_PROGRAM_SCHEMA_VERSION = 2 as const;

/** Step to version N, keyed by N. 2: sections, slot notes and overrides, all optional, so the step only bumps the version. */
export const PROGRAM_STEPS: Steps = { 2: (doc) => ({ ...doc, schemaVersion: 2 }) };

export const ProgramIdSchema = z.string().min(1).max(80);

/**
 * "s<n>". Allocated from the doc's `slotSeq` counter and NEVER reused, unlike block/item ids (1 + max in doc).
 * Sessions outlive slots: if a removed s3 were handed out again, old sessions tagged s3 would anchor a person's
 * position to an unrelated slot.
 */
export const SlotIdSchema = z.string().regex(/^s[1-9]\d*$/, "a slot id like s3");
export type SlotId = z.infer<typeof SlotIdSchema>;

export const LabelSchema = z.string().trim().min(1).max(24).describe('Short chip shown with the slot: "A", "Mon", "W3 D2". Display only.');

/** Free text shown with a slot or a section and in the runner. Never computed on. */
export const PlanNoteSchema = z.string().trim().min(1).max(200);

/**
 * The block fields an updateBlock override may set: the kinds' plain numbers (shared/kinds/*.ts `fields`). Anything else
 * (sets `mode`, title, note) changes the block's structure or meaning, so it is an edit of the workout, not an override:
 * a sets mode switch rewrites every item's prescription, which an override line could not show.
 */
export const BLOCK_NUMBER_FIELDS = ["rounds", "restSeconds", "roundRestSeconds", "minutes", "workSeconds", "intervalSeconds", "targetMinutes"] as const;
export type BlockNumberField = (typeof BLOCK_NUMBER_FIELDS)[number];
const BlockPatchSchema = z
  .record(z.string(), z.unknown())
  .superRefine((patch, ctx) => {
    const entries = Object.entries(patch);
    if (entries.length === 0) ctx.addIssue({ code: "custom", message: "an updateBlock override needs at least one field" });
    for (const [key, value] of entries) {
      if (!(BLOCK_NUMBER_FIELDS as readonly string[]).includes(key))
        ctx.addIssue({ code: "custom", message: `an updateBlock override may only set ${BLOCK_NUMBER_FIELDS.join(", ")}; "${key}" changes the block itself, so edit the workout instead` });
      else if (typeof value !== "number") ctx.addIssue({ code: "custom", message: `"${key}" must be a number` });
    }
  });

/**
 * A change to the slot's workout for runs of that slot: a whitelisted workout EditOp plus a guard `for`, what the
 * addressed thing was when the override was written (the item's exercise id, the block's kind). Replayed on the live
 * published workout every run (overrides.ts); when the guard or the op fails, the override is skipped and shown as stale.
 */
export const OverrideSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("setPrescription"),
      itemId: ItemIdSchema,
      for: ExerciseIdSchema.describe("The exercise id the item has now (get_workout); the override is skipped if the item later holds another one."),
      prescription: z.record(z.string(), z.unknown()).describe("As edit_workout setPrescription: the block kind's item fields, merged over the item's own."),
    })
    .strict(),
  z
    .object({
      op: z.literal("updateBlock"),
      blockId: BlockIdSchema,
      for: BlockKindSchema.describe("The block's kind now; the override is skipped if the block later has another kind."),
      patch: BlockPatchSchema.describe(`Numbers only, as edit_workout updateBlock takes them for the block's kind: ${BLOCK_NUMBER_FIELDS.join(", ")}.`),
    })
    .strict(),
]);
export type Override = z.infer<typeof OverrideSchema>;
export const MAX_OVERRIDES = 20;

export const SlotSchema = z
  .object({
    id: SlotIdSchema,
    /** Live reference: the workout's current published revision is what the slot plays (sessions pin the revision). */
    workout: WorkoutIdSchema,
    label: LabelSchema.optional(),
    note: PlanNoteSchema.optional(),
    /** Absent when empty (ops normalize [] away). */
    overrides: z.array(OverrideSchema).min(1).max(MAX_OVERRIDES).optional(),
  })
  .strict();
export type Slot = z.infer<typeof SlotSchema>;

/** What follows the last slot. Validated in TS only (growing enum, see migrations/0001_init.sql header). */
export const ProgramModeSchema = z
  .enum(["loop", "once"])
  .describe("loop: A, B, A, B ... forever (a rotation). once: a finite plan (e.g. 8 weeks x 3 = 24 slots) that is finished after its last slot.");
export type ProgramMode = z.infer<typeof ProgramModeSchema>;

/** Slots per program. A finite 8-week plan at 3 a week is 24; 120 leaves room without letting a doc grow unbounded. */
export const MAX_SLOTS = 120;

/** Sections per program (weeks, phases). */
export const MAX_SECTIONS = 60;
export const SectionTitleSchema = z.string().trim().min(1).max(40);

/**
 * A heading over a run of slots ("Week 2"): from its `from` slot to the slot before the next section's `from`. Slots
 * before the first section belong to none. Sections are ordered by their slot's position and start at distinct slots.
 */
export const SectionSchema = z.object({ from: SlotIdSchema, title: SectionTitleSchema, note: PlanNoteSchema.optional() }).strict();
export type Section = z.infer<typeof SectionSchema>;

export const RHYTHM_DESCRIPTION =
  'A soft week suggestion in plain words, e.g. "Mon+Tue A, Wed rest, Thu+Fri B, Sun rest". Advisory only: it is shown on the program card, the order of the slots alone decides what is next. Set it whenever you create a program.';

/**
 * The program's own fields, shared by the stored doc, the authoring input and the setMeta op (ops.ts, which makes them
 * optional and lets null clear rhythm and notes). rhythm and notes are optional in the doc.
 */
export const meta = {
  name: z.string().trim().min(1).max(80),
  rhythm: z.string().trim().min(1).max(200).describe(RHYTHM_DESCRIPTION),
  notes: z.string().max(4000).describe(NOTES_MARKDOWN),
  mode: ProgramModeSchema,
};

export const ProgramDocSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_PROGRAM_SCHEMA_VERSION),
    name: meta.name,
    rhythm: meta.rhythm.optional(),
    notes: meta.notes.optional(),
    mode: meta.mode,
    /** Highest slot number ever allocated in this doc. Only grows. */
    slotSeq: z.number().int().min(0),
    /** The order IS the program. The same workout may sit in several slots (A, B, A, C). */
    slots: z.array(SlotSchema).max(MAX_SLOTS),
    /** Absent when empty. */
    sections: z.array(SectionSchema).min(1).max(MAX_SECTIONS).optional(),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    for (const s of doc.slots) {
      if (seen.has(s.id)) ctx.addIssue({ code: "custom", message: `duplicate slot id ${s.id}` });
      seen.add(s.id);
      if (slotNumber(s.id) > doc.slotSeq) ctx.addIssue({ code: "custom", message: `slot id ${s.id} is beyond slotSeq ${doc.slotSeq}` });
    }
    for (const message of sectionProblems(doc.slots, doc.sections ?? [])) ctx.addIssue({ code: "custom", message });
  });
export type ProgramDoc = z.infer<typeof ProgramDocSchema>;
type ProgramMeta = Pick<ProgramDoc, "name" | "rhythm" | "notes" | "mode">;

/** A slot in authoring form: a bare workout id, or {workout, label, note, overrides}. */
export const SlotInputSchema = z.union([
  WorkoutIdSchema,
  z
    .object({
      workout: WorkoutIdSchema,
      label: LabelSchema.optional(),
      note: PlanNoteSchema.optional(),
      overrides: z.array(OverrideSchema).max(MAX_OVERRIDES).optional(),
    })
    .strict(),
]);
export type SlotInput = z.infer<typeof SlotInputSchema>;

/** A section in authoring form: the input has no slot ids yet, so it names its first slot by 0-based index. */
export const SectionInputSchema = z
  .object({ at: z.number().int().min(0).describe("0-based index of the section's first slot in `slots`"), title: SectionTitleSchema, note: PlanNoteSchema.optional() })
  .strict();

export const ProgramDocInputSchema = z.object({
  name: meta.name,
  rhythm: meta.rhythm.optional(),
  notes: meta.notes.optional(),
  mode: meta.mode.default("loop"),
  slots: z
    .array(SlotInputSchema)
    .max(MAX_SLOTS)
    .default([])
    .describe("Workout ids in order, or {workout, label, note, overrides}. The same workout may appear more than once."),
  sections: z.array(SectionInputSchema).max(MAX_SECTIONS).optional().describe('Headings over runs of slots, e.g. weeks: [{at: 0, title: "Week 1"}, {at: 3, title: "Week 2"}].'),
});
export type ProgramDocInput = z.input<typeof ProgramDocInputSchema>;

/**
 * The tag a session carries: "this run filled that slot of that program" (progress.ts). Both ids or no tag; the
 * sessions table CHECKs the same.
 */
export const ProgramTagSchema = z.object({ programId: ProgramIdSchema, slotId: SlotIdSchema }).strict();
export type ProgramTag = z.infer<typeof ProgramTagSchema>;

/** The number in "s<n>". */
export const slotNumber = (id: string): number => Number(id.slice(1));

/** The section rule of a doc: every `from` names a slot, at most one section per slot, ordered by slot position. */
export function sectionProblems(slots: readonly { id: string }[], sections: readonly { from: string }[]): string[] {
  const problems: string[] = [];
  const position = new Map(slots.map((s, n) => [s.id, n]));
  let last = -1;
  const seen = new Set<string>();
  for (const sec of sections) {
    const at = position.get(sec.from);
    if (at === undefined) problems.push(`section at ${sec.from}: no such slot`);
    else if (seen.has(sec.from)) problems.push(`two sections start at ${sec.from}`);
    else if (at < last) problems.push(`sections out of order at ${sec.from}`);
    if (at !== undefined) last = Math.max(last, at);
    seen.add(sec.from);
  }
  return problems;
}

export const emptyProgram = (m: ProgramMeta): ProgramDoc => ({ schemaVersion: CURRENT_PROGRAM_SCHEMA_VERSION, ...m, slotSeq: 0, slots: [] });

/**
 * The only way stored JSON (D1 programs.doc, the SPA's snapshot) becomes a ProgramDoc: upcast, then parse.
 * Throws StoredDocError / NewerDocError like readDoc. biome bans importing ProgramDocSchema in worker/ and src/.
 */
export const readProgramDoc = (json: unknown): ProgramDoc =>
  readVersioned(json, { steps: PROGRAM_STEPS, target: CURRENT_PROGRAM_SCHEMA_VERSION, schema: ProgramDocSchema, noun: "program" });
