import { describe, expect, it } from "vitest";
import { type PlayerEvent, type PlayerState, start, step, view } from "../../shared/runner/player";
import { compileProgram } from "../../shared/runner/compile";
import { countdownCues, type Program, type Segment } from "../../shared/runner/program";
import { emptyDoc, type WorkoutDoc } from "../../shared/workout/doc";
import { applyOps, buildDoc, type EditOp } from "../../shared/workout/ops";
import { UPPER_A } from "../../shared/workout/examples";
import { bid, LIB } from "./fixtures";

const one = (block: object, ...more: unknown[]): WorkoutDoc => {
  const r = applyOps(emptyDoc({ name: "t" }), [{ op: "addBlock", block }, ...more] as EditOp[], LIB);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const segs = (doc: WorkoutDoc) => compileProgram(doc, LIB).segments;

describe("countdownCues", () => {
  it("3-2-1 and end, with one halfway beep when asked", () => {
    expect(countdownCues(60, false)).toEqual([
      { at: 57, sound: "countdown" },
      { at: 58, sound: "countdown" },
      { at: 59, sound: "countdown" },
      { at: 60, sound: "end" },
    ]);
    expect(countdownCues(60, true)[0]).toEqual({ at: 30, sound: "halfway" });
    expect(countdownCues(60, true)).toHaveLength(5);
  });
  it("a short countdown keeps only the beeps that fit", () => {
    expect(countdownCues(2, false)).toEqual([
      { at: 1, sound: "countdown" },
      { at: 2, sound: "end" },
    ]);
  });
});

describe("compile per kind", () => {
  it("free: one stopwatch segment ending on tap, beeping at the target", () => {
    const [s, ...rest] = segs(one({ kind: "free", targetMinutes: 10, items: ["side-plank"] }));
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ role: "work", clock: { type: "stopwatch", targetSeconds: 600 }, start: "auto", end: "tap", lines: [{ exercise: "side-plank", leftRight: true }] });
    expect(s!.cues).toEqual([{ at: 600, sound: "end" }]);
    expect(segs(one({ kind: "free" }))[0]).toMatchObject({ clock: { type: "stopwatch" }, cues: [] });
  });
  it("timed: work per item per round, rests between, round rest between rounds, no trailing rest", () => {
    const s = segs(one({ kind: "timed", workSeconds: 40, restSeconds: 20, rounds: 2, roundRestSeconds: 60, items: ["push-up", "side-plank"] }));
    expect(s.map((x) => `${x.role}:${x.clock.type === "countdown" ? x.clock.seconds : "-"}`)).toEqual(["work:40", "rest:20", "work:40", "rest:60", "work:40", "rest:20", "work:40"]);
    expect(s[2]!.heading).toBe("Round 1/2 · 2/2");
    expect(s.every((x) => x.end === "clock" && "start" in x && x.start === "auto")).toBe(true);
    expect(s[0]!.cues.some((c) => c.sound === "halfway")).toBe(false);
    expect(s[2]!.cues).toContainEqual({ at: 20, sound: "halfway" });
  });
  it("timed: rest 0 means no rest segments", () => {
    expect(segs(one({ kind: "timed", workSeconds: 30, restSeconds: 0, rounds: 2, items: ["push-up"] }))).toHaveLength(2);
  });
  it("emom: one countdown per interval cycling items; a timed leftRight target beeps at its half", () => {
    const doc = one({ kind: "emom", minutes: 4, items: ["pull-up", { exercise: "side-plank", target: { seconds: 40 } }] });
    const s = segs(doc);
    expect(s.map((x) => x.lines[0]!.exercise)).toEqual(["pull-up", "side-plank", "pull-up", "side-plank"]);
    expect(s[1]).toMatchObject({ heading: "Minute 2/4", clock: { type: "countdown", seconds: 60 }, start: "auto", end: "clock" });
    expect(s[0]!.cues.filter((c) => c.sound === "halfway")).toEqual([]);
    expect(s[1]!.cues.filter((c) => c.sound === "halfway")).toEqual([{ at: 20, sound: "halfway" }]);
  });
  it("amrap: one countdown with all items, a round counter, a halfway cue then 3-2-1 and end", () => {
    const s = segs(one({ kind: "amrap", minutes: 12, items: ["push-up", "pull-up"] }));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ clock: { type: "countdown", seconds: 720 }, roundCounter: true, end: "clock" });
    expect(s[0]!.lines).toHaveLength(2);
    expect(s[0]!.cues.map((c) => c.sound)).toEqual(["halfway", "countdown", "countdown", "countdown", "end"]);
    expect(s[0]!.cues[0]!.at).toBe(360);
  });
  it("sets: reps work ends on tap, timed work counts down the total (never doubled), rest waits for a tap", () => {
    const doc = one(
      { kind: "sets", restSeconds: 60, items: [{ exercise: "push-up", sets: 3, targets: [{ reps: 8 }] }, { exercise: "side-plank", sets: 2, targets: [{ seconds: 30 }] }] },
    );
    const s = segs(doc);
    expect(s.map((x) => `${x.role}:${x.lines[0]?.exercise ?? ""}`)).toEqual([
      "work:push-up",
      "work:side-plank",
      "rest:",
      "work:push-up",
      "work:side-plank",
      "rest:",
      "work:push-up",
    ]);
    expect(s[0]).toMatchObject({ heading: "Set 1/3 · A", clock: { type: "none" }, end: "tap", cues: [] });
    expect(s[1]).toMatchObject({ heading: "Set 1/3 · B", clock: { type: "countdown", seconds: 30 }, end: "clock" });
    expect(s[1]!.cues).toContainEqual({ at: 15, sound: "halfway" });
    expect(s[2]).toMatchObject({ role: "rest", clock: { type: "countdown", seconds: 60 }, start: "tap", end: "clock" });
  });
  it("sets: pyramid uses target r in set r, drop shows the chain", () => {
    const p = segs(one({ preset: "pyramid", restSeconds: 0 }, { op: "addItems", blockId: "b1", exercises: ["push-up"] }));
    expect(p.map((x) => x.lines[0]!.target)).toEqual([{ reps: 12 }, { reps: 10 }, { reps: 8 }]);
    const d = segs(one({ preset: "drop", restSeconds: 0, items: ["db-skull-crusher"] }));
    expect(d[0]!.lines[0]!.drops).toEqual([{ reps: 12 }, { reps: 10 }, { reps: 8 }]);
    expect(d[0]).toMatchObject({ clock: { type: "none" }, end: "tap" });
  });
  it("an empty block compiles to nothing and is skipped in the program", () => {
    const doc = one({ kind: "timed" }, { op: "addBlock", block: { kind: "amrap", items: ["push-up"] } });
    const prog = compileProgram(doc, LIB);
    expect(prog.blocks).toEqual([{ blockId: "b2", title: "AMRAP", firstSegment: 0, segmentCount: 1 }]);
  });
});

