/**
 * Programs: "if you feel like training, do the next thing". One card per live program, most due first, each with the
 * logged-in person's next slot and a Start that runs it (the run fills that slot). Everything is computed from the
 * snapshot (programs, my runs, the run list), so it works on what the phone already has.
 */
import { useEffect, useState } from "react";
import { type BoardEntry, slotLabel } from "../../shared/program/progress";
import { programApi } from "../builder/programApi";
import { runHref, SkippedNote } from "../components/program";
import { daysAgo } from "../lib/format";
import { Link, navigate } from "../lib/router";
import { board, loadSnapshot, type ProgramEntry, setProgram, type Snapshot } from "../store/snapshot";

export function ProgramsPage({ data }: { data: Snapshot }) {
  const entries = board(data);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [archived, setArchived] = useState<ProgramEntry[] | null>(null);

  useEffect(() => {
    if (!showArchived) return;
    let live = true;
    setArchived(null);
    programApi.archived().then(
      (list) => live && setArchived(list.sort((a, b) => a.doc.name.localeCompare(b.doc.name))),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [showArchived]);

  const create = async (): Promise<void> => {
    const n = name.trim();
    if (!n) return;
    setCreating(true);
    const r = await programApi.create({ name: n, slots: [] });
    if (r.ok) {
      setProgram(r.program);
      return navigate(`/programs/${encodeURIComponent(r.program.id)}`);
    }
    setCreating(false);
    setError("message" in r ? r.message : "Could not create the program");
  };

  const restore = async (p: ProgramEntry): Promise<void> => {
    setError(null);
    const r = await programApi.unarchive(p.id, p.version);
    if (!r.ok) {
      if (r.reason === "conflict") setArchived((list) => list?.map((x) => (x.id === p.id ? r.current : x)) ?? null);
      return setError(r.reason === "conflict" ? "This program changed meanwhile. Tap Restore again." : r.message);
    }
    setProgram(r.program);
    setArchived((list) => list?.filter((x) => x.id !== p.id) ?? null);
    // Runs and slot availability of archived programs are not in the snapshot: fetch them with it.
    void loadSnapshot();
  };

  return (
    <>
      <h1>Programs</h1>
      <p className="muted small">A program is a rotation of workouts. Whenever you feel like training, do the next one; everyone keeps their own place.</p>
      {entries.length === 0 ? (
        <p className="muted">
          No programs yet. Create one below, or ask Claude. Locally, <code>npm run seed</code> adds one per A/B preset pair.
        </p>
      ) : (
        <ul className="cards">
          {entries.map((e) => (
            <ProgramCard key={e.program.id} entry={e} data={data} />
          ))}
        </ul>
      )}
      <form
        className="new-workout"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label htmlFor="new-program" className="field-label">
          New program
        </label>
        <div className="new-row">
          <input id="new-program" type="text" placeholder="Name, e.g. Push Pull Legs" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="primary" disabled={!name.trim() || creating}>
            {creating ? "Creating..." : "Create"}
          </button>
        </div>
      </form>
      {error && <p className="error">{error}</p>}
      {showArchived &&
        (archived === null ? (
          !error && <p className="muted">Loading...</p>
        ) : archived.length === 0 ? (
          <p className="muted">No archived programs.</p>
        ) : (
          <ul className="cards archived-list">
            {archived.map((p) => (
              <li key={p.id}>
                <Link href={`/programs/${encodeURIComponent(p.id)}`} className="card is-archived">
                  <span className="card-tags">
                    <span className="badge archived">Archived</span>
                  </span>
                  <strong>{p.doc.name}</strong>
                  <span className="small muted">
                    {p.doc.slots.length} {p.doc.slots.length === 1 ? "workout" : "workouts"}
                  </span>
                </Link>
                <button type="button" className="restore" onClick={() => void restore(p)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        ))}
      <p className="small">
        <button type="button" className="link" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Hide archived programs" : "Show archived programs"}
        </button>
      </p>
    </>
  );
}

function ProgramCard({ entry, data }: { entry: BoardEntry<ProgramEntry>; data: Snapshot }) {
  const { program, next } = entry;
  const doc = program.doc;
  const start = next.state === "next" ? next : next.state === "finished" ? next.restart : null;
  return (
    <li className="program-item">
      <Link href={`/programs/${encodeURIComponent(program.id)}`} className="card">
        <strong>{doc.name}</strong>
        {doc.rhythm && <span className="small muted rhythm">{doc.rhythm}</span>}
        <span className="next-line">
          {next.state === "next" ? (
            <>
              <span className="muted">Next</span> <span className="slot-chip">{slotLabel(doc, next.slot)}</span> {next.workout.name}
            </>
          ) : next.state === "finished" ? (
            <span className="muted">Finished.</span>
          ) : (
            <span className="muted">{doc.slots.length === 0 ? "No workouts yet" : "Nothing to run right now"}</span>
          )}
        </span>
        <span className="small muted">
          {doc.slots.length} {doc.slots.length === 1 ? "workout" : "workouts"} · {doc.mode === "loop" ? "rotation" : "once through"} ·{" "}
          {next.last ? `last trained ${daysAgo(next.last.finishedAt)}` : "not started"}
        </span>
        <SkippedNote doc={doc} skipped={next.skipped} data={data} />
      </Link>
      {start && (
        <Link href={runHref(program.id, start)} className={`button program-start${next.state === "next" ? " primary" : ""}`}>
          {next.state === "next" ? `Start ${start.workout.name}` : `Start over with ${start.workout.name}`}
        </Link>
      )}
    </li>
  );
}
