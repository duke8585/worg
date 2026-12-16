/** Program bits the Programs page, the program page and the runner share. */
import type { ProgramDoc, Slot } from "../../shared/program/doc";
import { applyOverrides, type OverrideResult } from "../../shared/program/overrides";
import { type Launch, type NextUp, placeLabel, type SkippedSlot, slotLabel, startOf, workoutName } from "../../shared/program/progress";
import { Link } from "../lib/router";
import type { Snapshot } from "../store/snapshot";

/**
 * A slot's overrides replayed on its workout's published doc in the run list (what a run from the program would play).
 * A workout outside the run list (archived, unpublished) has nothing to apply them to: every one is not applied.
 */
export function slotChanges(data: Snapshot, slot: Slot): OverrideResult[] {
  if (!slot.overrides) return [];
  const w = data.workouts.find((x) => x.id === slot.workout);
  if (w) return applyOverrides(w.doc, slot.overrides, data.library).results;
  return slot.overrides.map((override) => ({
    override,
    ok: false,
    reason: "the workout has no published version to apply it to",
    describe: `${override.op === "setPrescription" ? `item ${override.itemId}` : `block ${override.blockId}`}: ${JSON.stringify(override.op === "setPrescription" ? override.prescription : override.patch)}`,
  }));
}

/**
 * The slot's program changes, one line each: applied ones as their describe line, not-applied ones flagged with the
 * reason. `onRemove` adds a remove button per line (the program page); the runner shows them read-only.
 */
export function PlanChanges({ results, onRemove }: { results: readonly OverrideResult[]; onRemove?: (index: number) => void }) {
  if (results.length === 0) return null;
  return (
    <ul className="plan-changes small">
      {results.map((r, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: overrides are positional; removing one re-renders the list
        <li key={k} className={r.ok ? "applied" : "stale"}>
          <span>
            {r.describe}
            {!r.ok && <span className="stale-reason"> Not applied: {r.reason}.</span>}
          </span>
          {onRemove && (
            <button type="button" className="ghost icon" aria-label={`Remove change: ${r.describe}`} onClick={() => onRemove(k)}>
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The runner route that fills this slot (the run is tagged with it). */
export const runHref = (programId: string, launch: Launch): string =>
  `/workouts/${encodeURIComponent(launch.workout.id)}/run?program=${encodeURIComponent(programId)}&slot=${encodeURIComponent(launch.slot.id)}`;

/**
 * Where the person stands, in one line: "Next Week 2 · A Upper A", "Finished.", or why there is nothing to run. `big` is the
 * program page's wording, the card's is shorter.
 */
export function NextLine({ doc, next, big = false }: { doc: ProgramDoc; next: NextUp; big?: boolean }) {
  switch (next.state) {
    case "next":
      return (
        <span className="next-line">
          <span className="muted">{big ? "Next for you" : "Next"}</span> <span className="slot-chip">{placeLabel(doc, next.slot)}</span>{" "}
          {big ? <strong>{next.workout.name}</strong> : next.workout.name}
        </span>
      );
    case "finished":
      return (
        <span className="next-line">
          <strong>Finished.</strong> {big && <span className="muted">Every workout is done.</span>}
        </span>
      );
    case "empty":
      return <span className="next-line muted">{doc.slots.length === 0 ? "No workouts yet." : "Nothing to run: every workout here is archived or unpublished."}</span>;
  }
}

/**
 * The one Start button: the next slot ("Start Upper A"), or on a finished once-through the restart ("Start over with
 * Upper A"). Disabled with "Saving..." while `waiting` (the program page while edits are unconfirmed).
 */
export function StartLink({ programId, next, className, waiting = false }: { programId: string; next: NextUp; className: string; waiting?: boolean }) {
  const start = startOf(next);
  if (!start) return null;
  if (waiting) {
    return (
      <button type="button" className={className} disabled>
        Saving...
      </button>
    );
  }
  return (
    <Link href={runHref(programId, start.launch)} className={`button ${className}${start.again ? "" : " primary"}`}>
      {start.again ? `Start over with ${start.launch.workout.name}` : `Start ${start.launch.workout.name}`}
    </Link>
  );
}

/** "B · Upper B (archived)" lines for slots the walk had to skip. */
export function SkippedNote({ doc, skipped, data }: { doc: ProgramDoc; skipped: readonly SkippedSlot[]; data: Snapshot }) {
  if (skipped.length === 0) return null;
  return (
    <span className="small skipped">
      Skipping {skipped.map((s) => `${slotLabel(doc, s.slot)} · ${workoutName(data.availability, s.slot.workout)} (${s.reason})`).join(", ")}
    </span>
  );
}
