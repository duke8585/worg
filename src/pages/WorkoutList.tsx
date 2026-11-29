import { useEffect, useState } from "react";
import { kindLabel } from "../../shared/kinds/registry";
import { type WorkoutView, workoutApi } from "../builder/workoutApi";
import { duration } from "../lib/format";
import { Link } from "../lib/router";
import { loadSnapshot, type Snapshot } from "../store/snapshot";

/** What a list card names: the published doc, else the draft of a never-published workout. */
const docOf = (w: WorkoutView) => (w.published ?? w.draft)!.doc;

/** The run list: published, not archived. "Show archived" fetches the archived ones (published or not) to restore them. */
export function WorkoutList({ data }: { data: Snapshot }) {
  const [showArchived, setShowArchived] = useState(false);
  const [archived, setArchived] = useState<WorkoutView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!showArchived) return;
    let live = true;
    setArchived(null);
    setError(null);
    workoutApi.archived().then(
      (list) => live && setArchived(list.sort((a, b) => docOf(a).name.localeCompare(docOf(b).name))),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [showArchived]);

  const restore = async (w: WorkoutView): Promise<void> => {
    setError(null);
    const r = await workoutApi.unarchive(w.id, w.version);
    if (!r.ok) {
      // Keep the entry current so the next Restore sends the version the server has now.
      if (r.reason === "conflict") setArchived((list) => list?.map((x) => (x.id === w.id ? r.current : x)) ?? null);
      return setError(r.reason === "conflict" ? "This workout changed meanwhile. Check it and tap Restore again." : "message" in r ? r.message : "Could not restore");
    }
    setArchived((list) => list?.filter((x) => x.id !== w.id) ?? null);
    await loadSnapshot();
  };

  return (
    <>
      <h1>Workouts</h1>
      {data.workouts.length === 0 ? (
        <p className="muted">
          No published workouts yet. Locally, <code>npm run seed</code> imports the exercise-blocks presets.
        </p>
      ) : (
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
      )}
      {error && <p className="error">{error}</p>}
      {showArchived &&
        (archived === null ? (
          !error && <p className="muted">Loading...</p>
        ) : archived.length === 0 ? (
          <p className="muted">No archived workouts.</p>
        ) : (
          <ul className="cards archived-list">
            {archived.map((w) => {
              const doc = docOf(w);
              // A never-published one has only a draft: the builder shows it, with the same archived notice.
              const href = `/workouts/${encodeURIComponent(w.id)}${w.published ? "" : "/edit"}`;
              return (
                <li key={w.id}>
                  <Link href={href} className="card is-archived">
                    <span className="card-tags">
                      <span className="badge archived">Archived</span>
                      {!w.published && <span className="badge new">Never published</span>}
                    </span>
                    <strong>{doc.name}</strong>
                    {doc.focus && <span className="muted">{doc.focus}</span>}
                    {doc.blocks.length > 0 && <span className="small muted">{duration(doc, data.library)}</span>}
                  </Link>
                  <button type="button" className="restore" onClick={() => void restore(w)}>
                    Restore
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      <p className="small">
        <button type="button" className="link" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Hide archived workouts" : "Show archived workouts"}
        </button>
      </p>
    </>
  );
}
