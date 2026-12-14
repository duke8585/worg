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
 */
import { z } from "zod";
import { NOTES_MARKDOWN } from "../markdown";
import { StoredDocError, type Steps, upcast } from "../storedDoc";

export const CURRENT_PROGRAM_SCHEMA_VERSION = 1 as const;

/** Step to version N, keyed by N; none yet. A calendar mode would be the first (decisions.md). */
export const PROGRAM_STEPS: Steps = {};

export const ProgramIdSchema = z.string().min(1).max(80);

/**
 * "s<n>". Allocated from the doc's `slotSeq` counter and NEVER reused, unlike block/item ids (1 + max in doc).
 * Sessions outlive slots: if a removed s3 were handed out again, old sessions tagged s3 would anchor a person's
 * position to an unrelated slot.
 */
export const SlotIdSchema = z.string().regex(/^s[1-9]\d*$/, "a slot id like s3");
export type SlotId = z.infer<typeof SlotIdSchema>;

/** Workout ids are plain slugs (shared/session.ts, worker/workouts.ts). */
export const WorkoutIdSchema = z.string().min(1).max(80);

export const LabelSchema = z.string().trim().min(1).max(24).describe('Short chip shown with the slot: "A", "Mon", "W3 D2". Display only.');

export const SlotSchema = z
  .object({
    id: SlotIdSchema,
    /** Live reference: the workout's current published revision is what the slot plays (sessions pin the revision). */
    workout: WorkoutIdSchema,
    label: LabelSchema.optional(),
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
  })
  .strict()
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    for (const s of doc.slots) {
      if (seen.has(s.id)) ctx.addIssue({ code: "custom", message: `duplicate slot id ${s.id}` });
      seen.add(s.id);
      if (slotNumber(s.id) > doc.slotSeq) ctx.addIssue({ code: "custom", message: `slot id ${s.id} is beyond slotSeq ${doc.slotSeq}` });
    }
  });
export type ProgramDoc = z.infer<typeof ProgramDocSchema>;
export type ProgramMeta = Pick<ProgramDoc, "name" | "rhythm" | "notes" | "mode">;

/** A slot in authoring form: a bare workout id, or {workout, label}. */
export const SlotInputSchema = z.union([WorkoutIdSchema, z.object({ workout: WorkoutIdSchema, label: LabelSchema.optional() }).strict()]);
export type SlotInput = z.infer<typeof SlotInputSchema>;

export const ProgramDocInputSchema = z.object({
  name: meta.name,
  rhythm: meta.rhythm.optional(),
  notes: meta.notes.optional(),
  mode: meta.mode.default("loop"),
  slots: z.array(SlotInputSchema).max(MAX_SLOTS).default([]).describe("Workout ids in order, or {workout, label}. The same workout may appear more than once."),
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

export const emptyProgram = (m: ProgramMeta): ProgramDoc => ({ schemaVersion: CURRENT_PROGRAM_SCHEMA_VERSION, ...m, slotSeq: 0, slots: [] });

/**
 * The only way stored JSON (D1 programs.doc, the SPA's snapshot) becomes a ProgramDoc: upcast, then parse.
 * Throws StoredDocError / NewerDocError like readDoc. biome bans importing ProgramDocSchema in worker/ and src/.
 */
export function readProgramDoc(json: unknown): ProgramDoc {
  const parsed = ProgramDocSchema.safeParse(upcast(json, PROGRAM_STEPS, CURRENT_PROGRAM_SCHEMA_VERSION, "program"));
  if (!parsed.success) throw new StoredDocError(`stored program is invalid: ${parsed.error.message}`, (json as { schemaVersion?: unknown }).schemaVersion);
  return parsed.data;
}
