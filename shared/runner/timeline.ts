/**
 * What a timer plays. Kinds compile blocks into Segments; the player (player.ts) plays Segments and
 * never sees a kind. Adding a kind therefore never touches the player or the runner UI, as long as
 * the kind's behaviour is expressible as segments. compileTimeline (compile.ts) turns a doc into a Timeline.
 * This file imports no kind and no registry, so kind modules can import its helpers without a cycle. Every current kind is:
 *
 *   timed  -> work countdown, rest countdown, ... (auto-advance)
 *   emom   -> one 60s countdown per minute, showing one item or the full list (auto)
 *   amrap  -> one countdown over the whole block, showing all items, with a tap round counter
 *   free   -> one countdown-to-target or stopwatch, ends on tap
 *   sets   -> work (no clock, ends on tap "done") then rest (countdown, auto), per set; drops and rounds see sets.ts
 * compileTimeline opens every block with a "ready" countdown (15s by default, a per-device setting).
 */
import type { ExerciseId, Library } from "../exercise";
import type { BlockId } from "../kinds/kind";
import type { Target } from "../target";

export type Clock =
  | { type: "countdown"; seconds: number }
  /** Counts up. `targetSeconds` beeps once when reached but does not end the segment. */
  | { type: "stopwatch"; targetSeconds?: number }
  /** No clock: a reps set. */
  | { type: "none" };

/** `at` is seconds since the segment's clock started. */
export type Cue =
  /** leftRight exercise: switch sides at the half of the work (two small beats). */
  | { at: number; sound: "switch" }
  /** 3-2-1 before a countdown ends (one small beat each). */
  | { at: number; sound: "countdown" }
  /** The clock is done: a countdown ran out or a stopwatch reached its target (one big beat). */
  | { at: number; sound: "end" };

/** One exercise as shown on screen. */
export type Line = {
  exercise: ExerciseId;
  target?: Target;
  /** Drop set chain, done back to back. */
  drops?: Target[];
  /**
   * Pyramid or drop: the item's whole chain, which step is its top (ladder.chainTop) and, when this segment plays one
   * step (pyramid, drop with rest between drops), which one.
   */
  chain?: { targets: Target[]; top: number; at?: number };
  /** leftRight exercise: show L/R next to the name. Target seconds are the total across both sides. */
  leftRight?: boolean;
};

/**
 * Timing is a union so illegal combinations cannot be written (graft from candidate 3):
 *   - no clock: nothing to start and nothing to time out, so it ends on a tap and has no cues;
 *   - stopwatch: never ends by itself;
 *   - countdown: may end on the clock or wait for a tap at zero.
 * `start: "tap"` means the segment waits for a tap before its clock runs .
 */
export type Timing =
  | { clock: { type: "none" }; end: "tap"; cues: [] }
  | { clock: { type: "stopwatch"; targetSeconds?: number }; start: "auto" | "tap"; end: "tap"; cues: Cue[] }
  | { clock: { type: "countdown"; seconds: number }; start: "auto" | "tap"; end: "clock" | "tap"; cues: Cue[] };

export type Segment = Timing & {
  blockId: BlockId;
  /** ready: the get-ready countdown before a block (compile.ts). */
  role: "work" | "rest" | "ready";
  /** "Round 2/4", "Minute 5/8", "Set 3/4 · A". */
  heading: string;
  /** One line normally; all items for amrap and for a superset overview. */
  lines: Line[];
  /** amrap: show a tap-to-count rounds counter. Not persisted (decisions.md: tick-offs are orientation only). */
  roundCounter?: true;
};

/** A whole published workout as the runner plays it. Blocks keep their boundary for the overview and "skip block". */
export type Timeline = {
  blocks: { blockId: BlockId; title: string; /** The block's own first heading, skipping its get-ready countdown. */ heading: string; firstSegment: number; segmentCount: number }[];
  segments: Segment[];
};

/** Countdown cues for a countdown of `seconds`: 3-2-1 and end, plus a side `switch` at the half for a leftRight exercise. */
export function countdownCues(seconds: number, sideSwitch: boolean): Cue[] {
  const beeps: Cue[] = [3, 2, 1].filter((left) => seconds - left > 0).map((left) => ({ at: seconds - left, sound: "countdown" }));
  const half: Cue[] = sideSwitch && seconds / 2 < (beeps[0]?.at ?? seconds) ? [{ at: seconds / 2, sound: "switch" }] : [];
  return [...half, ...beeps, { at: seconds, sound: "end" }];
}

/** The screen line for one exercise; `leftRight` comes from the library so the runner can show L/R. */
export function lineOf(lib: Library, exercise: ExerciseId, extra: Omit<Line, "exercise" | "leftRight"> = {}): Line {
  return { exercise, ...extra, ...(isLeftRight(lib, exercise) ? { leftRight: true } : {}) };
}

export const isLeftRight = (lib: Library, exercise: ExerciseId): boolean => lib.get(exercise)?.sideMode === "leftRight";
