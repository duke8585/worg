import { describe, expect, it } from "vitest";
import { type PlayerEvent, type PlayerState, start, step, view } from "../../shared/runner/player";
import { compileTimeline, DEFAULT_READY_SECONDS } from "../../shared/runner/compile";
import { countdownCues, type Timeline, type Segment } from "../../shared/runner/timeline";
import { emptyDoc, type WorkoutDoc } from "../../shared/workout/doc";
import { applyOps, buildDoc, type EditOp } from "../../shared/workout/ops";
import { UPPER_A } from "../../shared/workout/examples";
import { estimateSeconds } from "../../shared/workout/derive";
import { summarizeBlock } from "../../shared/kinds/registry";
import { bid, LIB } from "./fixtures";

const one = (block: object, ...more: unknown[]): WorkoutDoc => {
  const r = applyOps(emptyDoc({ name: "t" }), [{ op: "addBlock", block }, ...more] as EditOp[], LIB);
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
// Per-kind timelines are asserted without the get-ready countdown; "block start" below covers it.
const segs = (doc: WorkoutDoc) => compileTimeline(doc, LIB, 0).segments;

describe("countdownCues", () => {
  it("3-2-1 and end, with a side switch at the half when asked", () => {
    expect(countdownCues(60, false)).toEqual([
      { at: 57, sound: "countdown" },
      { at: 58, sound: "countdown" },
      { at: 59, sound: "countdown" },
      { at: 60, sound: "end" },
    ]);
    expect(countdownCues(60, true)[0]).toEqual({ at: 30, sound: "switch" });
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
    expect(s[0]!.cues.some((c) => c.sound === "switch")).toBe(false);
    expect(s[2]!.cues).toContainEqual({ at: 20, sound: "switch" });
  });
  it("timed: rest 0 means no rest segments", () => {
    expect(segs(one({ kind: "timed", workSeconds: 30, restSeconds: 0, rounds: 2, items: ["push-up"] }))).toHaveLength(2);
  });
  it("runs a 30-minute ladder without another ready countdown and retains the other block limits", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ exercise: "pull-up", target: { reps: i + 1 } }));
    const doc = one({ kind: "emom", minutes: 30, items });
    expect(compileTimeline(doc, LIB, 15).segments).toHaveLength(31);
    expect(segs(doc)[29]?.lines[0]?.target).toEqual({ reps: 30 });
    expect(() => one({ kind: "emom", items: [...items, items[0]] })).toThrow();
    expect(() => one({ kind: "timed", items: Array(21).fill("pull-up") })).toThrow();
  });

  it("emom: all exercises share each clock, with no automatic side switch during a self-paced complex", () => {
    const block = {
      kind: "emom",
      minutes: 2,
      intervalSeconds: 90,
      allEachMinute: true,
      items: [
        { exercise: "side-plank", target: { seconds: 40 } },
        { exercise: "pull-up", target: { reps: 5 } },
      ],
    };
    const doc = one(block);
    const intervals = segs(doc);
    expect(intervals).toHaveLength(2);
    for (const interval of intervals) {
      expect(interval.lines).toMatchObject(block.items);
      expect(interval.clock).toEqual({ type: "countdown", seconds: 90 });
      expect(interval.cues).toEqual(countdownCues(90, false));
    }
    expect(summarizeBlock(doc.blocks[0]!, LIB)[0]).toContain("all exercises each interval");
    const rotating = one(block, { op: "updateBlock", blockId: "b1", patch: { allEachMinute: false } });
    expect(segs(rotating).map((s) => s.lines.map((l) => l.exercise))).toEqual([["side-plank"], ["pull-up"]]);
    expect(() => one({ ...block, allEachMinute: "yes" })).toThrow();
  });
  it("emom: one countdown per interval cycling items; a timed leftRight target switches at its half", () => {
    const doc = one({ kind: "emom", minutes: 4, items: ["pull-up", { exercise: "side-plank", target: { seconds: 40 } }] });
    const s = segs(doc);
    expect(s.map((x) => x.lines[0]!.exercise)).toEqual(["pull-up", "side-plank", "pull-up", "side-plank"]);
    expect(s[1]).toMatchObject({ heading: "Minute 2/4", clock: { type: "countdown", seconds: 60 }, start: "auto", end: "clock" });
    expect(s[0]!.cues.filter((c) => c.sound === "switch")).toEqual([]);
    expect(s[1]!.cues.filter((c) => c.sound === "switch")).toEqual([{ at: 20, sound: "switch" }]);
  });
  it("amrap: one countdown with all items, a round counter, 3-2-1 and end", () => {
    const s = segs(one({ kind: "amrap", minutes: 12, items: ["push-up", "pull-up"] }));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ clock: { type: "countdown", seconds: 720 }, roundCounter: true, end: "clock" });
    expect(s[0]!.lines).toHaveLength(2);
    expect(s[0]!.cues.map((c) => c.sound)).toEqual(["countdown", "countdown", "countdown", "end"]);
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
    expect(s[1]!.cues).toContainEqual({ at: 15, sound: "switch" });
    expect(s[2]).toMatchObject({ role: "rest", clock: { type: "countdown", seconds: 60 }, start: "auto", end: "clock" });
  });
  it("sets: pyramid plays one set per step with the chain on the line, drop with no rest is one tap segment", () => {
    const p = segs(one({ preset: "pyramid", restSeconds: 0 }, { op: "addItems", blockId: "b1", exercises: ["push-up"] }));
    expect(p.map((x) => x.lines[0]!.target)).toEqual([{ reps: 4 }, { reps: 8 }, { reps: 12 }, { reps: 8 }, { reps: 4 }]);
    expect(p[3]).toMatchObject({ heading: "Set 4/5", lines: [{ chain: { at: 3 } }] });
    const d = segs(one({ preset: "drop", items: ["db-skull-crusher"] }));
    expect(d).toHaveLength(1);
    expect(d[0]!.lines[0]!.drops).toEqual([{ reps: 12 }, { reps: 8 }, { reps: 4 }]);
    expect(d[0]).toMatchObject({ heading: "Drop set", clock: { type: "none" }, end: "tap" });
  });
  const shape = (s: Segment[]) => s.map((x) => (x.role === "rest" ? `rest:${x.clock.type === "countdown" ? x.clock.seconds : ""}:${"start" in x ? x.start : ""}` : `${x.heading}=${x.lines[0]!.exercise}`));
  it("sets: pyramid with rounds rests between sets and between rounds", () => {
    const s = segs(one({ kind: "sets", mode: "pyramid", rounds: 2, restSeconds: 20, roundRestSeconds: 60, items: [{ exercise: "push-up", ladder: { top: { reps: 3 }, step: 2 } }] }));
    expect(shape(s)).toEqual([
      "Round 1/2 · Set 1/3=push-up",
      "rest:20:auto",
      "Round 1/2 · Set 2/3=push-up",
      "rest:20:auto",
      "Round 1/2 · Set 3/3=push-up",
      "rest:60:auto",
      "Round 2/2 · Set 1/3=push-up",
      "rest:20:auto",
      "Round 2/2 · Set 2/3=push-up",
      "rest:20:auto",
      "Round 2/2 · Set 3/3=push-up",
    ]);
    expect(s[6]!.heading).toBe("Round 2/2 · Set 1/3");
    expect(s[5]!.heading).toBe("Rest between rounds");
  });
  it("sets: multi-item pyramid does step k of each item in turn, then the rest; a shorter chain drops out at the end", () => {
    const s = segs(
      one({
        kind: "sets",
        mode: "pyramid",
        restSeconds: 30,
        items: [
          { exercise: "push-up", ladder: { top: { reps: 5 }, step: 2 } },
          { exercise: "pull-up", ladder: { top: { reps: 3 }, step: 2 } },
        ],
      }),
    );
    expect(shape(s)).toEqual([
      "Set 1/5 · A=push-up",
      "Set 1/5 · B=pull-up",
      "rest:30:auto",
      "Set 2/5 · A=push-up",
      "Set 2/5 · B=pull-up",
      "rest:30:auto",
      "Set 3/5 · A=push-up",
      "Set 3/5 · B=pull-up",
      "rest:30:auto",
      "Set 4/5 · A=push-up",
      "rest:30:auto",
      "Set 5/5 · A=push-up",
    ]);
  });
  it("sets: drop with rest between drops plays each drop, every rest starts by itself, rounds rest between too", () => {
    const doc = one({ kind: "sets", mode: "drop", restSeconds: 10, rounds: 2, roundRestSeconds: 45, items: [{ exercise: "side-plank", ladder: { top: { seconds: 30 }, step: 10 } }] });
    const s = segs(doc);
    expect(shape(s)).toEqual([
      "Round 1/2 · Top=side-plank",
      "rest:10:auto",
      "Round 1/2 · Drop 1/2=side-plank",
      "rest:10:auto",
      "Round 1/2 · Drop 2/2=side-plank",
      "rest:45:auto",
      "Round 2/2 · Top=side-plank",
      "rest:10:auto",
      "Round 2/2 · Drop 1/2=side-plank",
      "rest:10:auto",
      "Round 2/2 · Drop 2/2=side-plank",
    ]);
    expect(s[2]).toMatchObject({ clock: { type: "countdown", seconds: 20 }, lines: [{ chain: { at: 1 } }] });
    // 2 x (30 + 10 + 20 + 10 + 10) + 45
    expect(estimateSeconds(doc, LIB)).toBe(205);
  });
  it("sets: drop without rest between drops counts its timed chain in the estimate", () => {
    const doc = one({ kind: "sets", mode: "drop", rounds: 2, roundRestSeconds: 30, items: [{ exercise: "side-plank", ladder: { top: { seconds: 30 }, step: 10 } }] });
    expect(estimateSeconds(doc, LIB)).toBe(2 * 60 + 30);
  });
  it("sets: summaries name the mode, rests and rounds; items show the chain and ladder", () => {
    const doc = one({ kind: "sets", mode: "pyramid", rounds: 2, items: [{ exercise: "push-up", ladder: { top: { reps: 3 }, step: 2 } }] });
    expect(summarizeBlock(doc.blocks[0]!, LIB)).toEqual(["pyramid, rest 30s between sets, 2 rounds, 90s between rounds", "Push-up 1 / 3 / 1 (top 3, step 2)"]);
    const drop = one({ preset: "drop", items: ["push-up", "pull-up"] });
    expect(summarizeBlock(drop.blocks[0]!, LIB)[0]).toBe("superset, drop set, no rest between drops");
  });
  it("an empty block compiles to nothing and is skipped in the timeline", () => {
    const doc = one({ kind: "timed" }, { op: "addBlock", block: { kind: "amrap", items: ["push-up"] } });
    const tl = compileTimeline(doc, LIB, 0);
    expect(tl.blocks).toEqual([{ blockId: "b2", title: "AMRAP", heading: "12 min AMRAP", firstSegment: 0, segmentCount: 1 }]);
  });
});

