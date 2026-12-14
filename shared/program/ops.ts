/**
 * Program edit operations: the one edit semantics for the SPA's program editor and MCP edit_program(ops). Also how a
 * program is BUILT: buildProgramDoc runs setMeta + addSlots, so create and edit cannot disagree.
 *
 * Same contract as shared/workout/ops.ts applyOps: pure, deterministic, all-or-nothing, the doc re-parsed after every op
 * so an error names the op. Differences:
 * - Slot ids come from the doc's `slotSeq` counter and are never reused (doc.ts SlotIdSchema).
 * - `null` clears an optional field (rhythm, notes, a slot's label). Workout ops cannot clear one (rationale.md item 49).
 * - Only workout ids this batch brings in (added or repointed slots) are checked against `known`: a slot already pointing
 *   at an archived or unpublished workout stays valid, and is skipped at read time (progress.ts).
 */
import { z } from "zod";
import {
  emptyProgram,
  LabelSchema,
  MAX_SLOTS,
  meta,
  type ProgramDoc,
  type ProgramDocInput,
  ProgramDocInputSchema,
  ProgramDocSchema,
  type Slot,
  type SlotId,
  SlotIdSchema,
  type SlotInput,
  SlotInputSchema,
} from "./doc";
import { WorkoutIdSchema } from "../workout/doc";

/** Position in the slot list. Omitted = append. Out of range is clamped, as in workout ops. */
const At = z.number().int().min(0).optional();

export const ProgramOpSchema = z.discriminatedUnion("op", [
  /** `null` clears rhythm or notes. */
  z.object({
    op: z.literal("setMeta"),
    name: meta.name.optional(),
    rhythm: meta.rhythm.nullable().optional(),
    notes: meta.notes.nullable().optional(),
    mode: meta.mode.optional(),
  }),
  /** Also "repeat these weeks": the same workout ids again, each slot getting a fresh id. */
  z.object({ op: z.literal("addSlots"), slots: z.array(SlotInputSchema).min(1).max(MAX_SLOTS), at: At }),
  z.object({ op: z.literal("removeSlot"), slotId: SlotIdSchema }),
  z.object({ op: z.literal("moveSlot"), slotId: SlotIdSchema, to: z.number().int().min(0) }),
  /** Repointing keeps the slot id, so "use Upper A v2 in this slot" loses nobody's place. `label: null` clears the label. */
  z.object({
    op: z.literal("updateSlot"),
    slotId: SlotIdSchema,
    workout: WorkoutIdSchema.optional(),
    label: LabelSchema.nullable().optional(),
  }),
]);
export type ProgramOp = z.infer<typeof ProgramOpSchema>;

export type ProgramOpError = { opIndex: number; message: string };
type ProgramApplyResult =
  | {
      ok: true;
      doc: ProgramDoc;
      /** Slot ids this batch allocated, in order. */
      created: SlotId[];
      /** Slot ids the input doc had and the result does not: runs tagged with them stop counting (progress.ts). */
      removed: SlotId[];
    }
  | { ok: false; error: ProgramOpError };

class Rejected extends Error {}

/**
 * Apply a batch. `known` = every workout id that exists (published, draft-only or archived). A batch that brings in an
 * unknown id is rejected like an unknown exercise id in a workout.
 */
export function applyProgramOps(doc: ProgramDoc, ops: readonly ProgramOp[], known: ReadonlySet<string>): ProgramApplyResult {
  let d = structuredClone(doc);
  const created: SlotId[] = [];
  for (const [opIndex, op] of ops.entries()) {
    const brought: string[] = [];
    try {
      d = applyOne(d, op, created, brought);
    } catch (e) {
      if (e instanceof Rejected) return { ok: false, error: { opIndex, message: e.message } };
      throw e;
    }
    const parsed = ProgramDocSchema.safeParse(d);
    if (!parsed.success) return { ok: false, error: { opIndex, message: humanize(parsed.error) } };
    d = parsed.data;
    const unknown = [...new Set(brought.filter((id) => !known.has(id)))];
    if (unknown.length > 0) return { ok: false, error: { opIndex, message: `unknown workout ids: ${unknown.join(", ")}. Find ids with search_workouts.` } };
  }
  const kept = new Set(d.slots.map((s) => s.id));
  return { ok: true, doc: d, created, removed: doc.slots.map((s) => s.id).filter((id) => !kept.has(id)) };
}

