/**
 * The player: a pure state machine over a Timeline. The runner UI renders `view(state)`, feeds it
 * events and plays the cues it returns. Knows segments only, never block kinds.
 *
 * Time is wall-clock based (startedAt + accumulated pause), not tick-counted, so a phone that
 * sleeps or throttles timers mid-interval resumes at the right point and fires missed cues once.
 */
import type { Cue, Timeline, Segment } from "./timeline";

export type PlayerState = {
  index: number;
  /** null while paused or waiting for a tap-to-start. */
  runningSince: number | null;
  /** ms already elapsed in this segment before the current run (pauses). */
  elapsedBefore: number;
  /** Seconds of this segment already checked for cues, so a late tick fires each cue once. */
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

/** `tapped`: a tap started or ended a segment, the one transition the clock did not announce (the runner pulses, silently). */
export type Step = { state: PlayerState; cues: Cue[]; tapped: boolean };

export function start(timeline: Timeline, now: number): PlayerState {
  return enter(timeline, { index: 0, runningSince: null, elapsedBefore: 0, firedUpTo: 0, rounds: {}, finished: false }, 0, now, 0);
}

/**
 * Every event first catches the clock up to `now` (tick), then applies itself.
 *   tick: fire cues with firedUpTo < at <= elapsed; a countdown ending on the clock advances, carrying the overshoot into
 *         an auto-started next segment so a 5s sleep doesn't stretch the workout. A tick may cross several segments
 *         (throttled tab, locked phone): only the cues of the last segment that had any due are returned, at most one
 *         per sound, so a wake-up plays one beep, not a backlog.
 *   tap:  waiting (start "tap") -> run; roundCounter -> rounds[index]++; running with end "tap" -> advance
 *   pause/resume: freeze and continue the clock. skip/back/skipBlock: jump, the target segment starts fresh.
 *   advance past last -> finished = true (the UI then offers "Done" -> session)
 */
export function step(timeline: Timeline, state: PlayerState, event: PlayerEvent): Step {
  const caught = tick(timeline, state, event.now);
  const s = caught.state;
  if (s.finished || event.type === "tick") return caught;
  const seg = timeline.segments[s.index]!;
  const now = event.now;
  const next = ((): PlayerState => {
    switch (event.type) {
      case "tap":
        if (isWaiting(seg, s)) return { ...s, runningSince: now };
        if (seg.roundCounter) return { ...s, rounds: { ...s.rounds, [s.index]: (s.rounds[s.index] ?? 0) + 1 } };
        if (seg.end === "tap" && s.runningSince !== null) return enter(timeline, s, s.index + 1, now, 0);
        return s;
      case "pause":
        return s.runningSince === null ? s : { ...s, elapsedBefore: s.elapsedBefore + (now - s.runningSince), runningSince: null };
      case "resume":
        return s.runningSince !== null || isWaiting(seg, s) ? s : { ...s, runningSince: now };
      case "skip":
        return enter(timeline, s, s.index + 1, now, 0);
      case "back":
        return enter(timeline, s, Math.max(0, s.index - 1), now, 0);
      case "skipBlock": {
        const block = blockAt(timeline, s.index);
        return enter(timeline, s, block ? block.firstSegment + block.segmentCount : timeline.segments.length, now, 0);
      }
    }
  })();
  const tapped = event.type === "tap" && (next.index !== s.index || next.runningSince !== s.runningSince);
  return { state: next, cues: caught.cues, tapped };
}

/** What the screen shows: current segment, remaining/elapsed seconds, next segment preview, block progress. */
export function view(timeline: Timeline, state: PlayerState, now: number): {
  current: Segment | null;
  seconds: number;
  next: Segment | null;
  blockIndex: number;
  waitingForTap: boolean;
} {
  const current = state.finished ? null : (timeline.segments[state.index] ?? null);
  const blockIndex = Math.max(0, timeline.blocks.findIndex((b) => state.index < b.firstSegment + b.segmentCount));
  if (!current) return { current: null, seconds: 0, next: null, blockIndex: state.finished ? Math.max(0, timeline.blocks.length - 1) : blockIndex, waitingForTap: false };
  const elapsed = elapsedMs(state, now) / 1000;
  const seconds = current.clock.type === "countdown" ? Math.max(0, Math.ceil(current.clock.seconds - elapsed)) : current.clock.type === "stopwatch" ? Math.floor(elapsed) : 0;
  return { current, seconds, next: timeline.segments[state.index + 1] ?? null, blockIndex, waitingForTap: isWaiting(current, state) };
}

const elapsedMs = (s: PlayerState, now: number): number => s.elapsedBefore + (s.runningSince === null ? 0 : now - s.runningSince);

/** Waiting for a tap-to-start: the segment starts on tap and its clock has never run. */
const isWaiting = (seg: Segment, s: PlayerState): boolean => "start" in seg && seg.start === "tap" && s.runningSince === null && s.elapsedBefore === 0;

const blockAt = (timeline: Timeline, index: number) => timeline.blocks.find((b) => index >= b.firstSegment && index < b.firstSegment + b.segmentCount);

/** Start segment `index` fresh; `carryMs` of overshoot is applied only when it starts by itself. */
function enter(timeline: Timeline, s: PlayerState, index: number, now: number, carryMs: number): PlayerState {
  const fresh = { ...s, index, elapsedBefore: 0, firedUpTo: 0 };
  const seg = timeline.segments[index];
  if (!seg) return { ...fresh, index: timeline.segments.length, runningSince: null, finished: true };
  const waits = "start" in seg && seg.start === "tap";
  return { ...fresh, runningSince: waits ? null : now - carryMs, finished: false };
}

function tick(timeline: Timeline, state: PlayerState, now: number): Step {
  let s = state;
  let cues: Cue[] = [];
  for (;;) {
    const seg = timeline.segments[s.index];
    if (s.finished || !seg || s.runningSince === null) break;
    const elapsed = elapsedMs(s, now);
    const due = seg.cues.filter((c) => c.at > s.firedUpTo && c.at * 1000 <= elapsed);
    if (due.length > 0) cues = due;
    s = { ...s, firedUpTo: Math.max(s.firedUpTo, elapsed / 1000) };
    if (seg.clock.type !== "countdown" || seg.end !== "clock" || elapsed < seg.clock.seconds * 1000) break;
    s = enter(timeline, s, s.index + 1, now, elapsed - seg.clock.seconds * 1000);
  }
  return { state: s, cues: cues.filter((c, n) => cues.findIndex((x) => x.sound === c.sound) === n), tapped: false };
}
