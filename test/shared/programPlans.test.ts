/** Program plans: schemaVersion 2 (sections, slot notes, overrides), their ops, and overrides replayed on a workout. */
import { describe, expect, it } from "vitest";
import { libraryOf } from "../../shared/exercise";
import { type Override, OverrideSchema, type ProgramDoc, ProgramDocSchema, readProgramDoc } from "../../shared/program/doc";
import { applyProgramOps, buildProgramDoc, nextSectionTitle, type ProgramOp, ProgramOpSchema, programToMarkdown } from "../../shared/program/ops";
import { applyOverrides, describeOverride } from "../../shared/program/overrides";
import { placeLabel, sectionOf, slotsText } from "../../shared/program/progress";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { applyOps, buildDoc, type EditOp } from "../../shared/workout/ops";
import { bid, exercise, iid, xid } from "./fixtures";

const KNOWN = new Set(["a", "b", "c"]);

const build = (slots: (string | { workout: string; label?: string })[]): ProgramDoc => {
  const r = buildProgramDoc({ name: "Plan", mode: "once", slots }, KNOWN);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const edit = (doc: ProgramDoc, ...ops: unknown[]): ProgramDoc => {
  const r = applyProgramOps(doc, ops as ProgramOp[], KNOWN);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const rejected = (doc: ProgramDoc, ...ops: unknown[]): string => {
  const r = applyProgramOps(doc, ops as ProgramOp[], KNOWN);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.message;
};
const sections = (doc: ProgramDoc) => (doc.sections ?? []).map((s) => `${s.from} ${s.title}`);

const setRx = (itemId: string, forId: string, prescription: Record<string, unknown>): Override => ({ op: "setPrescription", itemId: iid(itemId), for: xid(forId), prescription });

describe("ProgramDoc v2", () => {
  it("upcasts a stored v1 doc unchanged except for the version", () => {
    const v1 = { schemaVersion: 1, name: "Upper", mode: "loop", slotSeq: 2, slots: [{ id: "s1", workout: "a", label: "A" }, { id: "s2", workout: "b" }] };
    expect(readProgramDoc(v1)).toEqual({ ...v1, schemaVersion: 2 });
  });

  it("rejects sections naming no slot, duplicated or out of order, and empty lists (absent instead)", () => {
    const doc = build(["a", "b", "c"]);
    expect(ProgramDocSchema.safeParse({ ...doc, sections: [{ from: "s9", title: "W" }] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, sections: [{ from: "s1", title: "W" }, { from: "s1", title: "X" }] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, sections: [{ from: "s2", title: "W" }, { from: "s1", title: "X" }] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, sections: [] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, slots: [{ ...doc.slots[0], overrides: [] }, ...doc.slots.slice(1)] }).success).toBe(false);
    expect(ProgramDocSchema.safeParse({ ...doc, sections: [{ from: "s1", title: "W1" }, { from: "s3", title: "W2" }] }).success).toBe(true);
  });

  it("builds from input with sections at slot indexes and slots with note and overrides", () => {
    const o = setRx("i2", "jefferson-curl", { targets: [{ reps: 8, kg: 12 }] });
    const r = buildProgramDoc(
      { name: "Plan", slots: ["a", { workout: "b", note: "easy", overrides: [o] }, "c", "a"], sections: [{ at: 2, title: "Week 2" }, { at: 0, title: "Week 1", note: "light" }] },
      KNOWN,
    );
    if (!r.ok) throw new Error(r.error.message);
    expect(r.created).toEqual(["s1", "s2", "s3", "s4"]);
    expect(r.doc.slots[1]).toEqual({ id: "s2", workout: "b", note: "easy", overrides: [o] });
    expect(r.doc.sections).toEqual([
      { from: "s1", title: "Week 1", note: "light" },
      { from: "s3", title: "Week 2" },
    ]);
    // A section past the last slot names the sections as the failing part (opIndex = number of slots).
    expect(buildProgramDoc({ name: "Plan", slots: ["a"], sections: [{ at: 1, title: "W" }] }, KNOWN)).toMatchObject({ ok: false, error: { opIndex: 1 } });
  });
});

describe("program plan ops", () => {
  it("updateSlot sets and clears a note and overrides; [] and null both clear overrides", () => {
    const o = setRx("i1", "burpee", { targets: [{ reps: 12 }] });
    let doc = edit(build(["a"]), { op: "updateSlot", slotId: "s1", note: "push it", overrides: [o] });
    expect(doc.slots[0]).toEqual({ id: "s1", workout: "a", note: "push it", overrides: [o] });
    // A label change keeps note and overrides.
    doc = edit(doc, { op: "updateSlot", slotId: "s1", label: "A" });
    expect(doc.slots[0]).toMatchObject({ note: "push it", overrides: [o] });
    expect(edit(doc, { op: "updateSlot", slotId: "s1", overrides: [] }).slots[0]).toEqual({ id: "s1", workout: "a", label: "A", note: "push it" });
    expect(edit(doc, { op: "updateSlot", slotId: "s1", overrides: null, note: null }).slots[0]).toEqual({ id: "s1", workout: "a", label: "A" });
    expect(rejected(doc, { op: "updateSlot", slotId: "s1", overrides: [{ op: "removeItem", itemId: "i1" }] })).toMatch(/overrides/);
  });

  it("setSections sorts by slot position, rejects unknown and duplicate slots, and [] clears", () => {
    const doc = build(["a", "b", "c"]);
    const set = edit(doc, { op: "setSections", sections: [{ from: "s3", title: "Two" }, { from: "s1", title: "One" }] });
    expect(sections(set)).toEqual(["s1 One", "s3 Two"]);
    expect(rejected(doc, { op: "setSections", sections: [{ from: "s7", title: "X" }] })).toContain("section at s7: no such slot");
    expect(rejected(doc, { op: "setSections", sections: [{ from: "s1", title: "X" }, { from: "s1", title: "Y" }] })).toContain("two sections start at s1");
    expect(edit(set, { op: "setSections", sections: [] })).not.toHaveProperty("sections");
  });

  it("repeatAsWeeks copies workout and label with fresh ids, not notes or overrides, and heads each week", () => {
    const o = setRx("i1", "burpee", { targets: [{ reps: 12 }] });
    const week = edit(build([{ workout: "a", label: "A" }, "b"]), { op: "updateSlot", slotId: "s1", note: "n", overrides: [o] });
    const r = applyProgramOps(week, [{ op: "repeatAsWeeks", times: 3, title: "Week" }], KNOWN);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.created).toEqual(["s3", "s4", "s5", "s6"]);
    expect(r.doc.slots).toEqual([
      { id: "s1", workout: "a", label: "A", note: "n", overrides: [o] },
      { id: "s2", workout: "b" },
      { id: "s3", workout: "a", label: "A" },
      { id: "s4", workout: "b" },
      { id: "s5", workout: "a", label: "A" },
      { id: "s6", workout: "b" },
    ]);
    expect(sections(r.doc)).toEqual(["s1 Week 1", "s3 Week 2", "s5 Week 3"]);
    // Unlabelled slots number within their section.
    expect(placeLabel(r.doc, r.doc.slots[3]!)).toBe("Week 2 · #2");
    expect(placeLabel(r.doc, r.doc.slots[2]!)).toBe("Week 2 · A");
  });

  it("undoes a large repeat after reload without reusing ids or losing week one notes", () => {
    const base = edit(build(Array(10).fill("a")), { op: "updateSlot", slotId: "s1", note: "keep" });
    const plan = edit(base, { op: "repeatAsWeeks", times: 12, title: "Week" });
    const restored = edit(ProgramDocSchema.parse(JSON.parse(JSON.stringify(plan))), { op: "undoRepeat" });
    expect(restored).toEqual({ ...base, slotSeq: 120 });
    expect(edit(restored, { op: "addSlots", slots: ["b"] }).slots.at(-1)?.id).toBe("s121");
  });

  it("refuses to remove edited copies or annotated headings", () => {
    const plan = edit(build(["a"]), { op: "repeatAsWeeks", times: 2, title: "Week" });
    for (const change of [{ note: "keep" }, { workout: "b" }, { label: "B" }]) {
      expect(rejected(edit(plan, { op: "updateSlot", slotId: "s2", ...change }), { op: "undoRepeat" })).toContain("Cannot undo");
    }
    expect(rejected({ ...plan, sections: plan.sections!.map(s => ({ ...s, note: "keep" })) }, { op: "undoRepeat" })).toContain("Cannot undo");
  });

  it("repeatAsWeeks is rejected with sections, without slots, past MAX_SLOTS, and outside 2..12", () => {
    const doc = build(["a", "b"]);
    expect(rejected(edit(doc, { op: "repeatAsWeeks", times: 2, title: "Week" }), { op: "repeatAsWeeks", times: 2, title: "Week" })).toContain("without sections");
    expect(rejected(build([]), { op: "repeatAsWeeks", times: 2, title: "Week" })).toContain("at least one slot");
    const big = build(Array.from({ length: 11 }, () => "a"));
    expect(rejected(big, { op: "repeatAsWeeks", times: 12, title: "Week" })).toContain("more than 120");
    expect(ProgramOpSchema.safeParse({ op: "repeatAsWeeks", times: 13 }).success).toBe(false);
    expect(ProgramOpSchema.safeParse({ op: "repeatAsWeeks", times: 1 }).success).toBe(false);
    expect(ProgramOpSchema.parse({ op: "repeatAsWeeks", times: 2 })).toEqual({ op: "repeatAsWeeks", times: 2, title: "Week" });
  });

  it("removeSlot of a section's first slot passes the section on, or drops it when nothing can take it", () => {
    const doc = edit(build(["a", "b", "c", "a"]), { op: "setSections", sections: [{ from: "s1", title: "W1" }, { from: "s3", title: "W2" }] });
    expect(sections(edit(doc, { op: "removeSlot", slotId: "s1" }))).toEqual(["s2 W1", "s3 W2"]);
    // s2 is the last slot of W1: removing s1 then s2 leaves W1 nowhere to go but W2's start, so W1 is dropped.
    expect(sections(edit(doc, { op: "removeSlot", slotId: "s2" }, { op: "removeSlot", slotId: "s1" }))).toEqual(["s3 W2"]);
    // The last section's last slot: dropped with it.
    const tail = edit(doc, { op: "removeSlot", slotId: "s4" });
    expect(sections(edit(tail, { op: "removeSlot", slotId: "s3" }))).toEqual(["s1 W1"]);
    expect(edit(edit(tail, { op: "removeSlot", slotId: "s3" }), { op: "removeSlot", slotId: "s1" }, { op: "removeSlot", slotId: "s2" })).not.toHaveProperty("sections");
  });

  it("moveSlot of a section's first slot keeps the header in place; a slot dropped before a section joins the previous one", () => {
    const doc = edit(build(["a", "b", "c", "a"]), { op: "setSections", sections: [{ from: "s1", title: "W1" }, { from: "s3", title: "W2" }] });
    const moved = edit(doc, { op: "moveSlot", slotId: "s1", to: 3 });
    expect(moved.slots.map((s) => s.id)).toEqual(["s2", "s3", "s4", "s1"]);
    expect(sections(moved)).toEqual(["s2 W1", "s3 W2"]);
    expect(sectionOf(moved, moved.slots[3]!)?.title).toBe("W2");
    // s4 dropped at index 2 (right before W2's first slot s3) lands at the end of W1.
    const before = edit(doc, { op: "moveSlot", slotId: "s4", to: 2 });
    expect(before.slots.map((s) => s.id)).toEqual(["s1", "s2", "s4", "s3"]);
    expect(sectionOf(before, before.slots[2]!)?.title).toBe("W1");
    // Moving a section's first slot onto its own place changes nothing.
    expect(edit(doc, { op: "moveSlot", slotId: "s3", to: 2 })).toEqual(doc);
  });

  it("repointing a slot to another workout clears its overrides, unless the same op sends new ones", () => {
    const o = setRx("i1", "burpee", { targets: [{ reps: 12 }] });
    const doc = edit(build(["a"]), { op: "updateSlot", slotId: "s1", note: "n", overrides: [o] });
    expect(edit(doc, { op: "updateSlot", slotId: "s1", workout: "b" }).slots[0]).toEqual({ id: "s1", workout: "b", note: "n" });
    expect(edit(doc, { op: "updateSlot", slotId: "s1", workout: "a" }).slots[0]).toMatchObject({ overrides: [o] });
    expect(edit(doc, { op: "updateSlot", slotId: "s1", workout: "b", overrides: [o] }).slots[0]).toMatchObject({ workout: "b", overrides: [o] });
  });

  it("an updateBlock override may only set the kinds' number fields", () => {
    const ok = { op: "updateBlock", blockId: "b1", for: "sets", patch: { restSeconds: 90, rounds: 2 } };
    expect(OverrideSchema.safeParse(ok).success).toBe(true);
    const mode = OverrideSchema.safeParse({ ...ok, patch: { mode: "drop" } });
    expect(mode.success).toBe(false);
    expect(mode.error?.issues[0]?.message).toContain('"mode" changes the block itself, so edit the workout instead');
    expect(OverrideSchema.safeParse({ ...ok, patch: {} }).success).toBe(false);
    expect(OverrideSchema.safeParse({ ...ok, patch: { title: "x" } }).success).toBe(false);
    expect(rejected(build(["a"]), { op: "updateSlot", slotId: "s1", overrides: [{ ...ok, patch: { mode: "drop" } }] })).toContain("edit the workout instead");
  });

  it("moveSlot head: dropped before a section's first slot it becomes that section's first; in place it changes only the section", () => {
    // W1: s1 s2 | W2: s3 s4
    const doc = edit(build(["a", "b", "c", "a"]), { op: "setSections", sections: [{ from: "s1", title: "W1" }, { from: "s3", title: "W2" }] });
    // s1 dropped right before s3 (index 1 of the list without s1), onto W2's top: W2 now starts at s1, W1 at s2.
    const dropped = edit(doc, { op: "moveSlot", slotId: "s1", to: 1, head: true });
    expect(dropped.slots.map((s) => s.id)).toEqual(["s2", "s1", "s3", "s4"]);
    expect(sections(dropped)).toEqual(["s2 W1", "s1 W2"]);
    // Without head the same drop joins the end of W1.
    expect(sections(edit(doc, { op: "moveSlot", slotId: "s1", to: 1 }))).toEqual(["s2 W1", "s3 W2"]);
    // Move down on W1's last slot (s2): order unchanged, W2 now starts at s2.
    const down = edit(doc, { op: "moveSlot", slotId: "s2", to: 1, head: true });
    expect(down.slots.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(sections(down)).toEqual(["s1 W1", "s2 W2"]);
    // Move up on W2's first slot (s3): order unchanged, the heading passes to s4 and s3 ends W1.
    const up = edit(doc, { op: "moveSlot", slotId: "s3", to: 2, head: false });
    expect(up.slots.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(sections(up)).toEqual(["s1 W1", "s4 W2"]);
    // Move up on a section's only slot: the heading has nowhere to go and is dropped (the app asks first).
    expect(sections(edit(up, { op: "moveSlot", slotId: "s4", to: 3, head: false }))).toEqual(["s1 W1"]);
    // Move up onto a section's first slot (s4 up past s3 in W2): s4 becomes W2's first.
    const intoTop = edit(doc, { op: "moveSlot", slotId: "s4", to: 2, head: true });
    expect(intoTop.slots.map((s) => s.id)).toEqual(["s1", "s2", "s4", "s3"]);
    expect(sections(intoTop)).toEqual(["s1 W1", "s4 W2"]);
    // head true in place on a section's own first slot changes nothing.
    expect(edit(doc, { op: "moveSlot", slotId: "s3", to: 2, head: true })).toEqual(doc);
  });

  it("nextSectionTitle prefers the positional week, never a duplicate, and does not jump past existing weeks", () => {
    expect(nextSectionTitle([])).toBe("Week 1");
    const w13 = [{ title: "Week 1" }, { title: "Week 3" }];
    expect(nextSectionTitle(w13, 1)).toBe("Week 2"); // a gap: the positional title is free
    expect(nextSectionTitle(w13, 2)).toBe("Week 4"); // after every heading, Week 3 taken: the next number
    const six = [1, 2, 3, 4, 5, 6].map((n) => ({ title: `Week ${n}` }));
    expect(nextSectionTitle(six, 0)).toBe("New section"); // above Week 1: not "Week 7"
    expect(nextSectionTitle(six, 3)).toBe("New section"); // between weeks
    expect(nextSectionTitle(six)).toBe("Week 7");
    // Other headings do not count as weeks: after Week 1, "Deload", Week 2 comes Week 3.
    expect(nextSectionTitle([{ title: "Week 1" }, { title: "Deload" }, { title: "Week 2" }])).toBe("Week 3");
    expect(nextSectionTitle([{ title: "Base" }, { title: "Peak" }], 2)).toBe("Section 3");
  });

  it("describe and reasons are total and readable for hostile stored values", () => {
    const hostile: Override[] = [
      setRx("i2", "jefferson-curl", { sets: { toString: 1 } }),
      setRx("i2", "jefferson-curl", { sets: { valueOf: 1, toString: 1 }, targets: [null, [1, 2], { reps: -5 }] }),
      setRx("i2", "jefferson-curl", { targets: { reps: 8 }, ladder: { top: null, step: { toString: 1 } } }),
      setRx("i2", "jefferson-curl", { target: null, weird: [null, { a: { b: -1 } }] }),
      { op: "updateBlock", blockId: bid("b1"), for: "sets", patch: { restSeconds: -5 } },
      { op: "updateBlock", blockId: bid("b1"), for: "timed", patch: { workSeconds: 1 } },
    ];
    const r = applyOverrides(workout(), hostile, LIB);
    expect(r.doc).toEqual(workout());
    for (const x of r.results) {
      expect(x.ok).toBe(false);
      expect(x.describe).not.toMatch(/[{}]|function|native code/);
      if (!x.ok) expect(x.reason).not.toMatch(/\b[ib][0-9]+\b|\((sets|timed)\)|workSeconds/);
    }
    expect(r.results[1]!.describe).toBe("Jefferson curl: would set sets valueOf 1, toString 1, none / 1 / 2 / reps -5");
    expect(r.results[4]).toMatchObject({ describe: "Block 1 (Sets): would set rest -5s", reason: "Block 1 (Sets): rest must be at least 0" });
    // Labelled with the kind it was written for, not the block's kind now.
    expect(r.results[5]).toMatchObject({ describe: "Block 1 (Intervals): would set work 1s", reason: "written for Intervals, but Block 1 is Sets" });
    const doc = edit(build(["a"]), { op: "updateSlot", slotId: "s1", overrides: hostile });
    expect(() => programToMarkdown(doc, (id) => id)).not.toThrow();
  });

  it("slotsText names up to 3 slots by place and groups more by their label in the section", () => {
    expect(slotsText([{ label: "Week 1 · C" }, { label: "Week 2 · C" }])).toBe("Week 1 · C, Week 2 · C");
    expect(slotsText(["Week 1 · C", "Week 2 · C", "Week 3 · C", "Week 4 · C"].map((label) => ({ label })))).toBe("C x4");
    expect(slotsText([{ label: "Week 2 · A" }, { label: "Week 2 · A" }])).toBe("Week 2 · A x2");
  });

  it("markdown shows sections, notes and overrides (raw without a describe function)", () => {
    const o = setRx("i2", "jefferson-curl", { targets: [{ reps: 8, kg: 12 }] });
    const doc = edit(build(["a", "b"]), { op: "repeatAsWeeks", times: 2, title: "Week" }, { op: "updateSlot", slotId: "s3", note: "heavier", overrides: [o] });
    const md = programToMarkdown(doc, (id) => id.toUpperCase());
    expect(md).toContain("mode: once\n\n## Week 1\n1. [s1]");
    expect(md).toContain("## Week 2\n3. [s3] A (a)\n   note: heavier\n   change 1: {");
    expect(programToMarkdown(doc, (id) => id, () => "Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg (applies)")).toContain("   change 1: Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg (applies)");
  });
});

const LIB = libraryOf([
  exercise("burpee", ["cardio_hiit"], { name: "Burpee" }),
  exercise("jefferson-curl", ["spine_flexion_extension", "hamstrings"], { name: "Jefferson curl" }),
  exercise("db-romanian-deadlift", ["hamstrings"], { name: "Romanian deadlift" }),
]);

/** Burpees 3 x 10 and Jefferson curl 3 x 8 @ 8kg as a superset (b1: i1, i2), rest 60s. */
const workout = (): WorkoutDoc => {
  const r = buildDoc(
    {
      name: "Hinge",
      blocks: [
        {
          kind: "sets",
          mode: "straight",
          restSeconds: 60,
          items: [
            { exercise: xid("burpee"), sets: 3, targets: [{ reps: 10 }] },
            { exercise: xid("jefferson-curl"), sets: 3, targets: [{ reps: 8, kg: 8 }] },
          ],
        },
      ],
    },
    LIB,
  );
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const wEdit = (doc: WorkoutDoc, ...ops: EditOp[]): WorkoutDoc => {
  const r = applyOps(doc, ops, LIB);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const targets = (doc: WorkoutDoc) => doc.blocks[0]!.items.map((i) => ("targets" in i ? i.targets : null));
const HEAVIER = setRx("i2", "jefferson-curl", { targets: [{ reps: 8, kg: 12 }] });

describe("applyOverrides", () => {
  it("Jefferson curl to 12 kg leaves the burpees untouched", () => {
    const { doc, results } = applyOverrides(workout(), [HEAVIER], LIB);
    expect(targets(doc)).toEqual([[{ reps: 10 }], [{ reps: 8, kg: 12 }]]);
    expect(results).toEqual([{ override: HEAVIER, ok: true, describe: "Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg" }]);
  });

  it("an item that is gone, or now holds another exercise, is stale and the doc is unchanged", () => {
    const gone = wEdit(workout(), { op: "removeItem", itemId: iid("i2") });
    expect(applyOverrides(gone, [HEAVIER], LIB)).toEqual({
      doc: gone,
      results: [{ override: HEAVIER, ok: false, reason: "Jefferson curl was removed from this workout", describe: "Jefferson curl: would set 8 reps @ 12kg" }],
    });
    // Another Jefferson curl entry in the workout is not the one the override was written for.
    const two = wEdit(workout(), { op: "addItems", blockId: bid("b1"), exercises: [xid("jefferson-curl")] }, { op: "removeItem", itemId: iid("i2") });
    expect(applyOverrides(two, [HEAVIER], LIB).results[0]).toMatchObject({ ok: false, reason: expect.stringContaining("another Jefferson curl in this workout is a different entry") });
    // Known limit (decisions.md): item ids are 1 + max, so a recreated item with the same exercise gets i2 back and inherits the override.
    const recreated = wEdit(gone, { op: "addItems", blockId: bid("b1"), exercises: [xid("jefferson-curl")] });
    expect(applyOverrides(recreated, [HEAVIER], LIB).results[0]!.ok).toBe(true);
    const swapped = wEdit(workout(), { op: "replaceItem", itemId: iid("i2"), exercise: xid("db-romanian-deadlift") });
    const r = applyOverrides(swapped, [HEAVIER], LIB);
    expect(r.doc).toEqual(swapped);
    expect(r.results[0]).toMatchObject({ ok: false, reason: "written for Jefferson curl, but that item is Romanian deadlift" });
  });

  it("updateBlock applies to its kind and is stale once the block has another kind", () => {
    const rest: Override = { op: "updateBlock", blockId: bid("b1"), for: "sets", patch: { restSeconds: 90 } };
    const applied = applyOverrides(workout(), [rest], LIB);
    expect(applied.results[0]).toEqual({ override: rest, ok: true, describe: "Block 1 (Sets): superset, rest 60s -> superset, rest 90s" });
    const emom = wEdit(workout(), { op: "changeKind", blockId: bid("b1"), kind: "emom" });
    expect(applyOverrides(emom, [rest], LIB).results[0]).toMatchObject({ ok: false, reason: "written for Sets, but Block 1 is EMOM", describe: "Block 1 (Sets): would set rest 90s" });
    const gone = wEdit(workout(), { op: "removeBlock", blockId: bid("b1") });
    expect(applyOverrides(gone, [rest], LIB).results[0]).toMatchObject({ ok: false, reason: "the Sets block it was written for was removed", describe: "Sets block: would set rest 90s" });
  });

  it("a prescription the kind rejects is stale with the op's own message", () => {
    const two = setRx("i2", "jefferson-curl", { targets: [{ reps: 8 }, { reps: 6 }] });
    const r = applyOverrides(workout(), [two], LIB);
    expect(r.doc).toEqual(workout());
    expect(r.results[0]).toMatchObject({ ok: false, reason: expect.stringContaining("straight needs exactly one target") });
    // Reasons and describe lines name exercises and block positions, never internal ids.
    expect(r.results[0]).toMatchObject({ reason: expect.not.stringMatching(/\b[ib][0-9]+\b/) });
    expect(describeOverride(workout(), two, LIB)).toBe("Jefferson curl: would set 8 reps / 6 reps");
  });

  it("applies in order (a later override sees the earlier one), skips a broken one between, never throws", () => {
    const sets5: Override = setRx("i2", "jefferson-curl", { sets: 5 });
    const broken: Override = setRx("i9", "burpee", { targets: [{ reps: 1 }] });
    const nonsense = { op: "setPrescription", itemId: "i1", for: "burpee", prescription: { targets: "lots" } } as unknown as Override;
    const r = applyOverrides(workout(), [HEAVIER, broken, nonsense, sets5], LIB);
    expect(r.results.map((x) => x.ok)).toEqual([true, false, false, true]);
    expect(r.results[3]!.describe).toBe("Jefferson curl: 3 x 8 @ 12kg -> 5 x 8 @ 12kg");
    const item = r.doc.blocks[0]!.items[1]!;
    expect(item).toMatchObject({ sets: 5, targets: [{ reps: 8, kg: 12 }] });
  });
});
