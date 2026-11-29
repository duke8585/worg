/**
 * The runner: plays a published revision with the shared compileProgram + player. The player is a pure wall-clock
 * state machine (shared/runner/player.ts); this file feeds it events (a 200ms tick, taps, buttons), plays the cues it
 * returns and renders `view()`. It knows segments, never block kinds.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exerciseLabel, type Library } from "../../shared/exercise";
import { compileProgram } from "../../shared/runner/compile";
import { type PlayerEvent, type PlayerState, start, step, view } from "../../shared/runner/player";
import type { Line, Program, Segment } from "../../shared/runner/program";
import { formatTarget, isTimed } from "../../shared/target";
import { api } from "../lib/api";
import { clock } from "../lib/format";
import { Link, navigate } from "../lib/router";
import type { PublishedWorkout, Snapshot } from "../store/snapshot";
import { playCue, unlockAudio } from "./audio";
import { useWakeLock } from "./wakeLock";

type EventType = PlayerEvent["type"];

export function RunPage({ id, data }: { id: string; data: Snapshot }) {
  const workout = data.workouts.find((w) => w.id === id);
  if (!workout) {
    return (
      <main className="page">
        <p>
          No published workout "{id}". <Link href="/">All workouts</Link>
        </p>
      </main>
    );
  }
  return <Runner workout={workout} lib={data.library} />;
}

function Runner({ workout, lib }: { workout: PublishedWorkout; lib: Library }) {
  const program = useMemo(() => compileProgram(workout.doc, lib), [workout, lib]);
  const [player, setPlayer] = useState<PlayerState | null>(null);
  const [ended, setEnded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // The interval and the buttons both step the player; the ref keeps them on the same, latest state.
  const ref = useRef<PlayerState | null>(null);

  /**
   * `shown` is the segment index the button was rendered for. Catch the clock up first; if that already left the shown
   * segment (a Skip tapped as it ran out), drop the action so it does not hit the next segment.
   */
  const send = useCallback(
    (type: EventType, shown?: number): void => {
      if (!ref.current) return;
      const t = Date.now();
      const caught = step(program, ref.current, { type: "tick", now: t });
      const r = type === "tick" || caught.state.index !== shown ? caught : step(program, caught.state, { type, now: t } as PlayerEvent);
      ref.current = r.state;
      for (const c of [...(r === caught ? [] : caught.cues), ...r.cues]) playCue(c.sound);
      setPlayer(r.state);
      setNow(t);
    },
    [program],
  );

  const running = player !== null && !player.finished && !ended;
  useWakeLock(running);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => send("tick"), 200);
    return () => window.clearInterval(timer);
  }, [running, send]);

  const begin = (): void => {
    unlockAudio();
    const s = start(program, Date.now());
    ref.current = s;
    setPlayer(s);
    setNow(Date.now());
  };

  if (player === null) return <Overview workout={workout} program={program} lib={lib} onStart={begin} />;
  if (player.finished || ended) return <Finish workout={workout} early={!player.finished} />;

  const v = view(program, player, now);
  const seg = v.current!;
  const block = program.blocks[v.blockIndex]!;
  const paused = player.runningSince === null && !v.waitingForTap;
  const rounds = player.rounds[player.index] ?? 0;
  const main = mainAction(seg, paused, v.waitingForTap);
  const nextWork = program.segments.slice(player.index + 1).find((s) => s.role === "work");

  return (
    <main className={`runner ${seg.role}${paused ? " paused" : ""}`}>
      <div className="run-top">
        <button
          type="button"
          className="ghost icon"
          aria-label="Close runner"
          onClick={() => {
            if (confirm("Leave the workout? Progress is not kept.")) navigate(`/workouts/${encodeURIComponent(workout.id)}`);
          }}
        >
          ✕
        </button>
        <span className="small">
          {block.title} · block {v.blockIndex + 1}/{program.blocks.length}
        </span>
        <span className="small muted">{workout.doc.name}</span>
      </div>
      <progress max={program.segments.length} value={player.index} aria-label="Workout progress" />

      <h2 className="run-heading">{seg.heading}</h2>
      <div className="run-clock" aria-live="off">
        <BigClock seg={seg} seconds={v.seconds} waiting={v.waitingForTap} />
      </div>
      {paused && <p className="center run-state">Paused</p>}
      {v.waitingForTap && <p className="center run-state">Tap to start the rest</p>}

      <ul className="run-lines">
        {seg.lines.map((l, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a segment's lines never reorder, and one exercise may appear twice
          <RunLine key={`${l.exercise}-${n}`} line={l} lib={lib} seg={seg} seconds={v.seconds} />
        ))}
      </ul>
      {seg.roundCounter && <p className="center rounds">Rounds: {rounds}</p>}

      {nextWork && (
        <div className="next-up">
          <span className="small muted">{v.next?.role === "rest" ? `Next: rest ${restLength(v.next)}, then` : "Next"}</span>
          <span>{nextWork.lines.map((l) => exerciseLabel(lib, l.exercise)).join(", ") || nextWork.heading}</span>
        </div>
      )}
      {!nextWork && <div className="next-up small muted">Last one</div>}

      <div className="run-controls">
        <button type="button" className="primary run-main" onClick={() => send(main.event, player.index)}>
          {main.label}
        </button>
        <div className="run-row">
          <button type="button" onClick={() => send("back", player.index)} aria-label="Previous">
            ⏮ Back
          </button>
          {main.event !== "pause" && main.event !== "resume" && (
            <button type="button" onClick={() => send("pause", player.index)} disabled={v.waitingForTap}>
              ⏸ Pause
            </button>
          )}
          <button type="button" onClick={() => send("skip", player.index)} aria-label="Skip">
            Skip ⏭
          </button>
        </div>
        <div className="run-row">
          <button type="button" className="ghost small" onClick={() => send("skipBlock", player.index)}>
            Skip block
          </button>
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              if (confirm("End the workout now?")) setEnded(true);
            }}
          >
            End workout
          </button>
        </div>
      </div>
    </main>
  );
}

