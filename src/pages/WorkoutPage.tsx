import { exerciseLabel } from "../../shared/exercise";
import { kindLabel, summarizeBlock } from "../../shared/kinds/registry";
import { duration } from "../lib/format";
import { Link } from "../lib/router";
import type { Snapshot } from "../store/snapshot";

/** A published workout, block by block, rendered from the kinds' shared summaries (the same text MCP shows). */
export function WorkoutPage({ id, data }: { id: string; data: Snapshot }) {
  const w = data.workouts.find((x) => x.id === id);
  if (!w) {
    return (
      <p>
        No published workout "{id}". <Link href="/">All workouts</Link>
      </p>
    );
  }
  const lib = data.library;
  return (
    <>
      <p className="small">
        <Link href="/">← Workouts</Link>
      </p>
      <h1>{w.doc.name}</h1>
      {w.doc.focus && <p className="muted">{w.doc.focus}</p>}
      <p className="small muted">
        {duration(w.doc, lib)} · revision {w.revisionId}
      </p>
      {w.hasDraft && (
        <p className="draft-note small">
          Someone is editing this workout. This is the published version until the draft is published.
        </p>
      )}
      <div className="workout-actions">
        <Link href={`/workouts/${encodeURIComponent(w.id)}/run`} className="button primary big">
          Start workout
        </Link>
        <Link href={`/workouts/${encodeURIComponent(w.id)}/edit`} className="button big">
          {w.hasDraft ? "Edit draft" : "Edit"}
        </Link>
      </div>
      {w.doc.notes && <p className="notes">{w.doc.notes}</p>}
      <ol className="blocks">
        {w.doc.blocks.map((b) => {
          // summarize contract: settings line first, then one line per item in order (rationale.md item 7).
          const [settings, ...lines] = summarizeBlock(b, lib);
          return (
            <li key={b.id} className="block">
              <div className="block-head">
                <strong>{b.title ?? kindLabel(b.kind)}</strong>
                <span className="kind">{kindLabel(b.kind)}</span>
              </div>
              <p className="small muted">{settings}</p>
              {b.note && <p className="small">{b.note}</p>}
              <ul className="items">
                {b.items.map((item, n) => (
                  <li key={item.id}>
                    <Link href={`/exercises/${encodeURIComponent(item.exercise)}`}>{lines[n] ?? exerciseLabel(lib, item.exercise)}</Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </>
  );
}
