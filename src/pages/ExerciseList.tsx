import { useMemo, useState } from "react";
import { type Equipment, equipmentInUse, MUSCLE_GROUPS, type MuscleGroup } from "../../shared/exercise";
import { findExercises } from "../../shared/fillers";
import { groupLabel } from "../lib/format";
import { Link, navigate } from "../lib/router";
import type { Snapshot } from "../store/snapshot";

const toggle = <T,>(list: readonly T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

/**
 * Library search: the shared findExercises (same ranking as the builder picker and MCP), plus group and equipment chips.
 * "Show archived" lists the matching archived exercises after the active ones.
 */
export function ExerciseList({ data, query }: { data: Snapshot; query: string }) {
  const [groups, setGroups] = useState<MuscleGroup[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const kit = useMemo(() => equipmentInUse(data.library), [data.library]);
  const hits = useMemo(
    () => findExercises(data.library, query, { groups, equipment, tags: [], intensity: [] }, showArchived),
    [data.library, query, groups, equipment, showArchived],
  );
  const total = [...data.library.values()].filter((e) => showArchived || e.archivedAt === null).length;
  // The URL holds the search text, so the Exercises tab (a link to /exercises) clears it.
  const onQuery = (q: string): void => navigate(q ? `/exercises?q=${encodeURIComponent(q)}` : "/exercises", { replace: true });
  return (
    <>
      <h1>Exercises</h1>
      <input type="search" placeholder="Search name, muscle group, equipment" value={query} onChange={(e) => onQuery(e.target.value)} aria-label="Search exercises" />
      <fieldset className="chips" aria-label="Muscle groups">
        {MUSCLE_GROUPS.map((g) => (
          <button key={g.id} type="button" className={`chip${groups.includes(g.id) ? " on" : ""}`} aria-pressed={groups.includes(g.id)} onClick={() => setGroups(toggle(groups, g.id))}>
            {g.label}
          </button>
        ))}
      </fieldset>
      {kit.length > 0 && (
        <fieldset className="chips" aria-label="Equipment">
          {kit.map((k) => (
            <button key={k} type="button" className={`chip kit${equipment.includes(k) ? " on" : ""}`} aria-pressed={equipment.includes(k)} onClick={() => setEquipment(toggle(equipment, k))}>
              {k}
            </button>
          ))}
        </fieldset>
      )}
      <p className="small muted">
        {hits.length} of {total} ·{" "}
        <button type="button" className="link" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Hide archived" : "Show archived"}
        </button>
      </p>
      <ul className="rows">
        {hits.map((e) => (
          <li key={e.id}>
            <Link href={`/exercises/${encodeURIComponent(e.id)}`} className={`row-link${e.archivedAt ? " is-archived" : ""}`}>
              <span>
                {e.name}
                {e.sideMode === "leftRight" && <span className="lr">L/R</span>}
                {e.archivedAt && <span className="badge archived">Archived</span>}
              </span>
              <span className="small muted">
                {e.groups.map(groupLabel).join(", ")}
                {e.equipment.length > 0 && ` · ${e.equipment.join(", ")}`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