/** The big button does the one thing the moment needs; everything else is in the smaller row. */
function mainAction(seg: Segment, paused: boolean, waiting: boolean): { label: string; event: EventType } {
  if (paused) return { label: "Resume", event: "resume" };
  if (waiting) return { label: "Start rest", event: "tap" };
  if (seg.roundCounter) return { label: "+1 round", event: "tap" };
  if (seg.end === "tap") return { label: "Done", event: "tap" };
  return { label: "Pause", event: "pause" };
}

const restLength = (s: Segment): string => (s.clock.type === "countdown" ? `${s.clock.seconds}s` : "");

function BigClock({ seg, seconds, waiting }: { seg: Segment; seconds: number; waiting: boolean }) {
  if (seg.clock.type === "countdown") return <span className={seconds <= 3 && !waiting ? "soon" : undefined}>{clock(seconds)}</span>;
  if (seg.clock.type === "stopwatch")
    return (
      <span>
        {clock(seconds)}
        {seg.clock.targetSeconds !== undefined && <small> / {clock(seg.clock.targetSeconds)}</small>}
      </span>
    );
  // No clock: a reps set. The target is what matters.
  const target = seg.lines[0]?.target;
  return <span className="reps">{target ? formatTarget(target) : "Go"}</span>;
}

function RunLine({ line, lib, seg, seconds }: { line: Line; lib: Library; seg: Segment; seconds: number }) {
  const e = lib.get(line.exercise);
  // leftRight with a countdown: the halfway beep switches sides, so the label flips at that cue's time, not at half the clock
  // (an EMOM beeps at half the exercise's target). Round-counter segments (amrap) use halfway for pacing only.
  const switchAt = seg.cues.find((c) => c.sound === "halfway")?.at;
  const side =
    line.leftRight && seg.clock.type === "countdown" && seg.lines.length === 1 && !seg.roundCounter && switchAt !== undefined
      ? seg.clock.seconds - seconds < switchAt
        ? "left"
        : "right"
      : null;
  return (
    <li>
      <span className="run-name">
        {e?.name ?? line.exercise}
        {line.leftRight && <span className="lr">L/R</span>}
        {side && <span className="side">{side === "left" ? "side 1" : "side 2"}</span>}
      </span>
      {line.drops ? (
        <span className="run-target">{line.drops.map(formatTarget).join(" → ")}</span>
      ) : (
        line.target && seg.clock.type !== "none" && <span className="run-target">{formatTarget(line.target)}</span>
      )}
      {line.chain && (
        <span className="run-chain" role="img" aria-label={`Step ${line.chain.at + 1} of ${line.chain.targets.length}`}>
          {line.chain.targets.map((t, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a step is its position in the chain
            <span key={k} className={k === line.chain!.at ? "on" : k < line.chain!.at ? "done" : undefined}>
              {isTimed(t) ? t.seconds : t.reps}
            </span>
          ))}
        </span>
      )}
    </li>
  );
}

