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
 * - Overrides are checked by shape only: ops do not know workouts. Whether one applies is decided at run time against
 *   the live published workout (overrides.ts); MCP reports the ones that do not as warnings after a write.
 * - Sections follow their first slot: removing or moving a section's `from` slot passes the section to the slot after it
 *   (passSection), so a header stays where it was.
 */
import { z } from "zod";
import {
  emptyProgram,
  LabelSchema,
  MAX_OVERRIDES,
  MAX_SECTIONS,
  MAX_SLOTS,
  meta,
  type Override,
  OverrideSchema,
  PlanNoteSchema,
  type ProgramDoc,
  type ProgramDocInput,
  ProgramDocInputSchema,
  ProgramDocSchema,
  type Section,
  SectionSchema,
  SectionTitleSchema,
  sectionProblems,
  type Slot,
  type SlotId,
  SlotIdSchema,
  type SlotInput,
  SlotInputSchema,
} from "./doc";
import { WorkoutIdSchema } from "../workout/doc";

/** Position in the slot list. Omitted = append. Out of range is clamped, as in workout ops. */
const At = z.number().int().min(0).optional();

// Older plans have no repeat marker. Offer the inverse only for an intact generated layout.
export function repeatedWeekSize(doc: ProgramDoc): number | undefined {
  const { sections, slots, slotSeq } = doc;
  if (!sections || sections.length < 2 || sections.length > 12 || slots.length % sections.length !== 0) return;
  const size = slots.length / sections.length;
  if (!size || sections.some((s, i) => s.note || s.title !== `Week ${i + 1}` || s.from !== slots[i * size]!.id)) return;
  for (let i = size; i < slots.length; i++) {
    const copy = slots[i]!;
    const original = slots[i % size]!;
    if (copy.id !== `s${slotSeq - slots.length + i + 1}` || copy.note || copy.overrides || copy.workout !== original.workout || copy.label !== original.label) return;
  }
  return size;
}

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
  /**
   * `head` decides section membership at the drop point (also without moving: `to` = its own position). true: the slot
   * becomes the first slot of the section that starts right after it. false: the slot stops being a section's first
   * slot (the heading passes to the slot after it). Absent: a moved slot passes its heading on and joins whatever
   * section it lands in.
   */
  z.object({ op: z.literal("moveSlot"), slotId: SlotIdSchema, to: z.number().int().min(0), head: z.boolean().optional() }),
  /**
   * Repointing keeps the slot id, so "use Upper A v2 in this slot" loses nobody's place. `null` clears label or note;
   * `overrides` replaces the slot's list ([] or null clears it). Repointing to another workout clears the overrides
   * (they were written for the old workout's items) unless the same op sends new ones.
   */
  z.object({
    op: z.literal("updateSlot"),
    slotId: SlotIdSchema,
    workout: WorkoutIdSchema.optional(),
    label: LabelSchema.nullable().optional(),
    note: PlanNoteSchema.nullable().optional(),
    overrides: z.array(OverrideSchema).max(MAX_OVERRIDES).nullable().optional(),
  }),
  /** Replaces every section; [] clears them. Sorted by slot position on write. */
  z.object({ op: z.literal("setSections"), sections: z.array(SectionSchema).max(MAX_SECTIONS) }),
  /**
   * The current slots are one week: append times-1 copies (workout and label; no note, no overrides) and head each copy
   * with a section "<title> <n>". Only on a program without sections.
   */
  z.object({ op: z.literal("undoRepeat") }),
  z.object({ op: z.literal("repeatAsWeeks"), times: z.number().int().min(2).max(12), title: SectionTitleSchema.pipe(z.string().max(36)).default("Week") }),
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
 * failing slot (0-based); opIndex -1 means the input itself (name, rhythm, notes, mode) is invalid, opIndex
 * slots.length the sections (one setSections op, their `at` indexes resolved to the new slot ids).
 */
