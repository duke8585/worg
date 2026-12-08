import { useState } from "react";
import { type ExerciseId, shortsSearchUrl } from "../../shared/exercise";
import { ConfirmAction } from "../components/ConfirmAction";
import { groupLabel, visibleTags } from "../lib/format";
import { Link } from "../lib/router";
import { type Snapshot, setExerciseArchived } from "../store/snapshot";

const INTENSITY = { warmup: "Warmup", work: "Work", peak: "Peak" } as const;

export function ExercisePage({ id, data }: { id: string; data: Snapshot }) {
  const e = data.library.get(id as ExerciseId);
  const [error, setError] = useState<string | null>(null);
  if (!e) {
    return (
      <p>
        No exercise "{id}". <Link href="/exercises">All exercises</Link>
      </p>
    );
  }
  const usedIn = data.workouts.filter((w) => w.doc.blocks.some((b) => b.items.some((i) => i.exercise === e.id)));
  const tags = visibleTags(e);
  const setArchived = async (archived: boolean): Promise<void> => {
    setError(null);
    setError(await setExerciseArchived(e.id, archived));
  };
  return (
    <>
      <p className="small">
        <Link href="/exercises">← Exercises</Link>
      </p>
      <h1>
        {e.name}
        {e.sideMode === "leftRight" && <span className="lr">L/R</span>}
      </h1>
      {e.archivedAt && (
        <div className="notice archived" role="status">
          <p>
            <strong>Archived.</strong> Hidden from the list, the picker and random fill; existing workouts keep it.
          </p>
          <button type="button" onClick={() => void setArchived(false)}>
            Restore
          </button>
        </div>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <dl className="facts">
        <dt>Muscles</dt>
        <dd>{e.groups.map(groupLabel).join(", ")}</dd>
        <dt>Equipment</dt>
        <dd>{e.equipment.length > 0 ? e.equipment.join(", ") : "none"}</dd>
        <dt>Intensity</dt>
        <dd>{INTENSITY[e.intensity]}</dd>
        <dt>Sides</dt>
        <dd>{e.sideMode === "leftRight" ? "Left and right: timed blocks are the total, switch at the double beep" : "Both sides at once"}</dd>
        {tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd>{tags.join(", ")}</dd>
          </>
        )}
      </dl>
      {e.cue && <p className="muted">{e.cue}</p>}
      {e.description && <p>{e.description}</p>}
      {e.notes && <p className="notes">{e.notes}</p>}
      <p>
        <a href={shortsSearchUrl(e.name)} target="_blank" rel="noopener noreferrer">
          Video shorts ↗
        </a>
        {e.videoUrl && (
          <>
            {" · "}
            <a href={e.videoUrl} target="_blank" rel="noopener noreferrer">
              Watch video ↗
            </a>
          </>
        )}
        {e.links.map((l) => (
          <span key={l.url}>
            {" · "}
            <a href={l.url} target="_blank" rel="noopener noreferrer">
              {l.label} ↗
            </a>
          </span>
        ))}
      </p>
      {usedIn.length > 0 && (
        <>
          <h2>Used in</h2>
          <ul className="rows">
            {usedIn.map((w) => (
              <li key={w.id}>
                <Link href={`/workouts/${encodeURIComponent(w.id)}`} className="row-link">
                  {w.doc.name}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {!e.archivedAt && (
        <div className="archive-action">
          <ConfirmAction
            label="Archive exercise"
            prompt={`Archive ${e.name}? It stays in existing workouts but is hidden from the list, picker and random fill.`}
            confirm="Archive"
            onConfirm={() => setArchived(true)}
          />
        </div>
      )}
    </>
  );
}
