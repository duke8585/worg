/**
 * One program: what is next for me (with Start), the rotation, and the editor in place. Programs have no draft, so every
 * change is live once saved; changes are shared program ops (shared/program/ops.ts) sent through useProgramEdit.
 * An archived program is not in the snapshot: it is fetched and shown with Restore, read-only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Slot } from "../../shared/program/doc";
import { nextUp, slotLabel } from "../../shared/program/progress";
import { TextField } from "../builder/fields";
import { programApi } from "../builder/programApi";
import { type EditNotice, useProgramEdit } from "../builder/useProgramEdit";
import { ConfirmAction } from "../components/ConfirmAction";
import { Markdown } from "../components/Markdown";
import { daysAgo } from "../lib/format";
import { Link } from "../lib/router";
import type { ProgramEntry, Snapshot } from "../store/snapshot";
import { runHref, SkippedNote } from "./ProgramsPage";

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
  return <Editor initial={program} data={data} />;
}

function Editor({ initial, data }: { initial: ProgramEntry; data: Snapshot }) {
  // Slots may point at any workout that exists; the picker offers the run list.
  const known = useMemo(() => new Set(data.availability.keys()), [data.availability]);
  const { state, dispatch, setArchived, dismiss } = useProgramEdit(initial, known);
  const { program, doc, pending, notice } = state;
  const archived = program.archivedAt !== null;
  const next = nextUp(program.id, doc, data.myRuns, data.availability);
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
        {!archived && <SavePill pending={pending} notice={notice} />}
      </div>

      {notice && <NoticeBanner notice={notice} onDismiss={dismiss} />}
      {archived && (
        <div className="notice archived" role="status">
          <p>
            <strong>Archived.</strong> This program is hidden from the list.
          </p>
          <button type="button" onClick={() => void setArchived(false)}>
            Restore
          </button>
        </div>
      )}

      <h1>{doc.name}</h1>
      {doc.rhythm && <p className="muted small rhythm">{doc.rhythm}</p>}
      {doc.notes && <Markdown className="notes md" text={doc.notes} />}

      {!archived && (
        <section className="next-up" aria-label="Next for you">
          {next.state === "next" ? (
            <>
              <p className="next-line">
                <span className="muted">Next for you</span> <span className="slot-chip">{slotLabel(doc, next.slot)}</span> <strong>{next.workout.name}</strong>
              </p>
              <Link href={runHref(program.id, next)} className="button primary wide big">
                Start {next.workout.name}
              </Link>
            </>
          ) : next.state === "finished" ? (
            <p>
              <strong>Finished.</strong> <span className="muted">Every workout is done. Start any of them below to go again from there.</span>
            </p>
          ) : (
            <p className="muted">{doc.slots.length === 0 ? "Add a workout below to start the rotation." : "Nothing to run: every workout here is archived or unpublished."}</p>
          )}
          <p className="small muted">{next.last ? `Last trained ${daysAgo(next.last.finishedAt)}.` : "Not started yet."}</p>
          <SkippedNote doc={doc} skipped={next.skipped} data={data} />
        </section>
      )}

      <fieldset className="edit-area" disabled={archived}>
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
          <button type="submit" className="primary" disabled={!adding || doc.slots.length >= 120}>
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

function SavePill({ pending, notice }: { pending: number; notice: EditNotice | null }) {
  const status = pending > 0 ? "saving" : notice?.kind === "conflict" ? "conflict" : notice ? "error" : "saved";
  const text = { saving: "Saving...", saved: "Saved", conflict: "Reloaded", error: "Not saved" }[status];
  return (
    <span className={`save-pill ${status}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {text}
    </span>
  );
}

function NoticeBanner({ notice, onDismiss }: { notice: EditNotice; onDismiss: () => void }) {
  return (
    <div className={`notice ${notice.kind}`} role={notice.kind === "conflict" ? "alert" : "status"}>
      <p>
        {notice.kind === "conflict" ? (
          <>
            <strong>Updated by {notice.by}.</strong> This is the latest version; check that your last change is still in it.
          </>
        ) : (
          <>
            <strong>Not saved.</strong> {notice.message}
          </>
        )}
      </p>
      <button type="button" className="ghost icon" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
