/**
 * The runner: plays a published revision with the shared compileTimeline + player. The player is a pure wall-clock
 * state machine (shared/runner/player.ts); this file feeds it events (a 200ms tick, taps, buttons), plays the cues it
 * returns and renders `view()`. It knows segments, never block kinds.
 *
 * A run started FROM a program slot (the `from` link of the program pages) plays the workout with that slot's overrides
 * applied (shared/program/overrides.ts) and shows the slot's place, note and changes. A run started from the workout
 * list plays the plain workout, even when it counts toward a slot.
 */
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exerciseLabel, type Library } from "../../shared/exercise";
import type { ProgramTag } from "../../shared/program/doc";
import { applyOverrides, type OverrideResult } from "../../shared/program/overrides";
import { placeLabel, sectionOf, tagFor } from "../../shared/program/progress";
import { compileTimeline } from "../../shared/runner/compile";
import { type PlayerEvent, type PlayerState, start, step, view } from "../../shared/runner/player";
import type { Line, Timeline, Segment } from "../../shared/runner/timeline";
import { formatTarget } from "../../shared/target";
import { readySeconds } from "../lib/runPrefs";
import { ChainBars } from "../components/ChainBars";
import { ConfirmAction } from "../components/ConfirmAction";
import { PlanChanges } from "../components/program";
import { Cue, ShortsLink } from "../components/ExerciseHint";
import { api } from "../lib/api";
import { clock } from "../lib/format";
import { Link, navigate } from "../lib/router";
import { board, loadSnapshot, type PublishedWorkout, recordRun, type Snapshot, snapshot } from "../store/snapshot";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { DEMO_LIBRARY, demoById, demoDoc } from "../../shared/workout/demos";
import { signal, unlockAudio } from "./audio";
import { CuePulse } from "./CuePulse";
import { useWakeLock } from "./wakeLock";

type EventType = PlayerEvent["type"];

/** The program slot a run counts toward, with what the finish screen's chip says. */
type Counted = { tag: ProgramTag; program: string; slot: string };

/** A tag as the finish screen shows it, or null when the snapshot does not have that program slot. */
function resolve(data: Snapshot, tag: ProgramTag): Counted | null {
  const program = data.programs.find((p) => p.id === tag.programId);
  const slot = program?.doc.slots.find((s) => s.id === tag.slotId);
  return program && slot ? { tag, program: program.doc.name, slot: placeLabel(program.doc, slot) } : null;
}

/**
 * Which slot this run fills. Started from a program (`from`): that slot, while it still plays this workout; never
 * another program's (a run started from program X must not count toward Y). "unknown": the snapshot does not have that
 * program slot (it is older than the link). Started from the workout list: the one program whose next slot is this
 * workout, if exactly one (tagFor). The finish screen shows the answer as a chip the user can remove.
 */
function countedFor(data: Snapshot, workoutId: string, from: ProgramTag | null): Counted | null | "unknown" {
  if (!from) {
    const tag = tagFor(workoutId, board(data));
    return tag && resolve(data, tag);
  }
  const counted = resolve(data, from);
  if (!counted) return "unknown";
  const slot = data.programs.find((p) => p.id === from.programId)!.doc.slots.find((s) => s.id === from.slotId)!;
  return slot.workout === workoutId ? counted : null;
}

/** The program slot a run started from, as the runner shows it: where it sits, its notes, and its changes applied. */
type Plan = { place: string; sectionNote: string | null; note: string | null; results: OverrideResult[]; doc: WorkoutDoc };

/** The plan of the slot `tag` names, for workout `w`; null when the snapshot does not have that slot. */
function planFor(data: Snapshot, w: PublishedWorkout, tag: ProgramTag): Plan | null {
  const program = data.programs.find((p) => p.id === tag.programId);
  const slot = program?.doc.slots.find((s) => s.id === tag.slotId);
  if (!program || !slot) return null;
  const { doc, results } = slot.overrides ? applyOverrides(w.doc, slot.overrides, data.library) : { doc: w.doc, results: [] };
  return {
    place: `${program.doc.name} · ${placeLabel(program.doc, slot)}`,
    sectionNote: sectionOf(program.doc, slot)?.note ?? null,
    note: slot.note ?? null,
    results,
    doc,
  };
}

