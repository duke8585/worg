/**
 * The runner: plays a published revision with the shared compileProgram + player. The player is a pure wall-clock
 * state machine (shared/runner/player.ts); this file feeds it events (a 200ms tick, taps, buttons), plays the cues it
 * returns and renders `view()`. It knows segments, never block kinds.
 */
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exerciseLabel, type Library } from "../../shared/exercise";
import { compileProgram } from "../../shared/runner/compile";
import { readySeconds } from "../lib/runPrefs";
import { type PlayerEvent, type PlayerState, start, step, view } from "../../shared/runner/player";
import type { Line, Program, Segment } from "../../shared/runner/program";
import { formatTarget } from "../../shared/target";
import { ChainBars } from "../components/ChainBars";
import { Cue, ShortsLink } from "../components/ExerciseHint";
import { api } from "../lib/api";
import { clock } from "../lib/format";
import { Link, navigate } from "../lib/router";
import type { PublishedWorkout, Snapshot } from "../store/snapshot";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { DEMO_LIBRARY, demoById, demoDoc } from "../../shared/workout/demos";
import { signal, unlockAudio } from "./audio";
import { CuePulse } from "./CuePulse";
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
  const back = `/workouts/${encodeURIComponent(workout.id)}`;
  return (
    <Runner
      source={{
        doc: workout.doc,
        lib: data.library,
        back: { href: back, label: workout.doc.name },
        confirmLeave: true,
        banner: null,
        finish: (early) => <Finish workout={workout} early={early} />,
      }}
    />
  );
}

/** A help page example (shared/workout/demos.ts) in the real runner: own in-memory library, nothing recorded. */
export function DemoRunPage({ id }: { id: string }) {
  const demo = demoById(id);
  const doc = useMemo(() => (demo ? demoDoc(demo) : null), [demo]);
  if (!demo || !doc) {
    return (
      <main className="page">
        <p>
          No example "{id}". <Link href="/help">Block types</Link>
        </p>
      </main>
    );
  }
  const back = { href: `/help#${demo.id}`, label: "Block types" };
  return <Runner source={{ doc, lib: DEMO_LIBRARY, back, confirmLeave: false, banner: "Demo · not saved", finish: () => <DemoFinish name={doc.name} back={back.href} /> }} />;
}

/**
 * What the runner plays. A published workout records a session at the end; a demo never writes anything (no session,
 * no API call) and says so in a banner.
 */
type RunSource = {
  doc: WorkoutDoc;
  lib: Library;
  /** Where close and the overview's back link go. */
  back: { href: string; label: string };
  /** Ask before leaving mid-run (a demo just leaves). */
  confirmLeave: boolean;
  /** Shown above the overview and the run screen, e.g. "Demo · not saved". */
  banner: string | null;
  /** The end screen; `early` when the user ended the workout before the last segment. */
  finish: (early: boolean) => ReactNode;
};