describe("Upper A", () => {
  it("builds, validates and compiles to the documented segment counts", () => {
    const r = buildDoc(UPPER_A, LIB);
    if (!r.ok) throw new Error(r.error.message);
    const tl = compileTimeline(r.doc, LIB, DEFAULT_READY_SECONDS);
    expect(tl.blocks.map((b) => [b.blockId, b.title, b.firstSegment, b.segmentCount])).toEqual([
      ["b1", "warmup", 0, 6],
      ["b2", "strength", 6, 12],
      ["b3", "drop", 18, 6],
      ["b4", "finisher", 24, 9],
    ]);
    const count = (blockId: string, role: string) => tl.segments.filter((s) => s.blockId === blockId && s.role === role).length;
    expect([count("b1", "work"), count("b1", "rest")]).toEqual([3, 2]);
    expect([count("b2", "work"), count("b2", "rest")]).toEqual([8, 3]);
    expect(tl.segments.filter((s) => s.blockId === "b2" && s.role === "rest").every((s) => "start" in s && s.start === "auto")).toBe(true);
    expect([count("b3", "work"), count("b3", "rest")]).toEqual([3, 2]);
    expect([count("b4", "work"), count("b4", "rest")]).toEqual([8, 0]);
    expect(tl.blocks.map((b) => tl.segments[b.firstSegment]!.role)).toEqual(["ready", "ready", "ready", "ready"]);
  });
});