export function RunPage({ id, data, from }: { id: string; data: Snapshot; from: ProgramTag | null }) {
  // Decided once when the run opens: finishing it must not move what it counts toward. An unknown program slot reloads
  // the snapshot once and resolves again; still unknown, the run is recorded untagged.
  const [resolved, setResolved] = useState(() => countedFor(data, id, from));
  // Frozen once the workout is known and the slot it was started from is resolved (at mount, or after the reload below):
  // a later refresh (a publish elsewhere, an archive, a program edit) must not change the doc being played, the slot's
  // changes applied to it, the revision Done records, or unmount the runner. The timeline compiles from these once.
  const frozen = useRef<{ workout: PublishedWorkout; library: Snapshot["library"]; plan: Plan | null } | null>(null);
  if (!frozen.current && resolved !== "unknown") {
    const w = data.workouts.find((x) => x.id === id);
    // countedFor answers a Counted for `from` only when that slot still plays this workout.
    const started = from && resolved && resolved.tag.programId === from.programId ? resolved.tag : null;
    if (w) frozen.current = { workout: w, library: data.library, plan: started && planFor(data, w, started) };
  }
  const workout = frozen.current?.workout;
  const library = frozen.current?.library ?? data.library;
  const plan = frozen.current?.plan ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the slot the run opened with.
  useEffect(() => {
    if (resolved !== "unknown") return;
    let on = true;
    // loadSnapshot settles with the newest load, so this resolves against the latest state even if another load won.
    void loadSnapshot().then(() => {
      const s = snapshot.get();
      const again = s.status === "ready" ? countedFor(s.data, id, from) : null;
      if (on) setResolved(again === "unknown" ? null : again);
    });
    return () => {
      on = false;
    };
  }, []);
  const counted = resolved === "unknown" ? null : resolved;
  if (!workout && resolved === "unknown")
    return (
      <main className="page">
        <p className="muted">Loading...</p>
      </main>
    );
  if (!workout) {
    return (
      <main className="page">
        <p>
          No published workout "{id}". <Link href="/">All workouts</Link>
        </p>
      </main>
    );
  }
  const fromProgram = counted && from && counted.tag.programId === from.programId ? counted : null;
  const back = fromProgram
    ? { href: `/programs/${encodeURIComponent(fromProgram.tag.programId)}`, label: fromProgram.program }
    : { href: `/workouts/${encodeURIComponent(workout.id)}`, label: workout.doc.name };
  // Counted toward a slot without being started from it: the slot's changes are not applied, and the overview says so.
  const unapplied =
    !plan && counted && data.programs.find((p) => p.id === counted.tag.programId)?.doc.slots.find((s) => s.id === counted.tag.slotId)?.overrides;
  return (
    <Runner
      source={{
        doc: plan?.doc ?? workout.doc,
        lib: library,
        back,
        confirmLeave: true,
        banner: null,
        plan: plan ? (
          <PlanSummary plan={plan} />
        ) : unapplied && counted ? (
          <p className="small muted">
            {counted.program} · {counted.slot} has program changes for this workout. They apply only when you start it from{" "}
            <Link href={`/programs/${encodeURIComponent(counted.tag.programId)}`}>the program</Link>.
          </p>
        ) : null,
        planLine: plan ? [plan.place, plan.note].filter(Boolean).join(" · ") : null,
        finish: (early) => <Finish workout={workout} early={early} counted={counted} />,
      }}
    />
  );
}

