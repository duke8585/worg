/**
 * The player: a pure state machine over a Program. The runner UI renders `view(state)`, feeds it
 * events and plays the cues it returns. Knows segments only, never block kinds.
 *
 * Time is wall-clock based (startedAt + accumulated pause), not tick-counted, so a phone that
 * sleeps or throttles timers mid-interval resumes at the right point and fires missed cues once.
 */
import type { Cue, Program, Segment } from "./program";

export type PlayerState = {
  index: number;
  /** null while waiting for a tap-to-start (rest timers in sets) or before the first start. */
  runningSince: number | null;
  /** ms already elapsed in this segment before the current run (pauses). */
  elapsedBefore: number;
  /** Highest cue `at` already fired in this segment, so a late tick fires each cue once. */
  firedUpTo: number;
  /** amrap tap counter, per segment index. Orientation only: never persisted. */
  rounds: Record<number, number>;
  finished: boolean;
};

export type PlayerEvent =
  | { type: "tick"; now: number }
  /** Tap on the big button: start a waiting segment, or end a tap-ended one, or count an amrap round. */
  | { type: "tap"; now: number }
  | { type: "pause"; now: number }
  | { type: "resume"; now: number }
  | { type: "skip"; now: number }
  | { type: "back"; now: number }
  | { type: "skipBlock"; now: number };

export type Step = { state: PlayerState; cues: Cue[] };

export function start(program: Program, now: number): PlayerState {
  throw new Error("not implemented");
}

/**
 * TODO:
 *   tick: elapsed = elapsedBefore + (now - runningSince); fire cues with firedUpTo < at <= elapsed;
 *         countdown with end "clock" and elapsed >= seconds -> advance (carry over the overshoot into the
 *         next segment when it starts "auto", so a 5s sleep doesn't stretch the workout)
 *   tap:  waiting (start "tap") -> run; running with end "tap" -> advance; roundCounter -> rounds[index]++
 *   advance past last -> finished = true (the UI then offers "Done" -> session)
 */
export function step(program: Program, state: PlayerState, event: PlayerEvent): Step {
  throw new Error("not implemented");
}

/** What the screen shows: current segment, remaining/elapsed seconds, next segment preview, block progress. */
export function view(program: Program, state: PlayerState, now: number): {
  current: Segment | null;
  seconds: number;
  next: Segment | null;
  blockIndex: number;
  waitingForTap: boolean;
} {
  throw new Error("not implemented");
}