function Runner({ source }: { source: RunSource }) {
  const { doc, lib } = source;
  // Captured once: a live setting would change segment indices under a running player.
  const [ready] = useState(() => readySeconds.get());
  const program = useMemo(() => compileProgram(doc, lib, ready), [doc, lib, ready]);
  const [player, setPlayer] = useState<PlayerState | null>(null);
  const [ended, setEnded] = useState(false);
  const [menu, setMenu] = useState(false);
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
      for (const c of [...(r === caught ? [] : caught.cues), ...r.cues]) signal(c.sound);
      if (r.tapped) signal("tap");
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

  if (player === null) return <Overview source={source} program={program} onStart={begin} />;
  if (player.finished || ended) return source.finish(!player.finished);

  const v = view(program, player, now);
  const seg = v.current!;
  const block = program.blocks[v.blockIndex]!;
  const paused = player.runningSince === null && !v.waitingForTap;
  const rounds = player.rounds[player.index] ?? 0;
  const main = mainAction(seg, paused, v.waitingForTap);
  const nextWork = program.segments.slice(player.index + 1).find((s) => s.role === "work");
  const inBlock = program.segments.slice(block.firstSegment, block.firstSegment + block.segmentCount);
  const here = player.index - block.firstSegment;
  // A rest has the heading "Rest"; the position line names the set it sits in: the next work of the block, else the last.
  const position = seg.role === "work" ? seg.heading : (inBlock.slice(here + 1).find((s) => s.role === "work") ?? inBlock.slice(0, here).findLast((s) => s.role === "work"))?.heading;
  // Pause lives in the big button while a clock runs; when the big button does something else, it gets its own icon.
  const pausable = !paused && !v.waitingForTap && seg.clock.type !== "none" && main.event !== "pause";

  return (
    <main className={`runner ${seg.role}${paused ? " paused" : ""}`}>
      <CuePulse anchor=".run-clock > span" />
      <div className="run-top">
        <button
          type="button"
          className="ghost icon"
          aria-label="Close runner"
          onClick={() => {
            if (!source.confirmLeave || confirm("Leave the workout? Progress is not kept.")) navigate(source.back.href);
          }}
        >
          ✕
        </button>
        <span className="run-workout">{doc.name}</span>
        <button type="button" className={`ghost icon${menu ? " on" : ""}`} aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          ⋯
        </button>
        {menu && (
          <div className="run-menu">
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                send("skipBlock", player.index);
              }}
            >
              Skip block
            </button>
            <button
              type="button"
              className="danger-ghost"
              onClick={() => {
                setMenu(false);
                if (confirm("End the workout now?")) setEnded(true);
              }}
            >
              End workout
            </button>
          </div>
        )}
      </div>
      <ol className="run-blocks" aria-label={`Block ${v.blockIndex + 1} of ${program.blocks.length}`}>
        {program.blocks.map((b, k) => (
          <li
            key={b.blockId}
            className={k < v.blockIndex ? "done" : k === v.blockIndex ? "now" : undefined}
            style={k === v.blockIndex ? { "--f": `${(here / b.segmentCount) * 100}%` } as CSSProperties : undefined}
          />
        ))}
      </ol>
      <div className="run-pos">
        <span className="run-pos-block">
          {block.title} <span className="muted">· block {v.blockIndex + 1}/{program.blocks.length}</span>
        </span>
        {position && <span className="run-pos-step">{position}</span>}
      </div>
      {source.banner && <Banner text={source.banner} />}

      <div className="run-stage">
        <div className="run-above">
          {paused ? <p className="run-state">Paused</p> : v.waitingForTap ? <p className="run-state rest">{seg.heading} · tap to start</p> : seg.role !== "work" && <p className="run-state rest">{seg.heading}</p>}
          {seg.role === "work" && seg.lines.length === 1 && <RunLine line={seg.lines[0]!} lib={lib} seg={seg} seconds={v.seconds} />}
        </div>
        <BigClock seg={seg} seconds={v.seconds} waiting={v.waitingForTap} />
        <div className="run-below">
          {seg.role !== "work"
            ? nextWork && (
                <div className="run-upnext">
                  <span className="small muted">Up next</span>
                  <span className="run-upnext-name">{nextWork.lines.map((l) => exerciseLabel(lib, l.exercise)).join(", ") || nextWork.heading}</span>
                  {nextWork.lines.length === 1 && nextWork.lines[0]!.target && <span className="muted">{formatTarget(nextWork.lines[0]!.target)}</span>}
                  {nextWork.lines.length === 1 && <Cue exercise={lib.get(nextWork.lines[0]!.exercise)} />}
                </div>
              )
            : seg.lines.length > 1 && (
                <>
                  <ul className="run-lines">
                    {seg.lines.map((l, n) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a segment's lines never reorder, and one exercise may appear twice
                      <li key={`${l.exercise}-${n}`}>
                        <span className="run-lines-name">
                          {exerciseLabel(lib, l.exercise)} <ShortsLink name={lib.get(l.exercise)?.name ?? l.exercise} />
                          <Cue exercise={lib.get(l.exercise)} clamp />
                        </span>
                        {l.target && <span className="run-target">{formatTarget(l.target)}</span>}
                      </li>
                    ))}
                  </ul>
                  {seg.roundCounter && (
                    <p className="rounds">
                      <b>{rounds}</b> {rounds === 1 ? "round" : "rounds"}
                    </p>
                  )}
                </>
              )}
        </div>
      </div>

      {seg.role === "work" && (
        <p className="run-next">
          {nextWork ? (
            <>
              <span className="muted">{v.next && v.next.role !== "work" ? `Next · ${v.next.heading.toLowerCase()} ${restLength(v.next)}, then` : "Next"}</span>{" "}
              <span>
                {nextWork.lines.map((l) => exerciseLabel(lib, l.exercise)).join(", ") || nextWork.heading}
                {nextWork.lines.length === 1 && nextWork.lines[0]!.target && ` · ${formatTarget(nextWork.lines[0]!.target)}`}
              </span>
            </>
          ) : (
            <span className="muted">Last one</span>
          )}
        </p>
      )}

      <div className={`run-controls${pausable ? " four" : ""}`}>
        <button type="button" onClick={() => send("back", player.index)} aria-label="Previous">
          ⏮
        </button>
        <button type="button" className="primary run-main" onClick={() => send(main.event, player.index)}>
          {main.label}
        </button>
        {pausable && (
          <button type="button" onClick={() => send("pause", player.index)} aria-label="Pause">
            ⏸
          </button>
        )}
        <button type="button" onClick={() => send("skip", player.index)} aria-label="Skip">
          ⏭
        </button>
      </div>
    </main>
  );
}

