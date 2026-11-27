/**
 * Exercise picker sheet: the shared searchExercises (same ranking as the library page and MCP) with muscle group and
 * equipment chips. "add" ticks several and dispatches one addItems op; "swap" picks one for replaceItem.
 */
import { useMemo, useState } from "react";
import { type Equipment, type ExerciseId, equipmentInUse, type Library, MUSCLE_GROUPS, type MuscleGroup } from "../../shared/exercise";
import { type ExerciseFilter, searchExercises } from "../../shared/fillers";
import { groupLabel } from "../lib/format";
import { Sheet } from "./Sheet";

const toggle = <T,>(list: readonly T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

export const filterOf = (groups: MuscleGroup[], equipment: Equipment[]): ExerciseFilter => ({ groups, equipment, tags: [], intensity: [] });

/** Group and equipment chips in two scrollable rows, so they take two lines on a phone instead of six. */
export function FilterChips({
  lib,
  groups,
  equipment,
  onGroups,
  onEquipment,
}: {
  lib: Library;
  groups: MuscleGroup[];
  equipment: Equipment[];
  onGroups: (g: MuscleGroup[]) => void;
  onEquipment: (e: Equipment[]) => void;
}) {
  const kit = useMemo(() => equipmentInUse(lib), [lib]);
  return (
    <>
      <fieldset className="chips scroll" aria-label="Muscle groups">
        {MUSCLE_GROUPS.map((g) => (
          <button key={g.id} type="button" className={`chip${groups.includes(g.id) ? " on" : ""}`} aria-pressed={groups.includes(g.id)} onClick={() => onGroups(toggle(groups, g.id))}>
            {g.label}
          </button>
        ))}
      </fieldset>
      {kit.length > 0 && (
        <fieldset className="chips scroll" aria-label="Equipment">
          {kit.map((k) => (
            <button key={k} type="button" className={`chip kit${equipment.includes(k) ? " on" : ""}`} aria-pressed={equipment.includes(k)} onClick={() => onEquipment(toggle(equipment, k))}>
              {k}
            </button>
          ))}
        </fieldset>
      )}
    </>
  );
}

export type PickerMode = { type: "add"; blockTitle: string; room: number } | { type: "swap"; current: ExerciseId };

export function Picker({
  lib,
  mode,
  inWorkout,
  onPick,
  onClose,
}: {
  lib: Library;
  mode: PickerMode;
  inWorkout: ReadonlySet<ExerciseId>;
  onPick: (ids: ExerciseId[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<MuscleGroup[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [picked, setPicked] = useState<ExerciseId[]>([]);
  const hits = useMemo(() => searchExercises(lib, query, filterOf(groups, equipment)), [lib, query, groups, equipment]);
  const add = mode.type === "add";
  const full = add && picked.length >= mode.room;
  const footer = add ? (
    <button type="button" className="primary wide-btn" disabled={picked.length === 0} onClick={() => onPick(picked)}>
      {picked.length === 0 ? "Tick exercises to add" : `Add ${picked.length} exercise${picked.length === 1 ? "" : "s"}`}
    </button>
  ) : undefined;
  return (
    <Sheet
      title={add ? `Add to ${mode.blockTitle}` : "Swap exercise"}
      onClose={onClose}
      footer={footer}
      top={
        <>
          <input type="search" placeholder="Search name, muscle group, equipment" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search exercises" />
          <FilterChips lib={lib} groups={groups} equipment={equipment} onGroups={setGroups} onEquipment={setEquipment} />
          <p className="small muted picker-count">
            {hits.length} match{hits.length === 1 ? "" : "es"}
            {add && mode.room < 20 && ` · room for ${mode.room - picked.length} more in this block`}
          </p>
        </>
      }
    >
      <ul className="rows pick-rows">
        {hits.map((e) => {
          const on = picked.includes(e.id);
          const current = mode.type === "swap" && mode.current === e.id;
          return (
            <li key={e.id}>
              <button
                type="button"
                className={`pick${on ? " on" : ""}`}
                aria-pressed={add ? on : undefined}
                disabled={current || (add && full && !on)}
                onClick={() => (add ? setPicked(toggle(picked, e.id)) : onPick([e.id]))}
              >
                {add && <span className="tick" aria-hidden="true" />}
                <span className="pick-text">
                  <span className="pick-name">
                    {e.name}
                    {e.sideMode === "leftRight" && <span className="lr">L/R</span>}
                  </span>
                  <span className="small muted">
                    {e.groups.map(groupLabel).join(", ")}
                    {e.equipment.length > 0 && ` · ${e.equipment.join(", ")}`}
                    {current ? " · current" : inWorkout.has(e.id) ? " · in this workout" : ""}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