/** Pre-start: where the run sits in its program, the notes, and the changes (applied, or not with the reason). */
function PlanSummary({ plan }: { plan: Plan }) {
  return (
    <section className="run-plan" aria-label="Program">
      <p>
        <span className="slot-chip">{plan.place}</span>
      </p>
      {plan.sectionNote && <p className="small muted">{plan.sectionNote}</p>}
      {plan.note && <p className="small">{plan.note}</p>}
      {plan.results.length > 0 && (
        <>
          <p className="small muted">Changes for this run:</p>
          <PlanChanges results={plan.results} />
        </>
      )}
    </section>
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
  return (
    <Runner
      source={{
        doc,
        lib: DEMO_LIBRARY,
        back,
        confirmLeave: false,
        banner: "Demo · not saved",
        plan: null,
        planLine: null,
        finish: () => <DemoFinish name={doc.name} back={back.href} />,
      }}
    />
  );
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
  /** The program slot's place, notes and changes, shown before the start (or why its changes are not applied). */
  plan: ReactNode;
  /** One line on the run screen: "Plan · Week 2 · B · go heavy". */
  planLine: string | null;
  /** The end screen; `early` when the user ended the workout before the last segment. */
  finish: (early: boolean) => ReactNode;
};

function Runner({ source }: { source: RunSource }) {
  const { doc, lib } = source;
  // Captured once: a live setting would change segment indices under a running player.
  const [ready] = useState(() => readySeconds.get());
  const timeline = useMemo(() => compileTimeline(doc, lib, ready), [doc, lib, ready]);
  const [player, setPlayer] = useState<PlayerState | null>(null);
  const [ended, setEnded] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => Date.now());
  // The interval and the buttons both step the player; the ref keeps them on the same, latest state.
  const ref = useRef<PlayerState | null>(null);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        setMenu(false);
        menuToggleRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  /**
   * `shown` is the segment index the button was rendered for. Catch the clock up first; if that already left the shown
   * segment (a Skip tapped as it ran out), drop the action so it does not hit the next segment.
   */
  const send = useCallback(
    (type: EventType, shown?: number): void => {
      if (!ref.current) return;
      const t = Date.now();
      const caught = step(timeline, ref.current, { type: "tick", now: t });
      const r = type === "tick" || caught.state.index !== shown ? caught : step(timeline, caught.state, { type, now: t } as PlayerEvent);
      ref.current = r.state;
      for (const c of [...(r === caught ? [] : caught.cues), ...r.cues]) signal(c.sound);
      if (r.tapped) signal("tap");
      setPlayer(r.state);
      setNow(t);
    },
    [timeline],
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
    const s = start(timeline, Date.now());
    ref.current = s;
    setPlayer(s);
    setNow(Date.now());
  };

  if (player === null) return <Overview source={source} timeline={timeline} onStart={begin} />;
  if (player.finished || ended) return source.finish(!player.finished);

  const v = view(timeline, player, now);
  const seg = v.current!;
  const block = timeline.blocks[v.blockIndex]!;
  const paused = player.runningSince === null && !v.waitingForTap;
  const rounds = player.rounds[player.index] ?? 0;
  const main = mainAction(seg, paused, v.waitingForTap);
  const nextWork = timeline.segments.slice(player.index + 1).find((s) => s.role === "work");
  const inBlock = timeline.segments.slice(block.firstSegment, block.firstSegment + block.segmentCount);
  const here = player.index - block.firstSegment;
  // A rest has the heading "Rest"; the position line names the set it sits in: the next work of the block, else the last.
  const position =
    seg.role === "work"
      ? seg.heading
      : (inBlock.slice(here + 1).find((s) => s.role === "work") ?? inBlock.slice(0, here).findLast((s) => s.role === "work"))?.heading;
  // Pause lives in the big button while a clock runs; when the big button does something else, it gets its own icon.
  const pausable = !paused && !v.waitingForTap && seg.clock.type !== "none" && main.event !== "pause";

  return (
    <main className={`runner ${seg.role}${paused ? " paused" : ""}`}>
      <CuePulse anchor=".run-clock > span" />
      <div className="run-top">
        {source.confirmLeave ? (
          <ConfirmAction
            icon
            iconGlyph="✕"
            label="Close runner"
            confirmLabel="Leave?"
            prompt="Leave the workout? Progress is not kept."
            onConfirm={() => navigate(source.back.href)}
          />
        ) : (
          <button type="button" className="ghost icon" aria-label="Close runner" onClick={() => navigate(source.back.href)}>
            ✕
          </button>
        )}
        <span className="run-workout">{doc.name}</span>
        <div className="run-menu-anchor" ref={menuRef}>
          <button
            ref={menuToggleRef}
            type="button"
            className={`ghost icon${menu ? " on" : ""}`}
            aria-label="More actions"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            ⋯
          </button>
          {menu && (
            <div className="run-menu">
              <button
                type="button"
                onClick={() => {
                  setMenu(false);
                  menuToggleRef.current?.focus();
                  send("skipBlock", player.index);
                }}
              >
                Skip block
              </button>
              <ConfirmAction
                label="End workout"
                confirmLabel="End now?"
                prompt="End the workout now? You can still mark it done or skip logging."
                promptAlign="end"
                onConfirm={() => {
                  setMenu(false);
                  setEnded(true);
                }}
              />
            </div>
          )}
        </div>
      </div>
      <ol className="run-blocks" aria-label={`Block ${v.blockIndex + 1} of ${timeline.blocks.length}`}>
        {timeline.blocks.map((b, k) => (
          <li
            key={b.blockId}
            className={k < v.blockIndex ? "done" : k === v.blockIndex ? "now" : undefined}
            style={k === v.blockIndex ? ({ "--f": `${(here / b.segmentCount) * 100}%` } as CSSProperties) : undefined}
          />
        ))}
      </ol>
      <div className="run-pos">
        <span className="run-pos-block">
          {block.title}{" "}
          <span className="muted">
            · block {v.blockIndex + 1}/{timeline.blocks.length}
          </span>
        </span>
        {position && <span className="run-pos-step">{position}</span>}
      </div>
      {source.banner && <Banner text={source.banner} />}
      {source.planLine && <p className="small muted run-plan-line">{source.planLine}</p>}

      <div className="run-stage">
        <div className="run-above">
          {paused ? (
            <p className="run-state">Paused</p>
          ) : v.waitingForTap ? (
            <p className="run-state rest">{seg.heading} · tap to start</p>
          ) : (
            seg.role !== "work" && <p className="run-state rest">{seg.heading}</p>
          )}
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
        <ChainBars
          targets={line.chain.targets}
          top={line.chain.top}
          at={line.chain.at}
          size="mini"
          label={`Step ${line.chain.at + 1} of ${line.chain.targets.length}`}
        />
      )}
    </div>
  );
}

