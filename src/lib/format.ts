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

/** "5 Nov", with the year when it is not this year: "5 Nov 2025". */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

/** "today", "yesterday", "3 days ago": how long since a run, by calendar day. */
export function daysAgo(iso: string, now: Date = new Date()): string {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((day(now) - day(new Date(iso))) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}