describe("Upper A", () => {
  it("builds, validates and compiles to the documented segment counts", () => {
    const r = buildDoc(UPPER_A, LIB);
    if (!r.ok) throw new Error(r.error.message);
    const prog = compileProgram(r.doc, LIB);
    expect(prog.blocks.map((b) => [b.blockId, b.title, b.firstSegment, b.segmentCount])).toEqual([
      ["b1", "warmup", 0, 5],
      ["b2", "strength", 5, 11],
      ["b3", "drop", 16, 5],
      ["b4", "finisher", 21, 8],
    ]);
    const count = (blockId: string, role: string) => prog.segments.filter((s) => s.blockId === blockId && s.role === role).length;
    expect([count("b1", "work"), count("b1", "rest")]).toEqual([3, 2]);
    expect([count("b2", "work"), count("b2", "rest")]).toEqual([8, 3]);
    expect(prog.segments.filter((s) => s.blockId === "b2" && s.role === "rest").every((s) => "start" in s && s.start === "tap")).toBe(true);
    expect([count("b3", "work"), count("b3", "rest")]).toEqual([3, 2]);
    expect([count("b4", "work"), count("b4", "rest")]).toEqual([8, 0]);
  });
});

// ---- player ----

const cd = (seconds: number, extra: Partial<Segment> = {}): Segment =>
  ({ blockId: bid("b1"), role: "work", heading: "", lines: [], clock: { type: "countdown", seconds }, start: "auto", end: "clock", cues: countdownCues(seconds, false), ...extra }) as Segment;
const program = (...segments: Segment[]): Program => ({ blocks: [{ blockId: bid("b1"), title: "b", firstSegment: 0, segmentCount: segments.length }], segments });
const T0 = 1_000_000;
const run = (p: Program, s: PlayerState, ...events: PlayerEvent[]) => {
  const cues = [];
  for (const e of events) {
    const r = step(p, s, e);
    s = r.state;
    cues.push(...r.cues);
  }
  return { s, cues };
};