function Overview({ source, timeline, onStart }: { source: RunSource; timeline: Timeline; onStart: () => void }) {
  const { doc, lib } = source;
  return (
    <main className="page">
      <p className="small">
        <Link href={source.back.href}>← {source.back.label}</Link>
      </p>
      {source.banner && <Banner text={source.banner} />}
      <h1>{doc.name}</h1>
      {source.plan}
      <ol className="blocks compact">
        {timeline.blocks.map((b) => {
          const ids = [...new Set(timeline.segments.slice(b.firstSegment, b.firstSegment + b.segmentCount).flatMap((s) => s.lines.map((l) => l.exercise)))];
          return (
            <li key={b.blockId} className="block">
              <strong>{b.title}</strong> <span className="small muted">{b.heading}</span>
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

/** `sent`: the program slot the saved session was sent with (the chip's state at Mark done, not now). */
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; duplicate: boolean; sent: Counted | null }
  | { status: "error"; message: string };

/**
 * One "mark done" per run: the session id and finish time are minted once, so a retry is the same session (server dedupes).
 * `counted`: the program slot the run fills, shown as a removable chip; it rides along as the session's tag.
 */
function Finish({ workout, early, counted }: { workout: PublishedWorkout; early: boolean; counted: Counted | null }) {
  const [session] = useState(() => ({ id: crypto.randomUUID(), finishedAt: new Date().toISOString() }));
  const [comment, setComment] = useState("");
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  // null until the user toggles the chip: until then it follows `counted`, which may arrive late (RunPage's reload).
  const [choice, setCounts] = useState<boolean | null>(null);
  const counts = choice ?? counted !== null;
  const markDone = async (): Promise<void> => {
    const sent = counts ? counted : null;
    const tag = sent?.tag;
    setSave({ status: "saving" });
    try {
      const trimmed = comment.trim();
      const res = await api("/sessions", {
        method: "POST",
        json: {
          id: session.id,
          workoutId: workout.id,
          revisionId: workout.revisionId,
          finishedAt: session.finishedAt,
          ...(trimmed ? { comment: trimmed } : {}),
          ...(tag ? { program: tag } : {}),
        },
      });
      const duplicate = res.status === 200;
      // A new session counts for "next" at once, and in every later snapshot (store/snapshot.ts recorded runs). A
      // duplicate was stored by an earlier try, maybe with another tag (the chip was toggled since): what counts is what
      // the server has, so reload instead of guessing.
      if (duplicate) void loadSnapshot();
      else if (tag) recordRun({ sessionId: session.id, programId: tag.programId, slotId: tag.slotId, finishedAt: session.finishedAt });
      setSave({ status: "saved", duplicate, sent });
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
          {save.sent && !save.duplicate && (
            <p className="small muted">
              Counted toward {save.sent.program} · {save.sent.slot}.
            </p>
          )}
          <Link href={save.sent ? "/programs" : "/"} className="button primary wide big">
            {save.sent ? "Back to programs" : "Back to workouts"}
          </Link>
        </>
      ) : (
        <>
          {counted &&
            (counts ? (
              <p className="counts-chip">
                <span>
                  Counts toward <strong>{counted.program}</strong> · {counted.slot}
                </span>
                <button
                  type="button"
                  className="ghost icon"
                  aria-label={`Don't count toward ${counted.program}`}
                  disabled={save.status === "saving"}
                  onClick={() => setCounts(false)}
                >
                  ×
                </button>
              </p>
            ) : (
              <p className="small muted">
                Not counted toward a program.{" "}
                <button type="button" className="link" disabled={save.status === "saving"} onClick={() => setCounts(true)}>
                  Count toward {counted.program}
                </button>
              </p>
            ))}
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
