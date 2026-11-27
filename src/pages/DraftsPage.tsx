/**
 * Household drafts (GET /api/workouts?layer=draft): new workouts that were never published and published ones with
 * pending changes. "New workout" creates a draft and opens the builder. Archived drafts (a discarded never-published
 * workout) can be shown and restored.
 */
import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import { Link, navigate } from "../lib/router";
import type { Snapshot } from "../store/snapshot";
import { type WorkoutView, workoutApi } from "../builder/workoutApi";

const when = (iso: string): string => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return `today ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  if (days < 2) return "yesterday";
  return d.toLocaleDateString();
};

export function DraftsPage({ data }: { data: Snapshot }) {
  const [drafts, setDrafts] = useState<WorkoutView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    setDrafts(null);
    workoutApi.drafts({ includeArchived: showArchived }).then(
      (list) => live && setDrafts(list.sort((a, b) => (b.draft?.updatedAt ?? "").localeCompare(a.draft?.updatedAt ?? ""))),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [showArchived]);

  const create = async (): Promise<void> => {
    const n = name.trim();
    if (!n) return;
    setCreating(true);
    const r = await workoutApi.create({ name: n, blocks: [] });
    if (r.ok) return navigate(`/workouts/${encodeURIComponent(r.view.id)}/edit`);
    setCreating(false);
    setError("message" in r ? r.message : "Could not create the workout");
  };

  const restore = async (w: WorkoutView): Promise<void> => {
    const r = await workoutApi.unarchive(w.id, w.version);
    if (r.ok) setDrafts((list) => list?.map((x) => (x.id === w.id ? r.view : x)) ?? null);
    else setError("message" in r ? r.message : "Could not restore, reload and try again");
  };

  return (
    <>
      <h1>Drafts</h1>
      <form
        className="new-workout"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor="new-name" className="field-label">
          New workout
        </label>
        <div className="new-row">
          <input id="new-name" type="text" placeholder="Name, e.g. Upper C" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="primary" disabled={!name.trim() || creating}>
            {creating ? "Creating..." : "Create"}
          </button>
        </div>
      </form>
      {error && <p className="error">{error}</p>}
      {drafts === null ? (
        <p className="muted">Loading...</p>
      ) : drafts.length === 0 ? (
        <p className="muted">No drafts. Create a workout above, or open a published one and tap Edit.</p>
      ) : (
        <ul className="cards">
          {drafts.map((w) => {
            const doc = w.draft!.doc;
            const exercises = doc.blocks.reduce((n, b) => n + b.items.length, 0);
            return (
              <li key={w.id}>
                <Link href={`/workouts/${encodeURIComponent(w.id)}/edit`} className={`card${w.archivedAt ? " is-archived" : ""}`}>
                  <span className="card-tags">
                    <span className={`badge ${w.published ? "changes" : "new"}`}>{w.published ? "Unpublished changes" : "New"}</span>
                    {w.archivedAt && <span className="badge archived">Archived</span>}
                  </span>
                  <strong>{doc.name}</strong>
                  <span className="small muted">
                    {doc.blocks.length} {doc.blocks.length === 1 ? "block" : "blocks"} · {exercises} {exercises === 1 ? "exercise" : "exercises"}
                    {doc.blocks.length > 0 && ` · ${duration(doc, data.library)}`}
                  </span>
                  <span className="small muted">
                    edited by {w.draft!.updatedBy}, {when(w.draft!.updatedAt)}
                  </span>
                </Link>
                {w.archivedAt && (
                  <button type="button" className="restore" onClick={() => void restore(w)}>
                    Restore
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="small">
        <button type="button" className="link" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Hide archived drafts" : "Show archived drafts"}
        </button>
      </p>
    </>
  );
}