function Overview({ workout, program, lib, onStart }: { workout: PublishedWorkout; program: Program; lib: Library; onStart: () => void }) {
  return (
    <main className="page">
      <p className="small">
        <Link href={`/workouts/${encodeURIComponent(workout.id)}`}>← {workout.doc.name}</Link>
      </p>
      <h1>{workout.doc.name}</h1>
      <ol className="blocks compact">
        {program.blocks.map((b) => {
          const first = program.segments[b.firstSegment]!;
          const names = [...new Set(program.segments.slice(b.firstSegment, b.firstSegment + b.segmentCount).flatMap((s) => s.lines.map((l) => exerciseLabel(lib, l.exercise))))];
          return (
            <li key={b.blockId} className="block">
              <strong>{b.title}</strong> <span className="small muted">{first.heading}</span>
              <p className="small muted">{names.join(", ")}</p>
            </li>
          );
        })}
      </ol>
      <button type="button" className="primary wide big" onClick={onStart}>
        Start
      </button>
      <p className="small muted center">Sound on: beeps at the halfway (switch sides), 3-2-1 and the end.</p>
    </main>
  );
}

type SaveState = { status: "idle" } | { status: "saving" } | { status: "saved"; duplicate: boolean } | { status: "error"; message: string };

/** One "mark done" per run: the session id and finish time are minted once, so a retry is the same session (server dedupes). */
function Finish({ workout, early }: { workout: PublishedWorkout; early: boolean }) {
  const [session] = useState(() => ({ id: crypto.randomUUID(), finishedAt: new Date().toISOString() }));
  const [comment, setComment] = useState("");
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const markDone = async (): Promise<void> => {
    setSave({ status: "saving" });
    try {
      const trimmed = comment.trim();
      const res = await api("/sessions", {
        method: "POST",
        json: { id: session.id, workoutId: workout.id, revisionId: workout.revisionId, finishedAt: session.finishedAt, ...(trimmed ? { comment: trimmed } : {}) },
      });
      setSave({ status: "saved", duplicate: res.status === 200 });
    } catch (e) {
      setSave({ status: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <main className="page finish">
      <h1>{early ? "Workout ended" : "Workout complete"}</h1>
      <p className="muted">{workout.doc.name}</p>
      {save.status === "saved" ? (
        <>
          <p className="saved">✓ Marked done{save.duplicate ? " (already saved)" : ""}.</p>
          <Link href="/" className="button primary wide big">
            Back to workouts
          </Link>
        </>
      ) : (
        <>
          <label className="field">
            <span className="small muted">Comment (optional)</span>
            <textarea rows={3} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="How did it go?" />
          </label>
          <button type="button" className="primary wide big" disabled={save.status === "saving"} onClick={() => void markDone()}>
            {save.status === "saving" ? "Saving..." : "Mark done"}
          </button>
          {save.status === "error" && <p className="error">Could not save: {save.message}. Try again.</p>}
          <Link href={`/workouts/${encodeURIComponent(workout.id)}`} className="button wide">
            Skip, don't log
          </Link>
        </>
      )}
    </main>
  );
}