describe("player", () => {
  it("starts the first segment running, fires cues once as time passes, and advances on the clock", () => {
    const p = program(cd(10), cd(10));
    let s = start(p, T0);
    expect(view(p, s, T0)).toMatchObject({ seconds: 10, blockIndex: 0, waitingForTap: false });
    let r = step(p, s, { type: "tick", now: T0 + 7_500 });
    expect(r.cues).toEqual([{ at: 7, sound: "countdown" }]);
    r = step(p, r.state, { type: "tick", now: T0 + 7_600 });
    expect(r.cues).toEqual([]);
    r = step(p, r.state, { type: "tick", now: T0 + 10_200 });
    expect(r.cues.map((c) => c.sound)).toContain("end");
    expect(r.state.index).toBe(1);
    expect(view(p, r.state, T0 + 10_200).seconds).toBe(10);
    s = r.state;
    expect(view(p, s, T0 + 12_200).seconds).toBe(8);
  });
  it("carries the overshoot into an auto-started next segment", () => {
    const p = program(cd(10), cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 13_000 });
    expect(r.state.index).toBe(1);
    expect(view(p, r.state, T0 + 13_000).seconds).toBe(7);
  });
  it("after a throttled gap, catches up across segments and emits cues only for the final position, once per sound", () => {
    const p = program(cd(10), cd(10), cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 29_500 });
    expect(r.state.index).toBe(2);
    expect(view(p, r.state, T0 + 29_500).seconds).toBe(1);
    expect(r.cues).toEqual([{ at: 7, sound: "countdown" }]);
  });
  it("a gap past the last segment finishes", () => {
    const p = program(cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 60_000 });
    expect(r.state.finished).toBe(true);
    expect(view(p, r.state, T0 + 60_000).current).toBeNull();
  });
  it("a tap-started rest waits, and the overshoot is not carried into it", () => {
    const p = program(cd(10), cd(60, { role: "rest", start: "tap" } as Partial<Segment>), cd(10));
    let { s } = run(p, start(p, T0), { type: "tick", now: T0 + 15_000 });
    expect(s.index).toBe(1);
    expect(view(p, s, T0 + 20_000)).toMatchObject({ waitingForTap: true, seconds: 60 });
    ({ s } = run(p, s, { type: "tap", now: T0 + 20_000 }, { type: "tick", now: T0 + 30_000 }));
    expect(view(p, s, T0 + 30_000)).toMatchObject({ waitingForTap: false, seconds: 50 });
  });
  it("a no-clock reps segment ends on tap", () => {
    const reps = { blockId: bid("b1"), role: "work", heading: "", lines: [], clock: { type: "none" }, end: "tap", cues: [] } as Segment;
    const p = program(reps, cd(10));
    let { s } = run(p, start(p, T0), { type: "tick", now: T0 + 99_000 });
    expect(s.index).toBe(0);
    ({ s } = run(p, s, { type: "tap", now: T0 + 100_000 }));
    expect(s.index).toBe(1);
    expect(view(p, s, T0 + 101_000).seconds).toBe(9);
  });
  it("tap on a round-counter segment counts rounds", () => {
    const p = program(cd(600, { roundCounter: true }));
    const { s } = run(p, start(p, T0), { type: "tap", now: T0 + 1000 }, { type: "tap", now: T0 + 2000 });
    expect(s.rounds).toEqual({ 0: 2 });
    expect(s.index).toBe(0);
  });
  it("pause freezes the clock and resume continues from there", () => {
    const p = program(cd(10));
    const { s } = run(p, start(p, T0), { type: "pause", now: T0 + 3_000 }, { type: "tick", now: T0 + 50_000 }, { type: "resume", now: T0 + 60_000 });
    expect(s.finished).toBe(false);
    expect(view(p, s, T0 + 61_000).seconds).toBe(6);
  });
  it("skip, back and skipBlock move between segments and blocks", () => {
    const segments = [cd(10), cd(10), cd(10, { blockId: bid("b2") }), cd(10, { blockId: bid("b2") })];
    const p: Program = {
      blocks: [
        { blockId: bid("b1"), title: "a", firstSegment: 0, segmentCount: 2 },
        { blockId: bid("b2"), title: "b", firstSegment: 2, segmentCount: 2 },
      ],
      segments,
    };
    let { s } = run(p, start(p, T0), { type: "skip", now: T0 + 1000 });
    expect(s.index).toBe(1);
    ({ s } = run(p, s, { type: "back", now: T0 + 2000 }));
    expect(s.index).toBe(0);
    expect(view(p, s, T0 + 2000).seconds).toBe(10);
    ({ s } = run(p, s, { type: "skipBlock", now: T0 + 3000 }));
    expect([s.index, view(p, s, T0 + 3000).blockIndex]).toEqual([2, 1]);
    ({ s } = run(p, s, { type: "skipBlock", now: T0 + 4000 }));
    expect(s.finished).toBe(true);
  });
  it("an empty program starts finished", () => {
    expect(start({ blocks: [], segments: [] }, T0).finished).toBe(true);
  });
  it("plays every kind of Upper A to the end with taps and ticks", () => {
    const r = buildDoc(UPPER_A, LIB);
    if (!r.ok) throw new Error(r.error.message);
    const p = compileProgram(r.doc, LIB);
    let s = start(p, T0);
    let now = T0;
    for (let n = 0; n < 500 && !s.finished; n++) {
      now += 30_000;
      s = step(p, s, { type: "tick", now }).state;
      if (view(p, s, now).waitingForTap || p.segments[s.index]?.end === "tap") s = step(p, s, { type: "tap", now }).state;
    }
    expect(s.finished).toBe(true);
  });
});
