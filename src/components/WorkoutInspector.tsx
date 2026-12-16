import { useState } from "react";
import { exerciseLabel } from "../../shared/exercise";
import type { ProgramDoc } from "../../shared/program/doc";
import { applyOverrides } from "../../shared/program/overrides";
import { placeLabel } from "../../shared/program/progress";
import type { Snapshot } from "../store/snapshot";
import { PlanChanges } from "./program";
import { jsonChanges } from "../lib/jsonChanges";

export function WorkoutInspector({ data, program, id }: { data: Snapshot; program: ProgramDoc; id: string }) {
  const [view, setView] = useState("Changes");
  const [status, setStatus] = useState("");
  const slot = program.slots.find(s => s.id === id);
  const run = data.workouts.find(w => w.id === slot?.workout);
  if (!slot || !run) return <p>This slot or its published workout is no longer available.</p>;
  const { doc, results } = applyOverrides(run.doc, slot.overrides ?? [], data.library);
  const ids = new Set(doc.blocks.flatMap(block => block.items.map(item => item.exercise)));
  const exercises = Array.from(ids, key => data.library.get(key));
  const changes = jsonChanges(run.doc, doc);
  function fieldName(path: string) {
    const match = /^workout\.blocks\[(\d+)\](?:\.items\[(\d+)\])?/.exec(path);
    if (!match) return doc.name;
    const block = doc.blocks[Number(match[1])];
    const item = block?.items[Number(match[2])];
    return item ? exerciseLabel(data.library, item.exercise) : block?.title || `Block ${Number(match[1]) + 1}`;
  }
  const json = JSON.stringify(view === "Changes" ? changes : view === "Original" ? { workout: run.doc, exercises } : { slot, workout: doc, exercises, changes: results }, null, 2);
  return (
    <section className="workout-inspector">
      <p className="muted small">{program.name} · {placeLabel(program, slot)}</p>
      <h1>{doc.name}</h1>
      <div className="inspect-controls">
        {["Changes", "Original", "Effective"].map(label => (
          <button type="button" key={label} aria-pressed={view === label} className={view === label ? "primary" : ""} onClick={() => { setView(label); setStatus(""); }}>{label}</button>
        ))}
        <button type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(json); setStatus("Copied"); }
          catch { setStatus("Copy failed. Select the text to copy it manually."); }
        }}>Copy JSON</button>
      </div>
      <span role="status" className="small">{status}</span>
      {view === "Changes" ? <>
        <PlanChanges results={results} />
        {!changes.length && <p>No differences from the published workout.</p>}
        {changes.map(change => <pre key={change.path}>
          <strong>{fieldName(change.path)}</strong><br />{change.path}
          {change.before !== undefined && <span className="diff-old">− {JSON.stringify(change.before)}</span>}
          {change.after !== undefined && <span className="diff-new">+ {JSON.stringify(change.after)}</span>}
        </pre>)}
      </> : <pre>{json}</pre>}
    </section>
  );
}
