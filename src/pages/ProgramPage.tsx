/**
 * One program: what is next for me (with Start), the rotation, and the editor in place. Programs have no draft, so every
 * change is live once saved; changes are shared program ops (shared/program/ops.ts) sent through useProgramEdit.
 * An archived program is not in the snapshot: it is fetched and shown with Restore, read-only. Start waits until every
 * edit is saved: the runner checks its slot against the confirmed program, so an unsaved slot would lose its tag.
 * Plans: slots are grouped under their section headings, each slot shows its
 * note and its program changes (overrides, authored through MCP) checked against the run list's workout; changes are read-only here.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_SECTIONS, MAX_SLOTS, type Section, type Slot } from "../../shared/program/doc";
import { WorkoutInspector } from "../components/WorkoutInspector";
import { nextUp, placeLabel, skipReason, slotInSection, workoutName } from "../../shared/program/progress";
import { lift, useSortDrag } from "../builder/drag";
import { TextField } from "../builder/fields";
import { programRows, programDrop } from "../builder/programRows";
import { Grip } from "../builder/Grip";
import { programApi } from "../builder/programApi";
import { type ProgramOp, nextSectionTitle, repeatedWeekSize } from "../../shared/program/ops";
import { useProgramEdit } from "../builder/useProgramEdit";
import { ConfirmAction } from "../components/ConfirmAction";
import { Markdown } from "../components/Markdown";
import { NextLine, PlanChanges, SkippedNote, slotChanges, StartLink } from "../components/program";
import { NoticeBanner, ReloadButton, SavePill, statusOf } from "../components/SaveStatus";
import { isNewerDoc } from "../lib/api";
import { daysAgo } from "../lib/format";
import { Link, navigate } from "../lib/router";
import { knownWorkouts, type ProgramRow, type Snapshot } from "../store/snapshot";

export function ProgramPage({ id, data }: { id: string; data: Snapshot }) {
  const live = data.programs.find((p) => p.id === id);
  // Archiving here drops it from the snapshot; the editor keeps showing it (its own state has the archived version).
  const seen = useRef(live);
  if (live) seen.current = live;
  // undefined: not fetched (or not needed); null: not found.
  const [fetched, setFetched] = useState<ProgramRow | null | undefined>(undefined);
  const [newer, setNewer] = useState(false); // the fetch failed on a doc from a newer build
  const inSnapshot = live !== undefined;
  useEffect(() => {
    if (inSnapshot) return;
    let on = true;
    programApi.get(id).then(
      (p) => on && setFetched(p),
      (e: unknown) => on && (isNewerDoc(e) ? setNewer(true) : setFetched(null)),
    );
    return () => {
      on = false;
    };
  }, [id, inSnapshot]);

  const program = live ?? fetched ?? seen.current;
  if (!program) {
    if (newer)
      return (
        <p className="error">
          This program was saved by a newer version of the app. <ReloadButton />
        </p>
      );
    if (fetched === undefined) return <p className="muted">Loading...</p>;
    return (
      <p>
        No program "{id}". <Link href="/programs">All programs</Link>
      </p>
    );
  }
  const inspect = new URLSearchParams(location.search).get("inspect");
  return (
    <>
      <Editor key={program.id} program={program} data={data} />
      {inspect && (
        <WorkoutInspector
          data={data}
          program={program.doc}
          id={inspect}
          close={() => {
            if (history.state?.overlay) history.back();
            else navigate(location.pathname, { replace: true, overlay: true });
          }}
        />
      )}
    </>
  );
}

function Editor({ program: latest, data }: { program: ProgramRow; data: Snapshot }) {
  // The picker offers the run list; slots already pointing elsewhere stay valid.
  const known = useMemo(() => knownWorkouts(data), [data]);
  const { state, dispatch, setArchived, dismiss } = useProgramEdit(latest, known);
  const { program, doc, pending, notice, busy } = state;
  const archived = program.archivedAt !== null;
  const settled = pending === 0 && busy === null;
  const next = nextUp(program.id, doc, data.myRuns, data.availability);
  const [open, setOpen] = useState<string | null>(null);
  const [divider, setDivider] = useState(false);
  const [adding, setAdding] = useState("");
  const name = (workout: string): string => workoutName(data.availability, workout);

  const sections = doc.sections ?? [];
  const starts = new Map(sections.map((s) => [s.from, s]));
  const headingLoss = (slot: Slot): string => {
    const section = starts.get(slot.id);
    const follower = doc.slots[doc.slots.indexOf(slot) + 1];
    if (!section || (follower && !starts.has(follower.id))) return "";
    return ` This also removes the “${section.title}” heading${section.note ? " and its note" : ""}.`;
  };
  const removalPrompt = (slot: Slot): string => {
    const ran = data.myRuns.some((r) => r.programId === program.id && r.slotId === slot.id);
    const warning = ran ? " Your runs of this slot stay in history but stop counting toward progress." : "";
    return `Remove ${placeLabel(doc, slot)} · ${name(slot.workout)} from ${doc.name}?${headingLoss(slot)}${warning}`;
  };
  const [pendingAction, setPendingAction] = useState<{ slotId: string; warning: string; ops: ProgramOp[]; source: typeof doc } | null>(null);
  const requestChange = (slot: Slot, ops: ProgramOp[], warning = headingLoss(slot)) => {
    if (!warning) return dispatch(ops);
    setOpen(slot.id);
    setPendingAction({ slotId: slot.id, warning, ops, source: doc });
    requestAnimationFrame(() => document.getElementById("confirm-slot-change")?.focus());
  };
  const destinations = () =>
    doc.slots.map((slot, n) => (
      <option key={slot.id} value={slot.id} disabled={starts.has(slot.id)}>
        {n + 1}. {placeLabel(doc, slot)} · {name(slot.workout)} {starts.has(slot.id) ? "(already has a divider)" : ""}
      </option>
    ));

  const rows = programRows(doc);
  const { drag, handleProps } = useSortDrag("slots", (id, _list, index) => {
    const ops = programDrop(rows, id, index);
    if (!ops) return;
    if (!ops.length) return;
    const slot = doc.slots.find((s) => s.id === id);
    if (slot && headingLoss(slot)) return requestChange(slot, ops);
    setOpen(null);
    dispatch(ops);
  });
  const invalidDrop = drag && programDrop(rows, drag.id, drag.index) === null;
  const beforeId = drag && !invalidDrop && rows.filter((row) => row.id !== drag.id)[drag.index]?.id;

  /**
   * One step up or down, across a section boundary too: up on a section's first slot leaves the order and passes the
   * heading to the next slot (the slot joins the end of the previous section); down on a section's last slot makes it
   * the next section's first slot. Within a section a plain swap; moving up onto a section's first slot takes its place
   * as the section's first.
   */
  const moveUp = (slot: Slot, n: number): void => {
    if (starts.has(slot.id)) {
      requestChange(slot, [{ op: "moveSlot", slotId: slot.id, to: n, head: false }]);
      return;
    }
    const above = doc.slots[n - 1];
    if (above) dispatch([{ op: "moveSlot", slotId: slot.id, to: n - 1, ...(starts.has(above.id) ? { head: true } : {}) }]);
  };
  const moveDown = (slot: Slot, n: number): void => {
    const below = doc.slots[n + 1];
    if (!below) return;
    if (starts.has(below.id)) {
      requestChange(slot, [{ op: "moveSlot", slotId: slot.id, to: n, head: true }]);
      return;
    }
    dispatch([{ op: "moveSlot", slotId: slot.id, to: n + 1 }]);
  };
  const setSections = (next: Section[]): void => dispatch([{ op: "setSections", sections: next }]);
  /** `note: null` clears the note. */
  const patchSection = (from: string, patch: { title?: string; note?: string | null }): void =>
    setSections(
      sections.map((s) => {
        if (s.from !== from) return s;
        const note = patch.note === undefined ? s.note : patch.note;
        return { from, title: patch.title ?? s.title, ...(note ? { note } : {}) };
      }),
    );
  const addSection = (slot: Slot, n: number): void => {
    const before = sections.filter((s) => doc.slots.findIndex((x) => x.id === s.from) < n).length;
    setSections([...sections, { from: slot.id, title: nextSectionTitle(sections, before) }]);
  };
  const weekSize = repeatedWeekSize(doc);
  const repeatAsWeeks = (): void => {
    const answer = prompt(`Repeat these ${doc.slots.length} workouts as how many weeks in total? (2 to 12)`, "4");
    if (answer === null) return;
    const times = Number(answer.trim());
    if (!Number.isInteger(times) || times < 2 || times > 12) alert("Pick a whole number from 2 to 12.");
    else if (doc.slots.length * times > MAX_SLOTS) alert(`That would be more than ${MAX_SLOTS} workouts.`);
    else dispatch([{ op: "repeatAsWeeks", times, title: "Week" }]);
  };
  const hasChanges = doc.slots.some((s) => s.overrides);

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
          <p>
            <NextLine doc={doc} next={next} big />
          </p>
          <StartLink programId={program.id} next={next} className="wide big" waiting={!settled} />
          <p className="small muted">{next.last ? `Last trained ${daysAgo(next.last.finishedAt)}.` : "Not started yet."}</p>
          <SkippedNote doc={doc} skipped={next.skipped} data={data} />
        </section>
      )}

      {/* Read-only while archived, and while archive or restore runs. */}
      <fieldset className="edit-area" disabled={archived || busy !== null}>
        <h2>Rotation</h2>
        {hasChanges && <p className="small muted">Workout overrides are read-only here. Use MCP to add, edit or remove them.</p>}
        {doc.slots.length === 0 ? (
          <p className="muted small">No workouts yet.</p>
        ) : (
          <ol className={`rows slots${drag && !invalidDrop && drag.index === rows.length - 1 ? " drop-end" : ""}`} data-sort-list="slots:all">
            {doc.slots.flatMap((slot, n) => {
              const section = starts.get(slot.id);
              const sid = `sec:${slot.id}`;
              const head = section
                ? [
                    <li
                      key={sid}
                      data-sort-id={sid}
                      className={`section-head${drag?.id === sid ? " dragging" : ""}${beforeId === sid ? " drop-before" : ""}`}
                      style={lift(drag?.id === sid, drag?.dy ?? 0)}
                    >
                      <SectionHead
                        move={
                          open === sid && (
                            <label>
                              Move divider before
                              <select
                                value=""
                                onChange={(e) => {
                                  const from = e.target.value;
                                  if (!from || starts.has(from)) return;
                                  setSections(sections.map((s) => (s === section ? { ...s, from } : s)));
                                  setOpen(null);
                                }}
                              >
                                <option value="">Choose a workout…</option>
                                {destinations()}
                              </select>
                            </label>
                          )
                        }
                        invalid={drag?.id === sid && !!invalidDrop}
                        grip={<Grip label={`Drag ${section.title}`} {...handleProps(sid)} />}
                        section={section}
                        open={open === `sec:${slot.id}`}
                        onToggle={() => setOpen(open === `sec:${slot.id}` ? null : `sec:${slot.id}`)}
                        onPatch={(patch) => patchSection(slot.id, patch)}
                        onRemove={() => setSections(sections.filter((s) => s.from !== slot.id))}
                      />
                    </li>,
                  ]
                : [];
              const why = skipReason(data.availability, slot.workout);
              const isNext = next.state === "next" && next.slot.id === slot.id;
              const run = data.workouts.find((w) => w.id === slot.workout);
              const dragging = drag?.id === slot.id;
              const before = beforeId === slot.id;
              const changes = slotChanges(data, slot);
              return [
                ...head,
                <li
                  key={slot.id}
                  className={`slot-row${open === slot.id ? " is-open" : ""}${why ? " is-blocked" : ""}${dragging ? " dragging" : ""}${before ? " drop-before" : ""}`}
                  data-sort-id={slot.id}
                  style={lift(dragging, drag?.dy ?? 0)}
                >
                  <div className="slot-main">
                    <Grip label={`Drag ${placeLabel(doc, slot)}, ${name(slot.workout)}`} {...handleProps(slot.id)} />
                    <span className="slot-chip">{slotInSection(doc, slot)}</span>
                    <span className="slot-name">
                      {run ? (
                        <Link href={`/workouts/${encodeURIComponent(slot.workout)}`}>
                          {name(slot.workout)}
                          {changes.length > 0 && <span className="small muted"> · Base workout</span>}
                        </Link>
                      ) : (
                        name(slot.workout)
                      )}
                      {isNext && <span className="badge">next</span>}
                      {why && <span className="badge archived">{why}</span>}
                    </span>
                    <span className="slot-actions">
                      <button
                        type="button"
                        className={`ghost icon${open === slot.id ? " on" : ""}`}
                        aria-label="Edit slot"
                        aria-expanded={open === slot.id}
                        onClick={() => {
                          setPendingAction(null);
                          setOpen(open === slot.id ? null : slot.id);
                        }}
                      >
                        ⋯
                      </button>
                    </span>
                  </div>
                  {(slot.note || changes.length > 0) && (
                    <div className="slot-plan">
                      {slot.note && <p className="small muted slot-note">{slot.note}</p>}
                      <PlanChanges results={changes} />
                    </div>
                  )}
                  {open === slot.id && (
                    <div className="slot-edit">
                      <TextField
                        label="Label"
                        value={slot.label ?? ""}
                        placeholder={`e.g. A, Mon, W1 D${n + 1}`}
                        maxLength={24}
                        onCommit={(label) => dispatch([{ op: "updateSlot", slotId: slot.id, label: label.trim() === "" ? null : label }])}
                      />
                      <TextField
                        label="Note"
                        value={slot.note ?? ""}
                        placeholder="Shown with this workout and in the runner"
                        maxLength={200}
                        onCommit={(note) => dispatch([{ op: "updateSlot", slotId: slot.id, note: note.trim() === "" ? null : note }])}
                      />
                      <label className="field-label" htmlFor={`w-${slot.id}`}>
                        Workout
                      </label>
                      <select
                        id={`w-${slot.id}`}
                        value={slot.workout}
                        onChange={(e) => {
                          const count = slot.overrides?.length ?? 0;
                          const ask = `This slot's ${count === 1 ? "change is" : `${count} changes are`} for ${name(slot.workout)} and will be removed. Change the workout?`;
                          requestChange(
                            slot,
                            [{ op: "updateSlot", slotId: slot.id, workout: e.target.value }],
                            count ? `${ask} New workout: ${name(e.target.value)}.` : "",
                          );
                        }}
                      >
                        {!run && <option value={slot.workout}>{name(slot.workout)}</option>}
                        {data.workouts.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.doc.name}
                          </option>
                        ))}
                      </select>
                      <p className="small muted">Changing the workout keeps everyone's place{slot.overrides ? " and removes this slot's changes" : ""}.</p>
                      {pendingAction?.slotId === slot.id && pendingAction.source === doc && (
                        <div className="confirm">
                          <p>{pendingAction.warning}</p>
                          <div className="confirm-row">
                            <button
                              type="button"
                              className="danger"
                              onClick={() => {
                                dispatch(pendingAction.ops);
                                setPendingAction(null);
                                setOpen(null);
                              }}
                            >
                              Confirm
                            </button>
                            <button type="button" id="confirm-slot-change" onClick={() => setPendingAction(null)}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="slot-move">
                        <button type="button" aria-label="Move up" disabled={n === 0} onClick={() => moveUp(slot, n)}>
                          ↑<span>Move up</span>
                        </button>
                        <button type="button" aria-label="Move down" disabled={n === doc.slots.length - 1} onClick={() => moveDown(slot, n)}>
                          ↓<span>Move down</span>
                        </button>
                        {run && (
                          <button
                            type="button"
                            className="ghost icon"
                            title="View workout JSON"
                            aria-label={`View ${name(slot.workout)} JSON`}
                            disabled={!settled}
                            onClick={() => navigate(`/programs/${encodeURIComponent(program.id)}?inspect=${slot.id}`, { overlay: true })}
                          >
                            {"{ }"}
                          </button>
                        )}
                        <ConfirmAction
                          icon
                          label={`Remove ${name(slot.workout)} from program`}
                          prompt={removalPrompt(slot)}
                          promptAlign="end"
                          onConfirm={() => {
                            setOpen(null);
                            dispatch([{ op: "removeSlot", slotId: slot.id }]);
                          }}
                        />
                      </div>
                    </div>
                  )}
                </li>,
              ];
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
          <button type="button" aria-expanded={divider} onClick={() => setDivider(!divider)}>
            {divider ? "Cancel divider" : "Add divider"}
          </button>
          {divider && (
            <div className="divider-picker">
              {sections.length >= MAX_SECTIONS ? (
                <p>Maximum of {MAX_SECTIONS} dividers reached.</p>
              ) : sections.length === doc.slots.length ? (
                <p>Add a workout first. Each divider needs a workout below it.</p>
              ) : (
                <label>
                  Start a new week before
                  <select
                    value=""
                    onChange={(e) => {
                      const n = doc.slots.findIndex((slot) => slot.id === e.target.value);
                      const slot = doc.slots[n];
                      if (!slot) return;
                      addSection(slot, n);
                      setDivider(false);
                      setOpen(`sec:${slot.id}`);
                      requestAnimationFrame(() => document.querySelector(`[data-sort-id="sec:${slot.id}"]`)?.scrollIntoView({ block: "center" }));
                    }}
                  >
                    <option value="">Choose a workout…</option>
                    {destinations()}
                  </select>
                </label>
              )}
            </div>
          )}
          {doc.slots.length > 0 && sections.length === 0 && (
            <button type="button" onClick={repeatAsWeeks}>
              Repeat as weeks
            </button>
          )}
          {weekSize !== undefined && (
            <ConfirmAction
              label="Undo repeat"
              disabled={!settled}
              prompt={`Keep the first ${weekSize} workout(s), remove the other ${doc.slots.length - weekSize} slots and clear all week headings? Runs stay in history but removed slots no longer count toward progress.`}
              onConfirm={async () => {
                setOpen(null);
                dispatch([{ op: "undoRepeat" }]);
              }}
            />
          )}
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
                ["loop", "Repeat"],
                ["once", "Stop"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={doc.mode === mode ? "chip on" : "chip"}
                aria-pressed={doc.mode === mode}
                onClick={() => doc.mode !== mode && dispatch([{ op: "setMeta", mode }])}
              >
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

/** A section heading over its slots: title and note, edited and removed from its own ⋯ panel. */
function SectionHead({
  move,
  invalid,
  grip,
  section,
  open,
  onToggle,
  onPatch,
  onRemove,
}: {
  move: React.ReactNode;
  invalid: boolean;
  grip: React.ReactNode;
  section: Section;
  open: boolean;
  onToggle: () => void;
  onPatch: (patch: { title?: string; note?: string | null }) => void;
  onRemove: () => void;
}) {
  return (
    <>
      <div className="section-main">
        {grip}
        <span className="section-title">
          <strong>{section.title}</strong>
          {invalid && <span className="small">Drop above a workout without a divider.</span>}
          {section.note && <span className="small muted">{section.note}</span>}
        </span>
        <button type="button" className={`ghost icon${open ? " on" : ""}`} aria-label={`Edit ${section.title}`} aria-expanded={open} onClick={onToggle}>
          ⋯
        </button>
      </div>
      {open && (
        <div className="slot-edit">
          {move}
          <TextField label="Heading" value={section.title} required maxLength={40} onCommit={(title) => onPatch({ title })} />
          <TextField
            label="Note"
            value={section.note ?? ""}
            placeholder="Shown under the heading"
            maxLength={200}
            onCommit={(note) => onPatch({ note: note.trim() === "" ? null : note })}
          />
          <ConfirmAction
            icon
            label={`Remove ${section.title} heading`}
            prompt={`Remove “${section.title}”${section.note ? " and its note" : ""}? Workouts stay in place.`}
            onConfirm={onRemove}
          />
        </div>
      )}
    </>
  );
}