export function buildProgramDoc(input: ProgramDocInput, known: ReadonlySet<string>): ProgramApplyResult {
  const parsed = ProgramDocInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: { opIndex: -1, message: humanize(parsed.error) } };
  const { name, rhythm, notes, mode, slots, sections = [] } = parsed.data;
  const start = emptyProgram({ name, mode, ...(rhythm === undefined ? {} : { rhythm }), ...(notes === undefined ? {} : { notes }) });
  const built = applyProgramOps(
    start,
    slots.map((s) => ({ op: "addSlots", slots: [s] })),
    known,
  );
  if (!built.ok || sections.length === 0) return built;
  const bad = sections.find((s) => s.at >= built.created.length);
  if (bad) return { ok: false, error: { opIndex: slots.length, message: `section "${bad.title}" at ${bad.at}: there are only ${slots.length} slots (0-based)` } };
  const withSections = applyProgramOps(
    built.doc,
    [{ op: "setSections", sections: sections.map(({ at, ...rest }) => ({ from: built.created[at]!, ...rest })) }],
    known,
  );
  if (!withSections.ok) return { ok: false, error: { opIndex: slots.length, message: withSections.error.message } };
  return { ...withSections, created: built.created };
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
        const { workout, label, note, overrides } = typeof input === "string" ? { workout: input } : input;
        const id = `s${++seq}`;
        created.push(id);
        brought.push(workout);
        return { id, workout, ...(label === undefined ? {} : { label }), ...(note === undefined ? {} : { note }), ...overridesOf(overrides) };
      });
      const n = clamp(op.at, d.slots.length);
      return { ...d, slotSeq: seq, slots: [...d.slots.slice(0, n), ...slots, ...d.slots.slice(n)] };
    }
    case "removeSlot": {
      const slot = findSlot(d, op.slotId);
      // slotSeq stays: the id is never handed out again.
      return { ...passSection(d, slot.id), slots: d.slots.filter((s) => s !== slot) };
    }
    case "moveSlot": {
      const slot = findSlot(d, op.slotId);
      const rest = d.slots.filter((s) => s !== slot);
      const n = clamp(op.to, rest.length);
      if (n === d.slots.indexOf(slot) && op.head === undefined) return d;
      // The header stays put: a section starting at the moved slot now starts at the slot that followed it.
      const moved: ProgramDoc = { ...passSection(d, slot.id), slots: [...rest.slice(0, n), slot, ...rest.slice(n)] };
      const after = rest[n];
      if (!op.head || !after || !moved.sections?.some((s) => s.from === after.id)) return moved;
      // Dropped right before a section's first slot: the slot becomes that section's new first slot.
      return { ...moved, sections: moved.sections.map((s) => (s.from === after.id ? { ...s, from: slot.id } : s)) };
    }
    case "updateSlot": {
      const slot = findSlot(d, op.slotId);
      if (op.workout !== undefined) brought.push(op.workout);
      const { label: _l, note: _n, overrides: _o, ...rest } = slot;
      const next: Slot = {
        ...rest,
        ...(op.workout === undefined ? {} : { workout: op.workout }),
        ...patched("label", slot.label, op.label),
        ...patched("note", slot.note, op.note),
        ...(op.overrides !== undefined
          ? overridesOf(op.overrides ?? undefined)
          : op.workout !== undefined && op.workout !== slot.workout
            ? {}
            : overridesOf(slot.overrides)),
      };
      return { ...d, slots: d.slots.map((s) => (s === slot ? next : s)) };
    }
    case "setSections": {
      const problems = sectionProblems(d.slots, sortSections(d, op.sections));
      if (problems.length > 0) throw new Rejected(`${problems.join("; ")}; slot ids: ${d.slots.map((s) => s.id).join(", ") || "none"}`);
      return withSections(d, sortSections(d, op.sections));
    }
    case "undoRepeat": {
      const size = repeatedWeekSize(d);
      if (!size) throw new Rejected("Cannot undo repeat because the weeks no longer match the original layout.");
      return withSections({ ...d, slots: d.slots.slice(0, size) }, []);
    }
    case "repeatAsWeeks": {
      if (d.sections) throw new Rejected("repeatAsWeeks needs a program without sections; remove them first (setSections with [])");
      if (d.slots.length === 0) throw new Rejected("repeatAsWeeks needs at least one slot: the current slots are the week to repeat");
      if (d.slots.length * op.times > MAX_SLOTS) throw new Rejected(`${d.slots.length} slots x ${op.times} is more than ${MAX_SLOTS} slots`);
      let seq = d.slotSeq;
      const week = d.slots;
      const copies: Slot[][] = [];
      for (let k = 1; k < op.times; k++) {
        copies.push(
          week.map((s) => {
            const id = `s${++seq}`;
            created.push(id);
            return { id, workout: s.workout, ...(s.label === undefined ? {} : { label: s.label }) };
          }),
        );
      }
      const weeks = [week, ...copies];
      return { ...d, slotSeq: seq, slots: weeks.flat(), sections: weeks.map((w, k) => ({ from: w[0]!.id, title: `${op.title} ${k + 1}` })) };
    }
    default:
      return op satisfies never;
  }
}

