/**
 * "Block types": one card per block kind and per sets variant, each with its explanation from the shared glossary, a
 * strip drawn by the REAL compiler (compileTimeline over the card's built-in example, shared/workout/demos.ts) and
 * "Try it", which opens the real runner in demo mode. A block whose segments carry a chain (pyramid, drop) shows it as
 * bars (ChainBars) instead. The jump chips are the registry's kinds. Below the cards, plain words on program plans
 * (weeks, notes, program changes), the one place the app explains them.
 */
import { useEffect, useMemo } from "react";
import { GLOSSARY } from "../../shared/glossary";
import { BLOCK_KINDS, blockFacets, kindLabel } from "../../shared/kinds/registry";
import { compileTimeline } from "../../shared/runner/compile";
import type { Segment } from "../../shared/runner/timeline";
import { amountOf } from "../../shared/target";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { DEMO_LIBRARY, DEMOS, type Demo, demoDoc } from "../../shared/workout/demos";
import { ChainBars } from "../components/ChainBars";
import { Link } from "../lib/router";

const jump = (id: string): void => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

export function HelpPage() {
  const cards = useMemo(() => DEMOS.map((demo) => ({ demo, doc: demoDoc(demo) })), []);
  // Back from "Try it" lands on /help#<card>.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div className="help">
      <h1>Block types</h1>
      <nav className="chips help-chips" aria-label="Jump to a block type">
        {BLOCK_KINDS.map((kind) => {
          const first = cards.find((c) => c.doc.blocks[0]!.kind === kind);
          return first ? (
            <button key={kind} type="button" className="chip" onClick={() => jump(first.demo.id)}>
              {kindLabel(kind)}
            </button>
          ) : null;
        })}
        <button type="button" className="chip" onClick={() => jump("plans")}>
          Program plans
        </button>
      </nav>
      <ol className="help-cards">
        {cards.map((c, n) => (
          <DemoCard key={c.demo.id} demo={c.demo} doc={c.doc} legend={n === 0} />
        ))}
      </ol>
      <Plans />
    </div>
  );
}

/** Program plans for the people who train: what weeks, notes and program changes are, and when changes apply. */
function Plans() {
  return (
    <section id="plans" className="help-card help-plans">
      <h2>Program plans: weeks, notes and changes</h2>
      <p>
        A program is a list of workouts you do in order. A plan is a program with an end ("After the last workout: Stop"), for example the same three workouts for four weeks.
      </p>
      <h3>Weeks</h3>
      <p>
        Headings like "Week 1" group the workouts of a program. <strong>Repeat as weeks</strong> (next to Add, while a program has no headings) takes the workouts you have as week 1 and adds the
        other weeks as copies, each under its own heading. Only the workouts and their labels are copied: notes and program changes stay with week 1. Use <strong>Undo repeat</strong> next to Add to keep week 1 and remove the copies and headings. It stays available after reload while the copies and headings are unchanged. Use <strong>Add divider</strong> next to Add and choose which workout starts the week. Each workout can have one divider. Use its ⋯ menu to move it before another workout, rename it, add a note or remove it.
      </p>
      <p>
        To move a workout into the next or previous week, use Move up / Move down in its ⋯ menu (one step crosses into the neighbouring week) or drag it: drop above a heading to finish the previous week or below it to start the next. Drag a heading by its grip to change where the week starts. Each week needs at least one workout.
      </p>
      <h3>Notes</h3>
      <p>A workout in a program can carry a short note ("go heavy this week"). It shows under the workout on the program page and before you start it. It is only text; nothing is calculated from it.</p>
      <h3>Program changes</h3>
      <p>
        A workout in a program can change some numbers of its workout for that one run, without copying the workout: "week 2: Jefferson curl 12 kg, burpees as usual". Use MCP to add, edit or remove these changes. The program page lists them under the workout.
        To inspect the workout with changes applied, open its ⋯ menu and select <code>{"{ }"}</code>. The full-screen comparison shows removed and added JSON lines. Expand unchanged lines for context. Close or go back to return to the same card. To remove a workout, divider, block or exercise, tap the red × and then Confirm. Tap elsewhere or wait five seconds to cancel.
      </p>
      <p>
        Changes are applied to the workout as it is now, every time you run it. If the workout was edited since and a change no longer fits (the exercise was removed or swapped, the block
        works differently now), that change is skipped and flagged <strong>Not applied</strong>, with the reason. The rest of the changes still apply. Use MCP to fix or remove it. Picking another workout for a slot removes its changes, because they were written for the old one.
      </p>
      <p>
        <strong>Start from the program to get the changes.</strong> The Start button on a program (or the program page) runs the workout with its changes; the screen before Start lists them. A
        workout started from the workout list runs as it is, even when it counts toward the program.
      </p>
      <p className="small muted">Your history records which workout of which program you did, not the changed numbers of that day.</p>
    </section>
  );
}

function DemoCard({ demo, doc, legend }: { demo: Demo; doc: WorkoutDoc; legend: boolean }) {
  const segments = useMemo(() => compileTimeline(doc, DEMO_LIBRARY, 0).segments, [doc]);
  const entry = GLOSSARY[demo.glossary];
  const block = doc.blocks[0]!;
  // A block whose segments carry a chain (pyramid, drop) is shown as its ladder; everything else as its timeline.
  const chain = segments.flatMap((s) => s.lines).find((l) => l.chain)?.chain;
  return (
    <li id={demo.id} className="help-card">
      <div className="pills">
        <span className="kind mini">{kindLabel(block.kind)}</span>
        {blockFacets(block).map((f) => (
          <span key={f} className="pill-outline">
            {f}
          </span>
        ))}
      </div>
      <h2>{entry.term}</h2>
      <p>{entry.text}</p>
      {chain ? <ChainBars targets={chain.targets} top={chain.top} size="mini" label={`Steps ${chain.targets.map(amountOf).join(" ")}`} /> : <Strip segments={segments} />}
      {legend && <Legend />}
      <Link href={`/help/try/${demo.id}`} className="button try-it">
        Try it
      </Link>
    </li>
  );
}

type Tone = "work" | "rest" | "tap";
const toneOf = (s: Segment): Tone => (s.role === "rest" ? "rest" : s.clock.type === "countdown" ? "work" : "tap");
/** Tap-ended segments have no length of their own; they are drawn as if 8s long. */
const lengthOf = (s: Segment): number => (s.clock.type === "countdown" ? s.clock.seconds : s.clock.type === "stopwatch" && s.clock.targetSeconds !== undefined ? s.clock.targetSeconds : 8);
const lettersOf = (s: Segment): string => s.lines.map((line) => DEMO_LIBRARY.get(line.exercise)?.name.slice(-1)).join(" + ");

function Strip({ segments }: { segments: Segment[] }) {
  const label = segments.map((s) => `${s.role === "rest" ? "rest" : `${s.heading} ${lettersOf(s)}`} ${s.clock.type === "countdown" ? `${s.clock.seconds}s` : "until done"}`).join(", ");
  return (
    <div className="strip" role="img" aria-label={label}>
      {segments.map((s, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
        <span key={k} className={`seg ${toneOf(s)}`} style={{ flexGrow: lengthOf(s) }}>
          {s.role === "work" ? lettersOf(s) : ""}
        </span>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <ul className="legend small muted">
      <li>
        <span className="seg work" /> timed work
      </li>
      <li>
        <span className="seg rest" /> rest
      </li>
      <li>
        <span className="seg tap" /> tap when done
      </li>
    </ul>
  );
}