/** The big button does the one thing the moment needs; everything else is in the smaller row. */
function mainAction(seg: Segment, paused: boolean, waiting: boolean): { label: string; event: EventType } {
  if (paused) return { label: "Resume", event: "resume" };
  if (waiting) return { label: "Start", event: "tap" };
  if (seg.role === "ready") return { label: "Start now", event: "skip" };
  if (seg.roundCounter) return { label: "+1 round", event: "tap" };
  if (seg.end === "tap") return { label: "Done", event: "tap" };
  return { label: "Pause", event: "pause" };
}

const restLength = (s: Segment): string => (s.clock.type === "countdown" ? `${s.clock.seconds}s` : "");

function BigClock({ seg, seconds, waiting }: { seg: Segment; seconds: number; waiting: boolean }) {
  return (
    <div className="run-clock" aria-live="off">
      <ClockFace seg={seg} seconds={seconds} waiting={waiting} />
    </div>
  );
}

function ClockFace({ seg, seconds, waiting }: { seg: Segment; seconds: number; waiting: boolean }) {
  if (seg.clock.type === "countdown") return <span className={seconds <= 3 && !waiting ? "soon" : undefined}>{clock(seconds)}</span>;
  if (seg.clock.type === "stopwatch")
    return (
      <span>
        {clock(seconds)}
        {seg.clock.targetSeconds !== undefined && <small> / {clock(seg.clock.targetSeconds)}</small>}
      </span>
    );
  // No clock: a reps set. The target is what matters; a long one ("12 @ 22.5kg") steps down so it stays on one line.
  const target = seg.lines[0]?.target;
  const text = target ? formatTarget(target) : "Go";
  return <span className={`reps${text.length > 8 ? " long" : ""}`}>{text}</span>;
}

function RunLine({ line, lib, seg, seconds }: { line: Line; lib: Library; seg: Segment; seconds: number }) {
  const e = lib.get(line.exercise);
  // leftRight with a countdown: the label flips at the switch cue's time, not at half the clock (an EMOM switches at half
  // the exercise's target).
  const switchAt = seg.cues.find((c) => c.sound === "switch")?.at;
  const side =
    line.leftRight && seg.clock.type === "countdown" && seg.lines.length === 1 && switchAt !== undefined
      ? seg.clock.seconds - seconds < switchAt
        ? "left"
        : "right"
      : null;
  const shown = line.drops ? line.drops.map(formatTarget).join(" → ") : line.target && seg.clock.type !== "none" ? formatTarget(line.target) : null;
  return (
    <div className="run-line">
      <h1 className="run-name">{e?.name ?? line.exercise}</h1>
      <p className="run-cue">
        <Cue exercise={e} />
        <ShortsLink name={e?.name ?? line.exercise} />
      </p>
      {(shown || line.leftRight) && (
        <div className="run-chips">
          {shown && <span className="run-target">{shown}</span>}
          {line.leftRight && <span className="lr">L/R</span>}
          {side && <span className="side">{side === "left" ? "side 1" : "side 2"}</span>}
        </div>
      )}
      {line.chain && line.chain.at !== undefined && (
        <ChainBars targets={line.chain.targets} top={line.chain.top} at={line.chain.at} size="mini" label={`Step ${line.chain.at + 1} of ${line.chain.targets.length}`} />
      )}
    </div>
  );
}

function Overview({ source, program, onStart }: { source: RunSource; program: Program; onStart: () => void }) {
  const { doc, lib } = source;
  return (
    <main className="page">
      <p className="small">
        <Link href={source.back.href}>← {source.back.label}</Link>
      </p>
      {source.banner && <Banner text={source.banner} />}
      <h1>{doc.name}</h1>
      <ol className="blocks compact">
        {program.blocks.map((b) => {
          const first = program.segments.slice(b.firstSegment, b.firstSegment + b.segmentCount).find((s) => s.role !== "ready")!;
          const ids = [...new Set(program.segments.slice(b.firstSegment, b.firstSegment + b.segmentCount).flatMap((s) => s.lines.map((l) => l.exercise)))];
          return (
            <li key={b.blockId} className="block">
              <strong>{b.title}</strong> <span className="small muted">{first.heading}</span>
              <ul className="ex-list">
                {ids.map((id) => (
                  <li key={id}>
                    <span className="ex-name">
                      {exerciseLabel(lib, id)} <ShortsLink name={lib.get(id)?.name ?? id} />
                    </span>
                    <Cue exercise={lib.get(id)} clamp />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
      <button type="button" className="primary wide big" onClick={onStart}>
        Start
      </button>
      <p className="small muted center">Sound on: 3-2-1 before a clock runs out, a long beep when it does, a double beep to switch sides.</p>
    </main>
  );
}

const Banner = ({ text }: { text: string }) => (
  <p className="demo-banner" role="note">
    {text}
  </p>
);

function DemoFinish({ name, back }: { name: string; back: string }) {
  return (
    <main className="page finish">
      <h1>Demo finished</h1>
      <p className="muted">{name}. Nothing was saved.</p>
      <Link href={back} className="button primary wide big">
        Back to block types
      </Link>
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
