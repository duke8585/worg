/**
 * "Block types": one card per block kind and per sets variant, each with its explanation from the shared glossary, a
 * strip drawn by the REAL compiler (compileProgram over the card's built-in example, shared/workout/demos.ts) and
 * "Try it", which opens the real runner in demo mode. Pyramid and drop show their ladder as bars instead.
 */
import { useEffect, useMemo } from "react";
import { GLOSSARY } from "../../shared/glossary";
import { type BlockKind, kindLabel } from "../../shared/kinds/registry";
import { compileProgram } from "../../shared/runner/compile";
import type { Segment } from "../../shared/runner/program";
import { isTimed, type Target } from "../../shared/target";
import { DEMO_LIBRARY, DEMOS, type Demo, demoDoc } from "../../shared/workout/demos";
import { Link } from "../lib/router";

const CHIPS: { label: string; kind: BlockKind }[] = [
  { label: "Timed", kind: "timed" },
  { label: "EMOM", kind: "emom" },
  { label: "AMRAP", kind: "amrap" },
  { label: "Free", kind: "free" },
  { label: "Sets", kind: "sets" },
];

const jump = (id: string): void => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

export function HelpPage() {
  // Back from "Try it" lands on /help#<card>.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div className="help">
      <h1>Block types</h1>
      <nav className="chips help-chips" aria-label="Jump to a block type">
        {CHIPS.map((c) => (
          <button key={c.kind} type="button" className="chip" onClick={() => jump(DEMOS.find((d) => d.kind === c.kind)!.id)}>
            {c.label}
          </button>
        ))}
      </nav>
      <ol className="help-cards">
        {DEMOS.map((d, n) => (
          <DemoCard key={d.id} demo={d} legend={n === 0} />
        ))}
      </ol>
    </div>
  );
}

function DemoCard({ demo, legend }: { demo: Demo; legend: boolean }) {
  const doc = useMemo(() => demoDoc(demo), [demo]);
  const segments = useMemo(() => compileProgram(doc, DEMO_LIBRARY).segments, [doc]);
  const entry = GLOSSARY[demo.glossary];
  const block = doc.blocks[0]!;
  const ladder = block.kind === "sets" && block.mode !== "straight" ? block.items[0]!.targets : null;
  return (
    <li id={demo.id} className="help-card">
      <div className="pills">
        <span className="kind mini">{kindLabel(demo.kind)}</span>
        {demo.pill && <span className="pill-outline">{demo.pill}</span>}
      </div>
      <h2>{entry.term}</h2>
      <p>{entry.text}</p>
      {ladder ? <LadderStrip targets={ladder} /> : <Strip segments={segments} />}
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
const letterOf = (s: Segment): string => (s.lines.length === 1 ? (DEMO_LIBRARY.get(s.lines[0]!.exercise)?.name.slice(-1) ?? "") : "");

function Strip({ segments }: { segments: Segment[] }) {
  const label = segments.map((s) => `${s.role === "rest" ? "rest" : s.heading} ${s.clock.type === "countdown" ? `${s.clock.seconds}s` : "until done"}`).join(", ");
  return (
    <div className="strip" role="img" aria-label={label}>
      {segments.map((s, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: segments are positional
        <span key={k} className={`seg ${toneOf(s)}`} style={{ flexGrow: lengthOf(s) }}>
          {s.role === "work" ? letterOf(s) : ""}
        </span>
      ))}
    </div>
  );
}

const amount = (t: Target): number => (isTimed(t) ? t.seconds : t.reps);

function LadderStrip({ targets }: { targets: Target[] }) {
  const max = Math.max(...targets.map(amount));
  return (
    <div className="strip-ladder" role="img" aria-label={`Steps ${targets.map(amount).join(" ")}`}>
      {targets.map((t, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a step is its position in the chain
        <span key={k} className={amount(t) === max ? "top" : undefined} style={{ height: `${(amount(t) / max) * 100}%` }}>
          {amount(t)}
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
