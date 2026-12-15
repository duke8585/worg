import { describe, expect, it } from "vitest";
import { buildProgramDoc, applyProgramOps, type ProgramOp, programToMarkdown } from "../../shared/program/ops";
import { CURRENT_PROGRAM_SCHEMA_VERSION, type ProgramDoc, ProgramDocSchema, readProgramDoc } from "../../shared/program/doc";
import {
  type Availability,
  availabilityOf,
  currentRuns,
  mergeRuns,
  type NextUp,
  nextUp,
  lastRunAt,
  type ProgramRun,
  programsUsing,
  skipReason,
  startOf,
  tagFor,
  usesText,
  whatsNext,
  type Workouts,
} from "../../shared/program/progress";
import { SessionInputSchema } from "../../shared/session";
import { NewerDocError, StoredDocError } from "../../shared/storedDoc";

const KNOWN = new Set(["upper-a", "upper-b", "mobility-a", "hiit-a", "legs"]);

const build = (slots: (string | { workout: string; label?: string })[], mode: "loop" | "once" = "loop"): ProgramDoc => {
  const r = buildProgramDoc({ name: "Upper", mode, slots }, KNOWN);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const edit = (doc: ProgramDoc, ...ops: unknown[]): ProgramDoc => {
  const r = applyProgramOps(doc, ops as ProgramOp[], KNOWN);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};

const runnable = (name: string, revisionId = 1): Availability => ({ runnable: true, name, revisionId });
const WORKOUTS: Workouts = new Map([
  ["upper-a", runnable("Upper A", 12)],
  ["upper-b", runnable("Upper B", 13)],
  ["mobility-a", runnable("Mobility A")],
  ["hiit-a", runnable("HIIT A")],
  ["legs", runnable("Legs")],
]);
const without = (w: Workouts, id: string, a: Availability): Workouts => new Map([...w, [id, a]]);

let n = 0;
const run = (slotId: string, finishedAt: string, extra: Partial<ProgramRun> = {}): ProgramRun => ({
  sessionId: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  programId: "upper",
  slotId,
  finishedAt,
  ...extra,
});
/** What the screen would say: "s2 upper-b", "finished", "empty". */
const said = (r: NextUp): string => (r.state === "next" ? `${r.slot.id} ${r.workout.id}` : r.state);

describe("ProgramDoc", () => {
  it("builds from authoring input with ids from slotSeq, labels kept, mode defaulting to loop", () => {
    const r = buildProgramDoc({ name: "Upper", rhythm: "Mon A, Thu B", slots: ["upper-a", { workout: "upper-b", label: "B" }] }, KNOWN);
    expect(r).toEqual({
      ok: true,
      created: ["s1", "s2"],
      removed: [],
      doc: {
        schemaVersion: CURRENT_PROGRAM_SCHEMA_VERSION,
        name: "Upper",
        rhythm: "Mon A, Thu B",
        mode: "loop",
        slotSeq: 2,
        slots: [
          { id: "s1", workout: "upper-a" },
          { id: "s2", workout: "upper-b", label: "B" },
        ],
      },
    });
  });

  it("rejects an unknown workout and names the slot; an empty name is the input's fault (-1)", () => {
    expect(buildProgramDoc({ name: "x", slots: ["upper-a", "uper-b"] }, KNOWN)).toEqual({
      ok: false,
      error: { opIndex: 1, message: "unknown workout ids: uper-b. Find ids with search_workouts." },
    });
    expect(buildProgramDoc({ name: " ", slots: [] }, KNOWN)).toMatchObject({ ok: false, error: { opIndex: -1 } });
  });

  it("rejects duplicate slot ids and ids beyond slotSeq", () => {
    const doc = build(["upper-a", "upper-b"]);
    expect(ProgramDocSchema.safeParse({ ...doc, slots: [doc.slots[0], { ...doc.slots[1], id: "s1" }] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, slotSeq: 1 }).success).toBe(false);
  });

  it("readProgramDoc: a stored doc round-trips; newer and corrupt docs are told apart, with 'program' in the message", () => {
    const doc = build(["upper-a"]);
    expect(readProgramDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(() => readProgramDoc({ ...doc, schemaVersion: CURRENT_PROGRAM_SCHEMA_VERSION + 1 })).toThrow(NewerDocError);
    expect(() => readProgramDoc({ ...doc, mode: "calendar" })).toThrow(StoredDocError);
    expect(() => readProgramDoc({ ...doc, mode: "calendar" })).not.toThrow(NewerDocError);
    expect(() => readProgramDoc("nope")).toThrow("stored program is not an object");
  });
});

describe("applyProgramOps", () => {
  it("never reuses a slot id: removing the highest slot and adding one allocates the next number", () => {
    const doc = build(["upper-a", "upper-b", "legs"]);
    const r = applyProgramOps(doc, [{ op: "removeSlot", slotId: "s3" }, { op: "addSlots", slots: ["hiit-a"] }], KNOWN);
    expect(r).toMatchObject({ ok: true, created: ["s4"], removed: ["s3"] });
    if (!r.ok) return;
    expect(r.doc.slots.map((s) => s.id)).toEqual(["s1", "s2", "s4"]);
    expect(r.doc.slotSeq).toBe(4);
  });

  it("moves, repoints keeping the id, clears a label and the rhythm with null, inserts at a position", () => {
    let doc = build([{ workout: "upper-a", label: "A" }, "upper-b"]);
    doc = edit(
      doc,
      { op: "setMeta", rhythm: "Mon A" },
      { op: "moveSlot", slotId: "s2", to: 0 },
      { op: "updateSlot", slotId: "s1", workout: "legs", label: null },
      { op: "addSlots", slots: [{ workout: "hiit-a", label: "H" }], at: 1 },
      { op: "setMeta", rhythm: null, mode: "once" },
    );
    expect(doc.slots).toEqual([
      { id: "s2", workout: "upper-b" },
      { id: "s3", workout: "hiit-a", label: "H" },
      { id: "s1", workout: "legs" },
    ]);
    expect(doc.mode).toBe("once");
    expect(doc).not.toHaveProperty("rhythm");
  });

  it("is all-or-nothing and names the failing op; an existing slot of an archived workout does not block other edits", () => {
    const doc = build(["upper-a", "upper-b"]);
    const r = applyProgramOps(doc, [{ op: "setMeta", name: "New" }, { op: "removeSlot", slotId: "s9" }], KNOWN);
    expect(r).toEqual({ ok: false, error: { opIndex: 1, message: "no slot s9; slot ids: s1, s2" } });
    // upper-b is no longer known (e.g. the SPA only knows its run list): editing other things still works.
    expect(applyProgramOps(doc, [{ op: "setMeta", name: "New" }], new Set(["upper-a"])).ok).toBe(true);
    expect(applyProgramOps(doc, [{ op: "updateSlot", slotId: "s1", workout: "nope" }], KNOWN)).toMatchObject({ ok: false, error: { opIndex: 0 } });
  });

  it("markdown lists each slot with its id, label and workout", () => {
    const doc = build([{ workout: "upper-a", label: "A" }, "upper-b"]);
    const md = programToMarkdown(doc, (id) => WORKOUTS.get(id)?.name ?? null);
    expect(md).toContain("1. [s1] A: Upper A (upper-a)");
    expect(md).toContain("2. [s2] Upper B (upper-b)");
  });
});

describe("nextUp: the trace in rationale.md (programs)", () => {
  it("follows the 7 rows", () => {
    let doc = build([{ workout: "upper-a", label: "A" }, { workout: "upper-b", label: "B" }]);
    let workouts = WORKOUTS;
    const runs: ProgramRun[] = [];

    // 1. nothing yet
    expect(said(nextUp("upper", doc, runs, workouts))).toBe("s1 upper-a");
    // 2. ran s1 on 12 Dec
    runs.push(run("s1", "2026-12-12T18:40:00.000Z"));
    expect(said(nextUp("upper", doc, runs, workouts))).toBe("s2 upper-b");
    // 3. upper-b published again: the slot plays the new revision
    workouts = without(workouts, "upper-b", runnable("Upper B", 14));
    expect(nextUp("upper", doc, runs, workouts)).toMatchObject({ state: "next", workout: { id: "upper-b", revisionId: 14 } });
    // 4. upper-b archived: skipped with a reason, back to s1
    workouts = without(workouts, "upper-b", { runnable: false, name: "Upper B", reason: "archived" });
    const r4 = nextUp("upper", doc, runs, workouts);
    expect(said(r4)).toBe("s1 upper-a");
    expect(r4.skipped).toEqual([{ slot: doc.slots[1], reason: "archived" }]);
    // 5. an untagged run from the workout list is not a ProgramRun: nothing moves
    expect(said(nextUp("upper", doc, runs, workouts))).toBe("s1 upper-a");
    // 6. upper-b restored; a run of it from the workout list is tagged (it was next in exactly one program)
    workouts = without(workouts, "upper-b", runnable("Upper B", 14));
    const tag = tagFor("upper-b", whatsNext([{ id: "upper", doc }], runs, workouts));
    expect(tag).toEqual({ programId: "upper", slotId: "s2" });
    runs.push(run(tag!.slotId, "2026-12-14T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, workouts))).toBe("s1 upper-a");
    // 7. a third slot added, then s2 removed while an offline phone finishes s2: that run is ignored
    doc = edit(doc, { op: "addSlots", slots: ["mobility-a"] }, { op: "removeSlot", slotId: "s2" });
    runs.push(run("s2", "2026-12-15T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, workouts))).toBe("s3 mobility-a");
  });
});

describe("nextUp", () => {
  it("orders runs by instant, then session id: input order and fractional precision do not matter", () => {
    const doc = build(["upper-a", "upper-b", "legs"]);
    // 18:40:00Z is OLDER than 18:40:00.900Z, although it sorts after it as text (which would anchor on s2 and say s3).
    const a = run("s1", "2026-12-12T18:40:00.900Z");
    const b = run("s2", "2026-12-12T18:40:00Z");
    expect(said(nextUp("upper", doc, [a, b], WORKOUTS))).toBe("s2 upper-b");
    expect(said(nextUp("upper", doc, [b, a], WORKOUTS))).toBe("s2 upper-b");
    // A tie on the instant falls to the session id, whatever the order.
    const t1 = run("s1", "2026-12-12T18:40:00.000Z", { sessionId: "b0000000-0000-4000-8000-000000000000" });
    const t2 = run("s2", "2026-12-12T18:40:00.000Z", { sessionId: "a0000000-0000-4000-8000-000000000000" });
    expect(said(nextUp("upper", doc, [t1, t2], WORKOUTS))).toBe("s2 upper-b");
    expect(said(nextUp("upper", doc, [t2, t1], WORKOUTS))).toBe("s2 upper-b");
  });

  it("the session boundary normalizes finishedAt to ms precision", () => {
    const s = SessionInputSchema.parse({ id: crypto.randomUUID(), workoutId: "upper-a", revisionId: 1, finishedAt: "2026-12-12T18:40:00Z" });
    expect(s.finishedAt).toBe("2026-12-12T18:40:00.000Z");
    expect(SessionInputSchema.parse({ ...s, finishedAt: "2026-12-12T18:40:00.123456Z" }).finishedAt).toBe("2026-12-12T18:40:00.123Z");
    expect(SessionInputSchema.safeParse({ ...s, program: { programId: "upper" } }).success).toBe(false);
  });

  it("a removed slot's run falls back to the newest surviving one", () => {
    let doc = build(["upper-a", "upper-b", "legs", "hiit-a"]);
    const runs = [run("s1", "2026-12-01T08:00:00.000Z"), run("s3", "2026-12-05T08:00:00.000Z")];
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s4 hiit-a");
    doc = edit(doc, { op: "removeSlot", slotId: "s3" });
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s2 upper-b");
    doc = edit(doc, { op: "removeSlot", slotId: "s1" });
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s2 upper-b");
    expect(nextUp("upper", doc, runs, WORKOUTS)).toMatchObject({ last: null });
  });

  it("repeated workouts [A, B, A, C]: the slot decides, and a run from the list tags the next A", () => {
    const doc = build(["upper-a", "upper-b", "upper-a", "legs"]);
    const runs = [run("s1", "2026-12-01T08:00:00.000Z"), run("s2", "2026-12-02T08:00:00.000Z")];
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s3 upper-a");
    const tag = tagFor("upper-a", whatsNext([{ id: "upper", doc }], runs, WORKOUTS));
    expect(tag).toEqual({ programId: "upper", slotId: "s3" });
    runs.push(run("s3", "2026-12-03T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s4 legs");
    runs.push(run("s4", "2026-12-04T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s1 upper-a");
  });

  it("once: finished after the last slot, also when only unrunnable slots remain; running a slot again restarts", () => {
    const doc = build(["upper-a", "upper-b", "legs"], "once");
    const runs = [run("s1", "2026-12-01T08:00:00.000Z"), run("s2", "2026-12-02T08:00:00.000Z")];
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s3 legs");
    const legsGone = without(WORKOUTS, "legs", { runnable: false, name: "Legs", reason: "not published" });
    expect(nextUp("upper", doc, runs, legsGone)).toMatchObject({ state: "finished", skipped: [{ slot: { id: "s3" }, reason: "not published" }] });
    runs.push(run("s3", "2026-12-03T08:00:00.000Z"));
    expect(nextUp("upper", doc, runs, WORKOUTS)).toMatchObject({ state: "finished", last: { slotId: "s3" } });
    runs.push(run("s1", "2026-12-04T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s2 upper-b");
  });

  it("once: Start over runs the first runnable slot, and that run restarts the plan", () => {
    const doc = build(["upper-a", "upper-b", "legs"], "once");
    const runs = ["s1", "s2", "s3"].map((s, n) => run(s, `2026-12-0${n + 1}T08:00:00.000Z`));
    const aGone = without(WORKOUTS, "upper-a", { runnable: false, name: "Upper A", reason: "archived" });
    // s1 cannot be played, so the restart is s2.
    expect(nextUp("upper", doc, runs, aGone)).toMatchObject({ state: "finished", restart: { slot: { id: "s2" }, index: 1, workout: { id: "upper-b" } } });
    const done = nextUp("upper", doc, runs, WORKOUTS);
    if (done.state !== "finished" || !done.restart) throw new Error("expected a restart");
    expect(done.restart).toMatchObject({ slot: { id: "s1" }, workout: { id: "upper-a", name: "Upper A" } });
    // Running it (tagged with its slot) is the newest run: the walk continues after it.
    runs.push(run(done.restart.slot.id, "2026-12-08T08:00:00.000Z"));
    expect(said(nextUp("upper", doc, runs, WORKOUTS))).toBe("s2 upper-b");
    // Nothing runnable: finished, no restart.
    const none = new Map<string, Availability>();
    expect(nextUp("upper", doc, runs.slice(0, 3), none)).toMatchObject({ state: "finished", restart: null });
  });

  it("empty: no slots, or nothing runnable; never-started once is not finished", () => {
    expect(nextUp("upper", build([]), [], WORKOUTS)).toEqual({ state: "empty", last: null, skipped: [] });
    const archived = without(WORKOUTS, "upper-a", { runnable: false, name: "Upper A", reason: "archived" });
    expect(nextUp("upper", build(["upper-a"], "once"), [], archived)).toMatchObject({ state: "empty", skipped: [{ reason: "archived" }] });
    const unknown = new Map<string, Availability>();
    expect(nextUp("upper", build(["upper-a"]), [], unknown)).toMatchObject({ state: "empty", skipped: [{ reason: "missing" }] });
  });

  it("loop: an archived slot is skipped and the walk wraps", () => {
    const doc = build(["upper-a", "upper-b", "legs"]);
    const legsArchived = without(WORKOUTS, "legs", { runnable: false, name: "Legs", reason: "archived" });
    expect(said(nextUp("upper", doc, [run("s2", "2026-12-02T08:00:00.000Z")], legsArchived))).toBe("s1 upper-a");
  });

  it("two people on one program each get their own answer, from their own runs", () => {
    const doc = build(["upper-a", "upper-b"]);
    const alice = [run("s1", "2026-12-01T08:00:00.000Z")];
    const bob = [run("s1", "2026-12-01T08:00:00.000Z"), run("s2", "2026-12-03T08:00:00.000Z")];
    expect(said(nextUp("upper", doc, alice, WORKOUTS))).toBe("s2 upper-b");
    expect(said(nextUp("upper", doc, bob, WORKOUTS))).toBe("s1 upper-a");
  });

  it("only this program's runs count", () => {
    const doc = build(["upper-a", "upper-b"]);
    expect(said(nextUp("upper", doc, [run("s1", "2026-12-01T08:00:00.000Z", { programId: "other" })], WORKOUTS))).toBe("s1 upper-a");
  });
});

describe("whatsNext, tagFor, merging runs", () => {
  const upper = { id: "upper", doc: build(["upper-a", "upper-b"]) };
  const legs = { id: "legs", doc: { ...build(["legs", "upper-a"]), name: "Legs" } };
  const mob = { id: "mob", doc: { ...build(["mobility-a"]), name: "Mobility" } };

  it("most due first: trained longest ago, then never started by name", () => {
    const runs = [run("s1", "2026-12-05T08:00:00.000Z"), run("s1", "2026-12-01T08:00:00.000Z", { programId: "legs" })];
    expect(whatsNext([upper, mob, legs], runs, WORKOUTS).map((e) => [e.program.id, lastRunAt(e)])).toEqual([
      ["legs", "2026-12-01T08:00:00.000Z"],
      ["upper", "2026-12-05T08:00:00.000Z"],
      ["mob", null],
    ]);
  });

  it("finished and empty programs sort after the ones with something to run", () => {
    const plan = { id: "plan", doc: { ...build(["upper-a"], "once"), name: "A plan" } };
    const none = { id: "none", doc: { ...build([]), name: "Aaa empty" } };
    const runs = [run("s1", "2026-11-01T08:00:00.000Z", { programId: "plan" }), run("s1", "2026-12-05T08:00:00.000Z")];
    expect(whatsNext([plan, none, upper, mob], runs, WORKOUTS).map((e) => [e.program.id, e.next.state])).toEqual([
      ["upper", "next"],
      ["mob", "next"],
      ["plan", "finished"],
      ["none", "empty"],
    ]);
  });

  it("startOf, skipReason, programsUsing: one rule each for Start, a skipped slot and a workout's uses", () => {
    const plan = build(["upper-a", "upper-b"], "once");
    expect(startOf(nextUp("upper", plan, [], WORKOUTS))).toMatchObject({ again: false, launch: { slot: { id: "s1" } } });
    const done = [run("s1", "2026-12-01T08:00:00.000Z"), run("s2", "2026-12-02T08:00:00.000Z")];
    expect(startOf(nextUp("upper", plan, done, WORKOUTS))).toMatchObject({ again: true, launch: { slot: { id: "s1" } } });
    expect(startOf(nextUp("upper", build([]), [], WORKOUTS))).toBeNull();
    const gone = without(WORKOUTS, "legs", { runnable: false, name: "Legs", reason: "archived" });
    expect([skipReason(gone, "legs"), skipReason(gone, "upper-a"), skipReason(gone, "nope")]).toEqual(["archived", null, "missing"]);
    const uses = programsUsing([upper, legs, mob], "upper-a");
    expect(uses).toEqual([
      { id: "upper", name: "Upper", slots: [{ id: "s1", label: "slot 1" }] },
      { id: "legs", name: "Legs", slots: [{ id: "s2", label: "slot 2" }] },
    ]);
    expect(usesText(uses)).toBe("Upper (slot 1); Legs (slot 2)");
  });

  it("tagFor never guesses: no tag when two programs have the workout next, or none", () => {
    const runs = [run("s1", "2026-12-01T08:00:00.000Z", { programId: "legs" })];
    // legs is next at s2 = upper-a, and upper (never started) is next at s1 = upper-a.
    expect(tagFor("upper-a", whatsNext([upper, legs], runs, WORKOUTS))).toBeNull();
    expect(tagFor("hiit-a", whatsNext([upper, legs], runs, WORKOUTS))).toBeNull();
    expect(tagFor("legs", whatsNext([upper, legs], [], WORKOUTS))).toEqual({ programId: "legs", slotId: "s1" });
  });

  it("a run recorded on this device counts at once and does not roll back when an older snapshot arrives", () => {
    const local = [run("s2", "2026-12-06T08:00:00.000Z", { sessionId: "11111111-1111-4111-8111-111111111111" })];
    const stale: ProgramRun[] = [run("s1", "2026-12-05T08:00:00.000Z")];
    expect(said(nextUp("upper", upper.doc, mergeRuns(stale, local), WORKOUTS))).toBe("s1 upper-a");
    // After sync the server has it too: counted once.
    expect(mergeRuns([...stale, ...local], local)).toHaveLength(2);
  });

  it("currentRuns keeps runs of slots that still exist", () => {
    const runs = [run("s1", "2026-12-01T08:00:00.000Z"), run("s7", "2026-12-01T08:00:00.000Z"), run("s1", "2026-12-01T08:00:00.000Z", { programId: "gone" })];
    expect(currentRuns([upper], runs).map((r) => r.slotId)).toEqual(["s1"]);
  });

  it("availabilityOf: archived beats everything, then unpublished", () => {
    const pub = { revisionId: 3, doc: { name: "Upper A" } };
    expect(availabilityOf({ archivedAt: null, published: pub, draft: null })).toEqual({ runnable: true, name: "Upper A", revisionId: 3 });
    expect(availabilityOf({ archivedAt: "x", published: pub, draft: null })).toMatchObject({ runnable: false, reason: "archived" });
    expect(availabilityOf({ archivedAt: null, published: null, draft: { doc: { name: "D" } } })).toEqual({ runnable: false, name: "D", reason: "not published" });
  });
});
