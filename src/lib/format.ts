import { type Exercise, MUSCLE_GROUPS, type MuscleGroup } from "../../shared/exercise";
import type { Library } from "../../shared/exercise";
import { estimateSeconds } from "../../shared/workout/derive";
import type { WorkoutDoc } from "../../shared/workout/doc";

/** 75 -> "1:15". */
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const GROUP_LABEL: ReadonlyMap<MuscleGroup, string> = new Map(MUSCLE_GROUPS.map((g) => [g.id, g.label]));
export const groupLabel = (g: MuscleGroup): string => GROUP_LABEL.get(g) ?? g;

/** "about 24 min", or "open-ended" when a block has no fixed length (reps sets, stopwatch). */
export function duration(doc: WorkoutDoc, lib: Library): string {
  const s = estimateSeconds(doc, lib);
  return s === null ? "open-ended" : `about ${Math.max(1, Math.round(s / 60))} min`;
}

/** EB provenance tags ("inventory:v13:equipment") are kept on the data but are noise in the UI. */
export const visibleTags = (e: Exercise): string[] => e.tags.filter((t) => !t.startsWith("inventory:"));