/**
 * Create a doc from authoring input: emptyProgram(meta), then one addSlots per slot, so an error's opIndex names the
 * failing slot (0-based); opIndex -1 means the input itself (name, rhythm, notes, mode) is invalid.
 */
export function buildProgramDoc(input: ProgramDocInput, known: ReadonlySet<string>): ProgramApplyResult {
  const parsed = ProgramDocInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: { opIndex: -1, message: humanize(parsed.error) } };
  const { name, rhythm, notes, mode, slots } = parsed.data;
  const start = emptyProgram({ name, mode, ...(rhythm === undefined ? {} : { rhythm }), ...(notes === undefined ? {} : { notes }) });
  return applyProgramOps(
    start,
    slots.map((s) => ({ op: "addSlots", slots: [s] })),
    known,
  );
}

const humanize = (e: z.ZodError): string => e.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");

const clamp = (at: number | undefined, length: number): number => (at === undefined ? length : Math.min(at, length));

function findSlot(d: ProgramDoc, id: string): Slot {
  const slot = d.slots.find((s) => s.id === id);
  if (!slot) throw new Rejected(`no slot ${id}; slot ids: ${d.slots.map((s) => s.id).join(", ") || "none"}`);
  return slot;
}

/** An optional field after a patch: undefined keeps it, null clears it, a value replaces it. */
const patched = <K extends string, V>(key: K, current: V | undefined, next: V | null | undefined): { [k in K]?: V } => {
  const v = next === undefined ? current : next === null ? undefined : next;
  return (v === undefined ? {} : { [key]: v }) as { [k in K]?: V };
};

function applyOne(d: ProgramDoc, op: ProgramOp, created: SlotId[], brought: string[]): ProgramDoc {
  switch (op.op) {
    case "setMeta": {
      const { rhythm: _r, notes: _n, ...rest } = d;
      return {
        ...rest,
        ...(op.name === undefined ? {} : { name: op.name }),
        ...(op.mode === undefined ? {} : { mode: op.mode }),
        ...patched("rhythm", d.rhythm, op.rhythm),
        ...patched("notes", d.notes, op.notes),
      };
    }
    case "addSlots": {
      let seq = d.slotSeq;
      const slots = op.slots.map((input: SlotInput): Slot => {
        const { workout, label } = typeof input === "string" ? { workout: input, label: undefined } : input;
        const id = `s${++seq}`;
        created.push(id);
        brought.push(workout);
        return { id, workout, ...(label === undefined ? {} : { label }) };
      });
      const n = clamp(op.at, d.slots.length);
      return { ...d, slotSeq: seq, slots: [...d.slots.slice(0, n), ...slots, ...d.slots.slice(n)] };
    }
    case "removeSlot": {
      const slot = findSlot(d, op.slotId);
      // slotSeq stays: the id is never handed out again.
      return { ...d, slots: d.slots.filter((s) => s !== slot) };
    }
    case "moveSlot": {
      const slot = findSlot(d, op.slotId);
      const rest = d.slots.filter((s) => s !== slot);
      const n = clamp(op.to, rest.length);
      return { ...d, slots: [...rest.slice(0, n), slot, ...rest.slice(n)] };
    }
    case "updateSlot": {
      const slot = findSlot(d, op.slotId);
      if (op.workout !== undefined) brought.push(op.workout);
      const { label: _, ...rest } = slot;
      const next: Slot = { ...rest, ...(op.workout === undefined ? {} : { workout: op.workout }), ...patched("label", slot.label, op.label) };
      return { ...d, slots: d.slots.map((s) => (s === slot ? next : s)) };
    }
    default:
      return op satisfies never;
  }
}

/** One line per slot with its id, for MCP results: "s1  A  Upper A (upper-a)". */
export function programToMarkdown(doc: ProgramDoc, workoutName: (id: string) => string | null): string {
  const head = [`# ${doc.name}`, `mode: ${doc.mode}${doc.rhythm ? ` · rhythm: ${doc.rhythm}` : ""}`];
  if (doc.notes) head.push("", doc.notes);
  const lines = doc.slots.map((s, n) => `${n + 1}. [${s.id}]${s.label ? ` ${s.label}:` : ""} ${workoutName(s.workout) ?? "(unknown workout)"} (${s.workout})`);
  return [...head, "", ...(lines.length > 0 ? lines : ["(no slots yet)"])].join("\n");
}
