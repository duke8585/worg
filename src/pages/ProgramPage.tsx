/**
 * One program: what is next for me (with Start), the rotation, and the editor in place. Programs have no draft, so every
 * change is live once saved; changes are shared program ops (shared/program/ops.ts) sent through useProgramEdit.
 * An archived program is not in the snapshot: it is fetched and shown with Restore, read-only. Start waits until every
 * edit is saved: the runner checks its slot against the confirmed program, so an unsaved slot would lose its tag.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_SLOTS, type Slot } from "../../shared/program/doc";
import { nextUp, slotLabel } from "../../shared/program/progress";
import { statusOf } from "../builder/draftMachine";
import { TextField } from "../builder/fields";
import { programApi } from "../builder/programApi";
import { useProgramEdit } from "../builder/useProgramEdit";
import { ConfirmAction } from "../components/ConfirmAction";
import { Markdown } from "../components/Markdown";
import { runHref, SkippedNote } from "../components/program";
import { NoticeBanner, SavePill } from "../components/SaveStatus";
import { daysAgo } from "../lib/format";
import { Link } from "../lib/router";
import { knownWorkouts, type ProgramEntry, type Snapshot } from "../store/snapshot";

export function ProgramPage({ id, data }: { id: string; data: Snapshot }) {
  const live = data.programs.find((p) => p.id === id);
  // Archiving here drops it from the snapshot; the editor keeps showing it (its own state has the archived version).
  const seen = useRef(live);
  if (live) seen.current = live;
  // undefined: not fetched (or not needed); null: not found.
  const [fetched, setFetched] = useState<ProgramEntry | null | undefined>(undefined);
  const inSnapshot = live !== undefined;
  useEffect(() => {
    if (inSnapshot) return;
    let on = true;
    programApi.get(id).then(
      (p) => on && setFetched(p),
      () => on && setFetched(null),
    );
    return () => {
      on = false;
    };
  }, [id, inSnapshot]);

  const program = live ?? fetched ?? seen.current;
  if (!program) {
    if (fetched === undefined) return <p className="muted">Loading...</p>;
    return (
      <p>
        No program "{id}". <Link href="/programs">All programs</Link>
      </p>
    );
  }
  return <Editor key={program.id} program={program} data={data} />;
}

function Editor({ program: latest, data }: { program: ProgramEntry; data: Snapshot }) {
  // The picker offers the run list; slots already pointing elsewhere stay valid.
  const known = useMemo(() => knownWorkouts(data), [data]);
  const { state, dispatch, setArchived, dismiss } = useProgramEdit(latest, known);
  const { program, doc, pending, notice, busy } = state;
  const archived = program.archivedAt !== null;
  const settled = pending === 0 && busy === null;
  const next = nextUp(program.id, doc, data.myRuns, data.availability);
  /** What Start runs: the next slot, or after a finished once-through, the first runnable slot again. */
  const start = next.state === "next" ? next : next.state === "finished" ? next.restart : null;
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState("");
  const name = (workout: string): string => data.availability.get(workout)?.name ?? workout;
  const blocked = (workout: string): string | null => {
    const a = data.availability.get(workout);
    return a === undefined ? "missing" : a.runnable ? null : a.reason;
  };

  const remove = (slot: Slot): void => {
    const ran = data.myRuns.some((r) => r.programId === program.id && r.slotId === slot.id);
    const warning = ran ? " Your runs of it stop counting, so your place moves back to your last run of another slot." : "";
    if (confirm(`Remove ${slotLabel(doc, slot)} · ${name(slot.workout)} from ${doc.name}?${warning}`)) {
      setOpen(null);
      dispatch([{ op: "removeSlot", slotId: slot.id }]);
    }
  };

  return (
    <div className="program-page">
      <div className="builder-top">
        <Link href="/programs" className="small">
          ← Programs
        </Link>
        {!archived && <SavePill status={statusOf(!settled, notice)} />}
      </div>

      {notice && <NoticeBanner notice={notice} onDismiss={dismiss} />}
      {archived && (
        <div className="notice archived" role="status">
          <p>
            <strong>Archived.</strong> This program is hidden from the list.
          </p>
          <button type="button" disabled={busy !== null} onClick={() => void setArchived(false)}>
            {busy === "restore" ? "Restoring..." : "Restore"}
          </button>
        </div>
      )}

      <h1>{doc.name}</h1>
      {doc.rhythm && <p className="muted small rhythm">{doc.rhythm}</p>}
      {doc.notes && <Markdown className="notes md" text={doc.notes} />}

      {!archived && (
        <section className="next-up" aria-label="Next for you">
          {next.state === "next" ? (
            <p className="next-line">
              <span className="muted">Next for you</span> <span className="slot-chip">{slotLabel(doc, next.slot)}</span> <strong>{next.workout.name}</strong>
            </p>
          ) : next.state === "finished" ? (
            <p>
              <strong>Finished.</strong> <span className="muted">Every workout is done.{next.restart ? " Start over to go through it again." : ""}</span>
            </p>
          ) : (
            <p className="muted">{doc.slots.length === 0 ? "Add a workout below to start the rotation." : "Nothing to run: every workout here is archived or unpublished."}</p>
          )}
          {start &&
            (settled ? (
              <Link href={runHref(program.id, start)} className={`button wide big${next.state === "next" ? " primary" : ""}`}>
                {next.state === "next" ? `Start ${start.workout.name}` : `Start over with ${start.workout.name}`}
              </Link>
            ) : (
              <button type="button" className="wide big" disabled>
                Saving...
              </button>
            ))}
          <p className="small muted">{next.last ? `Last trained ${daysAgo(next.last.finishedAt)}.` : "Not started yet."}</p>
          <SkippedNote doc={doc} skipped={next.skipped} data={data} />
        </section>
      )}

      {/* Read-only while archived, and while archive or restore runs. */}
      <fieldset className="edit-area" disabled={archived || busy !== null}>
        <h2>Rotation</h2>
        {doc.slots.length === 0 ? (
          <p className="muted small">No workouts yet.</p>
        ) : (
          <ol className="rows slots">
            {doc.slots.map((slot, n) => {
              const why = blocked(slot.workout);
              const isNext = next.state === "next" && next.slot.id === slot.id;
              const run = data.workouts.find((w) => w.id === slot.workout);
              return (
                <li key={slot.id} className={`slot-row${isNext ? " is-next" : ""}${why ? " is-blocked" : ""}`}>
                  <div className="slot-main">
                    <span className="slot-chip">{slotLabel(doc, slot)}</span>
                    <span className="slot-name">
                      {run ? <Link href={`/workouts/${encodeURIComponent(slot.workout)}`}>{name(slot.workout)}</Link> : name(slot.workout)}
                      {isNext && <span className="badge">next</span>}
                      {why && <span className="badge archived">{why}</span>}
                    </span>
                    <span className="slot-actions">
                      <button type="button" className="ghost icon" aria-label="Move up" disabled={n === 0} onClick={() => dispatch([{ op: "moveSlot", slotId: slot.id, to: n - 1 }])}>
                        ↑
                      </button>
                      <button
                        type="button"
                        className="ghost icon"
                        aria-label="Move down"
                        disabled={n === doc.slots.length - 1}
                        onClick={() => dispatch([{ op: "moveSlot", slotId: slot.id, to: n + 1 }])}
                      >
                        ↓
                      </button>
                      <button type="button" className={`ghost icon${open === slot.id ? " on" : ""}`} aria-label="Edit slot" aria-expanded={open === slot.id} onClick={() => setOpen(open === slot.id ? null : slot.id)}>
                        ⋯
                      </button>
                    </span>
                  </div>
                  {open === slot.id && (
                    <div className="slot-edit">
                      <TextField
                        label="Label"
                        value={slot.label ?? ""}
                        placeholder={`e.g. A, Mon, W1 D${n + 1}`}
                        maxLength={24}
                        onCommit={(label) => dispatch([{ op: "updateSlot", slotId: slot.id, label: label.trim() === "" ? null : label }])}
                      />
                      <label className="field-label" htmlFor={`w-${slot.id}`}>
                        Workout
                      </label>
                      <select id={`w-${slot.id}`} value={slot.workout} onChange={(e) => dispatch([{ op: "updateSlot", slotId: slot.id, workout: e.target.value }])}>
                        {!run && <option value={slot.workout}>{name(slot.workout)}</option>}
                        {data.workouts.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.doc.name}
                          </option>
                        ))}
                      </select>
                      <p className="small muted">Changing the workout keeps everyone's place.</p>
                      <button type="button" className="danger-ghost" onClick={() => remove(slot)}>
                        Remove from program
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        <form
          className="new-row add-slot"
          onSubmit={(e) => {
            e.preventDefault();
            if (!adding) return;
            dispatch([{ op: "addSlots", slots: [adding] }]);
            setAdding("");
          }}
        >
          <label htmlFor="add-slot" className="sr-only">
            Add a workout
          </label>
          <select id="add-slot" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Add a workout...</option>
            {data.workouts.map((w) => (
              <option key={w.id} value={w.id}>
                {w.doc.name}
              </option>
            ))}
          </select>
          <button type="submit" className="primary" disabled={!adding || doc.slots.length >= MAX_SLOTS}>
            Add
          </button>
        </form>

        <h2>About</h2>
        <section className="meta">
          <TextField label="Name" value={doc.name} required maxLength={80} onCommit={(n) => dispatch([{ op: "setMeta", name: n }])} />
          <TextField
            label="Rhythm (a soft week suggestion)"
            value={doc.rhythm ?? ""}
            placeholder="e.g. Mon+Tue A, Wed rest, Thu+Fri B, Sun rest"
            maxLength={200}
            onCommit={(r) => dispatch([{ op: "setMeta", rhythm: r.trim() === "" ? null : r }])}
          />
          <span className="field-label">After the last workout</span>
          <fieldset className="chips mode-chips" aria-label="After the last workout">
            {(
              [
                ["loop", "Start over"],
                ["once", "Finished"],
              ] as const
            ).map(([mode, label]) => (
              <button key={mode} type="button" className={doc.mode === mode ? "chip on" : "chip"} aria-pressed={doc.mode === mode} onClick={() => doc.mode !== mode && dispatch([{ op: "setMeta", mode }])}>
                {label}
              </button>
            ))}
          </fieldset>
          <TextField
            label="Notes"
            multiline
            value={doc.notes ?? ""}
            placeholder="Anything to remember. Markdown works."
            maxLength={4000}
            onCommit={(t) => dispatch([{ op: "setMeta", notes: t.trim() === "" ? null : t }])}
          />
        </section>
      </fieldset>

      {!archived && (
        <div className="archive-action">
          <ConfirmAction
            label="Archive program"
            prompt={`Archive ${doc.name}? It disappears from Programs; sessions keep their record. You can restore it from the archive.`}
            confirm="Archive"
            disabled={busy !== null}
            onConfirm={() => setArchived(true)}
          />
        </div>
      )}
      <p className="small muted">
        Last changed by {program.updatedBy}, {daysAgo(program.updatedAt)}.
      </p>
    </div>
  );
}