describe("block start", () => {
  const stance = { kind: "sets", restSeconds: 30, items: [{ exercise: "side-plank", sets: 3, targets: [{ seconds: 40 }] }] };
  const timeline = (tl: Timeline) => tl.segments.map((s) => `${s.role}:${s.clock.type === "countdown" ? s.clock.seconds : "-"}`);

  it("every block, the first included, opens with a 15s get-ready countdown by default", () => {
    const tl = compileTimeline(one(stance, { op: "addBlock", block: stance }), LIB, DEFAULT_READY_SECONDS);
    expect(timeline(tl)).toEqual([
      ...["ready:15", "work:40", "rest:30", "work:40", "rest:30", "work:40"],
      ...["ready:15", "work:40", "rest:30", "work:40", "rest:30", "work:40"],
    ]);
    expect(tl.blocks.map((b) => tl.segments[b.firstSegment]!.role)).toEqual(["ready", "ready"]);
    expect(view(tl, start(tl, T0), T0 + 5_000)).toMatchObject({ current: { role: "ready" }, blockIndex: 0, seconds: 10, waitingForTap: false });
  });
  it("readySeconds 0 gives no ready segment anywhere, block one starts on the Start tap", () => {
    const tl = compileTimeline(one(stance, { op: "addBlock", block: stance }), LIB, 0);
    expect(tl.segments.some((s) => s.role === "ready")).toBe(false);
    expect(view(tl, start(tl, T0), T0)).toMatchObject({ current: { role: "work" }, blockIndex: 0, seconds: 40 });
  });
  it("a custom length is the countdown's clock", () => {
    const tl = compileTimeline(one(stance), LIB, 5);
    expect(timeline(tl)[0]).toBe("ready:5");
    expect(view(tl, start(tl, T0), T0 + 1_000)).toMatchObject({ current: { role: "ready" }, seconds: 4 });
  });
  it("the first ready runs into block one, and 'Start now' skips it; the next block opens the same way", () => {
    const tl = compileTimeline(one(stance, { op: "addBlock", block: stance }), LIB, DEFAULT_READY_SECONDS);
    const blockOneStarts = T0 + 15_000;
    let { s } = run(tl, start(tl, T0), { type: "tick", now: blockOneStarts + 2_000 });
    expect(view(tl, s, blockOneStarts + 2_000)).toMatchObject({ current: { role: "work" }, blockIndex: 0, seconds: 38 });
    ({ s } = run(tl, start(tl, T0), { type: "skip", now: T0 + 1_000 }));
    expect(view(tl, s, T0 + 1_000)).toMatchObject({ current: { role: "work" }, blockIndex: 0, seconds: 40 });
    const blockOneEnds = blockOneStarts + 3 * 40_000 + 2 * 30_000;
    ({ s } = run(tl, start(tl, T0), { type: "tick", now: blockOneEnds + 5_000 }));
    expect(view(tl, s, blockOneEnds + 5_000)).toMatchObject({ current: { role: "ready" }, blockIndex: 1, seconds: 10, waitingForTap: false });
    ({ s } = run(tl, s, { type: "tick", now: blockOneEnds + 17_000 }));
    expect(view(tl, s, blockOneEnds + 17_000)).toMatchObject({ current: { role: "work" }, blockIndex: 1, seconds: 38 });
  });
  it("FitZip shape: the timed bear crawl block does not run straight into the crab hold block", () => {
    const timed = (exercise: string, sets: number, seconds: number, restSeconds: number) => ({ kind: "sets", restSeconds, items: [{ exercise, sets, targets: [{ seconds }] }] });
    const add = (block: object) => ({ op: "addBlock", block });
    const tl = compileTimeline(
      one(
        { kind: "sets", restSeconds: 90, items: [{ exercise: "push-up", sets: 1, targets: [{ reps: 12 }] }] },
        add(timed("side-plank", 4, 30, 60)),
        add(timed("dead-hang", 3, 30, 60)),
        add(timed("side-plank", 3, 30, 45)),
        add(timed("dead-hang", 1, 15, 90)),
        add(timed("side-plank", 3, 30, 60)),
      ),
      LIB,
      DEFAULT_READY_SECONDS,
    );
    expect(tl.blocks.map((b) => tl.segments[b.firstSegment]!.role)).toEqual(["ready", "ready", "ready", "ready", "ready", "ready"]);
    const blockOneDone = T0 + 15_000;
    const thirdBlockEnds = blockOneDone + (15 + 4 * 30 + 3 * 60 + 15 + 3 * 30 + 2 * 60) * 1000;
    const { s } = run(tl, start(tl, T0), { type: "tick", now: blockOneDone }, { type: "tap", now: blockOneDone }, { type: "tick", now: thirdBlockEnds + 5_000 });
    expect(view(tl, s, thirdBlockEnds + 5_000)).toMatchObject({ current: { role: "ready" }, blockIndex: 3, seconds: 10 });
  });
});