/**
 * The title "Start a week/section here" proposes for a heading after the first `before` sections (sections are in slot
 * order): "Week <n>" with n = the weeks before it + 1 when that title is free, else "Week <highest + 1>" when the new
 * heading comes after every heading, else "New section" (slipped in before existing weeks: never a "Week 7" above Week
 * 1; renaming is the person's call). "Section <n>" when no heading is a week.
 */
export function nextSectionTitle(sections: readonly { title: string }[], before: number = sections.length): string {
  const weekOf = (title: string): number | null => {
    const m = /^Week (\d+)$/.exec(title);
    return m ? Number(m[1]) : null;
  };
  const weeks = sections.flatMap((s) => weekOf(s.title) ?? []);
  if (sections.length > 0 && weeks.length === 0) return `Section ${before + 1}`;
  const n = sections.slice(0, before).filter((s) => weekOf(s.title) !== null).length + 1;
  if (!weeks.includes(n)) return `Week ${n}`;
  return before >= sections.length ? `Week ${Math.max(...weeks) + 1}` : "New section";
}

/** `overrides` as a slot field: absent when empty. */
const overridesOf = (overrides: Override[] | undefined): { overrides?: Override[] } => (overrides && overrides.length > 0 ? { overrides } : {});

/** `sections` as a doc field: absent when empty. */
function withSections(d: ProgramDoc, sections: Section[]): ProgramDoc {
  const { sections: _, ...rest } = d;
  return sections.length > 0 ? { ...rest, sections } : rest;
}

/** By their slot's position; a section naming no slot sorts last (and is then rejected). */
function sortSections(d: ProgramDoc, sections: readonly Section[]): Section[] {
  const position = new Map(d.slots.map((s, n) => [s.id, n]));
  const at = (s: Section): number => position.get(s.from) ?? Number.POSITIVE_INFINITY;
  return [...sections].sort((a, b) => at(a) - at(b));
}

/**
 * Before slot `slotId` leaves its place (removed or moved): a section starting there moves to the slot that follows it,
 * unless there is none or that slot starts another section; then the section is dropped.
 */
function passSection(d: ProgramDoc, slotId: string): ProgramDoc {
  if (!d.sections?.some((s) => s.from === slotId)) return d;
  const next = d.slots[d.slots.findIndex((s) => s.id === slotId) + 1];
  const taken = next !== undefined && d.sections.some((s) => s.from === next.id);
  const sections = d.sections.flatMap((s) => (s.from !== slotId ? [s] : next && !taken ? [{ ...s, from: next.id }] : []));
  return withSections(d, sections);
}

/**
 * Text for one override in markdown and MCP: its describe line and status ("applies", "stale: <reason>"), or null when
 * the caller cannot check it (no published workout at hand).
 */
export type OverrideText = (slot: Slot, index: number) => string | null;

/**
 * One line per slot with its id, for MCP results: "1. [s1] A: Upper A (upper-a)", under "## <section>" headings, with
 * the slot's note and overrides indented below it.
 */
export function programToMarkdown(doc: ProgramDoc, workoutName: (id: string) => string | null, overrideText: OverrideText = () => null): string {
  const head = [`# ${doc.name}`, `mode: ${doc.mode}${doc.rhythm ? ` · rhythm: ${doc.rhythm}` : ""}`];
  if (doc.notes) head.push("", doc.notes);
  const starts = new Map((doc.sections ?? []).map((s) => [s.from, s]));
  const lines = doc.slots.flatMap((s, n) => {
    const section = starts.get(s.id);
    return [
      ...(section ? [...(n > 0 ? [""] : []), `## ${section.title}${section.note ? ` - ${section.note}` : ""}`] : []),
      `${n + 1}. [${s.id}]${s.label ? ` ${s.label}:` : ""} ${workoutName(s.workout) ?? "(unknown workout)"} (${s.workout})`,
      ...(s.note ? [`   note: ${s.note}`] : []),
      ...(s.overrides ?? []).map((o, k) => `   change ${k + 1}: ${overrideText(s, k) ?? JSON.stringify(o)}`),
    ];
  });
  return [...head, "", ...(lines.length > 0 ? lines : ["(no slots yet)"])].join("\n");
}
