import { kindLabel } from "../../shared/kinds/registry";
import { duration } from "../lib/format";
import { Link } from "../lib/router";
import type { Snapshot } from "../store/snapshot";

/** The run list: published, not archived (drafts are U4b). */
export function WorkoutList({ data }: { data: Snapshot }) {
  if (data.workouts.length === 0) {
    return (
      <>
        <h1>Workouts</h1>
        <p className="muted">
          No published workouts yet. Locally, <code>npm run seed</code> imports the exercise-blocks presets.
        </p>
      </>
    );
  }
  return (
    <>
      <h1>Workouts</h1>
      <ul className="cards">
        {data.workouts.map((w) => {
          const kinds = [...new Set(w.doc.blocks.map((b) => kindLabel(b.kind)))].join(" · ");
          const exercises = w.doc.blocks.reduce((n, b) => n + b.items.length, 0);
          return (
            <li key={w.id}>
              <Link href={`/workouts/${encodeURIComponent(w.id)}`} className="card">
                <strong>{w.doc.name}</strong>
                {w.doc.focus && <span className="muted">{w.doc.focus}</span>}
                <span className="small muted">
                  {duration(w.doc, data.library)} · {exercises} exercises · {kinds}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
