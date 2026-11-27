import type { ExerciseId } from "../../shared/exercise";
import { groupLabel, visibleTags } from "../lib/format";
import { Link } from "../lib/router";
import type { Snapshot } from "../store/snapshot";

const INTENSITY = { warmup: "Warmup", work: "Work", peak: "Peak" } as const;

export function ExercisePage({ id, data }: { id: string; data: Snapshot }) {
  const e = data.library.get(id as ExerciseId);
  if (!e) {
    return (
      <p>
        No exercise "{id}". <Link href="/exercises">All exercises</Link>
      </p>
    );
  }
  const usedIn = data.workouts.filter((w) => w.doc.blocks.some((b) => b.items.some((i) => i.exercise === e.id)));
  const tags = visibleTags(e);
  const video = e.videoUrl ?? `https://www.youtube.com/results?search_query=${encodeURIComponent(`${e.name} exercise`)}`;
  return (
    <>
      <p className="small">
        <Link href="/exercises">← Exercises</Link>
      </p>
      <h1>
        {e.name}
        {e.sideMode === "leftRight" && <span className="lr">L/R</span>}
      </h1>
      {e.archivedAt && <p className="error">Archived</p>}
      <dl className="facts">
        <dt>Muscles</dt>
        <dd>{e.groups.map(groupLabel).join(", ")}</dd>
        <dt>Equipment</dt>
        <dd>{e.equipment.length > 0 ? e.equipment.join(", ") : "none"}</dd>
        <dt>Intensity</dt>
        <dd>{INTENSITY[e.intensity]}</dd>
        <dt>Sides</dt>
        <dd>{e.sideMode === "leftRight" ? "Left and right: timed blocks are the total, switch at the halfway beep" : "Both sides at once"}</dd>
        {tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd>{tags.join(", ")}</dd>
          </>
        )}
      </dl>
      {e.description && <p>{e.description}</p>}
      {e.notes && <p className="notes">{e.notes}</p>}
      <p>
        <a href={video} target="_blank" rel="noopener noreferrer">
          {e.videoUrl ? "Watch video" : "Search a video"} ↗
        </a>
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
    </>
  );
}
