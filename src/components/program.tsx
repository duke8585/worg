/** Program bits the Programs page, the program page and the runner share. */
import type { ProgramDoc } from "../../shared/program/doc";
import { type Launch, type SkippedSlot, slotLabel } from "../../shared/program/progress";
import type { Snapshot } from "../store/snapshot";

/** The runner route that fills this slot (the run is tagged with it). */
export const runHref = (programId: string, launch: Launch): string =>
  `/workouts/${encodeURIComponent(launch.workout.id)}/run?program=${encodeURIComponent(programId)}&slot=${encodeURIComponent(launch.slot.id)}`;

/** "B · Upper B (archived)" lines for slots the walk had to skip. */
export function SkippedNote({ doc, skipped, data }: { doc: ProgramDoc; skipped: readonly SkippedSlot[]; data: Snapshot }) {
  if (skipped.length === 0) return null;
  return (
    <span className="small skipped">
      Skipping{" "}
      {skipped
        .map((s) => `${slotLabel(doc, s.slot)} · ${data.availability.get(s.slot.workout)?.name ?? s.slot.workout} (${s.reason})`)
        .join(", ")}
    </span>
  );
}