// ---- player ----

const cd = (seconds: number, extra: Partial<Segment> = {}): Segment =>
  ({ blockId: bid("b1"), role: "work", heading: "", lines: [], clock: { type: "countdown", seconds }, start: "auto", end: "clock", cues: countdownCues(seconds, false), ...extra }) as Segment;
const timeline = (...segments: Segment[]): Timeline => ({ blocks: [{ blockId: bid("b1"), title: "b", heading: "", firstSegment: 0, segmentCount: segments.length }], segments });
const T0 = 1_000_000;
const run = (p: Timeline, s: PlayerState, ...events: PlayerEvent[]) => {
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
    const p = timeline(cd(10), cd(10));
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
    const p = timeline(cd(10), cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 13_000 });
    expect(r.state.index).toBe(1);
    expect(view(p, r.state, T0 + 13_000).seconds).toBe(7);
  });
  it("after a throttled gap, catches up across segments and emits cues only for the final position, once per sound", () => {
    const p = timeline(cd(10), cd(10), cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 29_500 });
    expect(r.state.index).toBe(2);
    expect(view(p, r.state, T0 + 29_500).seconds).toBe(1);
    expect(r.cues).toEqual([{ at: 7, sound: "countdown" }]);
  });
  it("a gap past the last segment finishes", () => {
    const p = timeline(cd(10), cd(10));
    const r = step(p, start(p, T0), { type: "tick", now: T0 + 60_000 });
    expect(r.state.finished).toBe(true);
    expect(view(p, r.state, T0 + 60_000).current).toBeNull();
  });
  it("a tap-started rest waits, and the overshoot is not carried into it", () => {
    const p = timeline(cd(10), cd(60, { role: "rest", start: "tap" } as Partial<Segment>), cd(10));
    let { s } = run(p, start(p, T0), { type: "tick", now: T0 + 15_000 });
    expect(s.index).toBe(1);
    expect(view(p, s, T0 + 20_000)).toMatchObject({ waitingForTap: true, seconds: 60 });
    ({ s } = run(p, s, { type: "tap", now: T0 + 20_000 }, { type: "tick", now: T0 + 30_000 }));
    expect(view(p, s, T0 + 30_000)).toMatchObject({ waitingForTap: false, seconds: 50 });
  });
  it("a no-clock reps segment ends on tap", () => {
    const reps = { blockId: bid("b1"), role: "work", heading: "", lines: [], clock: { type: "none" }, end: "tap", cues: [] } as Segment;
    const p = timeline(reps, cd(10));
    let { s } = run(p, start(p, T0), { type: "tick", now: T0 + 99_000 });
    expect(s.index).toBe(0);
    ({ s } = run(p, s, { type: "tap", now: T0 + 100_000 }));
    expect(s.index).toBe(1);
    expect(view(p, s, T0 + 101_000).seconds).toBe(9);
  });
  it("tap on a round-counter segment counts rounds", () => {
    const p = timeline(cd(600, { roundCounter: true }));
    const { s } = run(p, start(p, T0), { type: "tap", now: T0 + 1000 }, { type: "tap", now: T0 + 2000 });
    expect(s.rounds).toEqual({ 0: 2 });
    expect(s.index).toBe(0);
  });
  it("reports a tap that starts or ends a segment, not a counted round or the clock", () => {
    const reps = { blockId: bid("b1"), role: "work", heading: "", lines: [], clock: { type: "none" }, end: "tap", cues: [] } as Segment;
    const p = timeline(reps, cd(60, { role: "rest", start: "tap" } as Partial<Segment>), cd(600, { roundCounter: true }));
    let r = step(p, start(p, T0), { type: "tap", now: T0 + 5_000 });
    expect([r.state.index, r.tapped]).toEqual([1, true]);
    r = step(p, r.state, { type: "tap", now: T0 + 6_000 });
    expect([r.state.index, r.tapped]).toEqual([1, true]);
    r = step(p, r.state, { type: "tick", now: T0 + 66_500 });
    expect([r.state.index, r.tapped]).toEqual([2, false]);
    r = step(p, r.state, { type: "tap", now: T0 + 67_000 });
    expect([r.state.rounds, r.tapped]).toEqual([{ 2: 1 }, false]);
  });
  it("pause freezes the clock and resume continues from there", () => {
    const p = timeline(cd(10));
    const { s } = run(p, start(p, T0), { type: "pause", now: T0 + 3_000 }, { type: "tick", now: T0 + 50_000 }, { type: "resume", now: T0 + 60_000 });
    expect(s.finished).toBe(false);
    expect(view(p, s, T0 + 61_000).seconds).toBe(6);
  });
  it("skip, back and skipBlock move between segments and blocks", () => {
    const segments = [cd(10), cd(10), cd(10, { blockId: bid("b2") }), cd(10, { blockId: bid("b2") })];
    const p: Timeline = {
      blocks: [
        { blockId: bid("b1"), title: "a", heading: "", firstSegment: 0, segmentCount: 2 },
        { blockId: bid("b2"), title: "b", heading: "", firstSegment: 2, segmentCount: 2 },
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
  it("an empty timeline starts finished", () => {
    expect(start({ blocks: [], segments: [] }, T0).finished).toBe(true);
  });
  it("plays every kind of Upper A to the end with taps and ticks", () => {
    const r = buildDoc(UPPER_A, LIB);
    if (!r.ok) throw new Error(r.error.message);
    const p = compileTimeline(r.doc, LIB, DEFAULT_READY_SECONDS);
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
