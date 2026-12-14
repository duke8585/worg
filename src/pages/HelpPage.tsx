/**
 * "Block types": one card per block kind and per sets variant, each with its explanation from the shared glossary, a
 * strip drawn by the REAL compiler (compileTimeline over the card's built-in example, shared/workout/demos.ts) and
 * "Try it", which opens the real runner in demo mode. A block whose segments carry a chain (pyramid, drop) shows it as
 * bars (ChainBars) instead. The jump chips are the registry's kinds.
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
      </nav>
      <ol className="help-cards">
        {cards.map((c, n) => (
          <DemoCard key={c.demo.id} demo={c.demo} doc={c.doc} legend={n === 0} />
        ))}
      </ol>
    </div>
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
