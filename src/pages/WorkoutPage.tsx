import { useEffect, useState } from "react";
import { Markdown } from "../components/Markdown";
import { exerciseLabel } from "../../shared/exercise";
import { slotLabel, slotsUsing } from "../../shared/program/progress";
import { kindLabel, summarizeBlock } from "../../shared/kinds/registry";
import { type WorkoutView, workoutApi, type WriteOutcome } from "../builder/workoutApi";
import { ConfirmAction } from "../components/ConfirmAction";
import { Cue, ShortsLink } from "../components/ExerciseHint";
import { duration } from "../lib/format";
import { Link } from "../lib/router";
import { loadSnapshot, type PublishedWorkout, type Snapshot } from "../store/snapshot";

const fromView = (v: WorkoutView): PublishedWorkout | undefined =>
  v.published ? { id: v.id, version: v.version, revisionId: v.published.revisionId, doc: v.published.doc, createdAt: v.createdAt, publishedAt: v.published.publishedAt, hasDraft: v.draft !== null } : undefined;

const failure = (r: Exclude<WriteOutcome, { ok: true }>): string =>
  r.reason === "conflict" ? "This workout changed meanwhile. Check the reloaded version and try again." : "message" in r ? r.message : "Not saved";

/**
 * A published workout, block by block, rendered from the kinds' shared summaries (the same text MCP shows).
 * An archived one is not in the snapshot: it is fetched and shown with the archived notice and Restore, without Start or Edit.
 */
export function WorkoutPage({ id, data }: { id: string; data: Snapshot }) {
  const live = data.workouts.find((x) => x.id === id);
  // undefined: not fetched (or not needed); null: not found.
  const [fetched, setFetched] = useState<WorkoutView | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const inSnapshot = live !== undefined;

  useEffect(() => {
    if (inSnapshot) return;
    let on = true;
    workoutApi.get(id).then(
      (v) => on && setFetched(v),
      () => on && setFetched(null),
    );
    return () => {
      on = false;
    };
  }, [id, inSnapshot]);

  const w = live ?? (fetched ? fromView(fetched) : undefined);
  if (!w) {
    if (!live && fetched === undefined) return <p className="muted">Loading...</p>;
    return (
      <p>
        No published workout "{id}". <Link href="/">All workouts</Link>
      </p>
    );
  }
  const archived = !live && fetched?.archivedAt != null;
  const lib = data.library;
  // Programs with a slot playing this workout (snapshot programs: few and tiny, so no request).
  const usedBy = data.programs.flatMap((p) => {
    const slots = slotsUsing(p.doc, w.id);
    return slots.length === 0 ? [] : [{ id: p.id, name: p.doc.name, slots: slots.map((s) => slotLabel(p.doc, s)).join(", ") }];
  });
  const usedText = usedBy.map((p) => `${p.name} (${p.slots})`).join(", ");

  /** Stays on the page: the archived notice shows, with Restore right there. */
  const onArchive = async (): Promise<void> => {
    setError(null);
    const r = await workoutApi.archive(w.id, w.version);
    if (r.ok) setFetched(r.view);
    else setError(failure(r));
    await loadSnapshot();
  };

  const onRestore = async (): Promise<void> => {
    if (!fetched) return;
    setError(null);
    const r = await workoutApi.unarchive(w.id, fetched.version);
    if (r.ok) setFetched(r.view);
    else {
      if (r.reason === "conflict") setFetched(r.current);
      setError(failure(r));
    }
    await loadSnapshot();
  };

  return (
    <>
      <p className="small">
        <Link href="/">← Workouts</Link>
      </p>
      <h1>{w.doc.name}</h1>
      {w.doc.focus && <p className="muted">{w.doc.focus}</p>}
      <p className="small muted">
        {duration(w.doc, lib)} · revision {w.revisionId}
      </p>
      {archived ? (
        <div className="notice archived" role="status">
          <p>
            <strong>Archived.</strong> This workout is hidden from the lists.
          </p>
          <button type="button" onClick={() => void onRestore()}>
            Restore
          </button>
        </div>
      ) : (
        <>
          {w.hasDraft && (
            <p className="draft-note small">
              Someone is editing this workout. This is the published version until the draft is published.
            </p>
          )}
          <div className="workout-actions">
            <Link href={`/workouts/${encodeURIComponent(w.id)}/run`} className="button primary big">
              Start workout
            </Link>
            <Link href={`/workouts/${encodeURIComponent(w.id)}/edit`} className="button big">
              {w.hasDraft ? "Edit draft" : "Edit"}
            </Link>
          </div>
        </>
      )}
      {usedBy.length > 0 && (
        <p className="small muted used-by">
          In {usedBy.length === 1 ? "program" : "programs"}{" "}
          {usedBy.map((p, n) => (
            <span key={p.id}>
              {n > 0 && ", "}
              <Link href={`/programs/${encodeURIComponent(p.id)}`}>{p.name}</Link> ({p.slots})
            </span>
          ))}
          {archived && ": skipped there until restored"}
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {w.doc.notes && <Markdown className="notes md" text={w.doc.notes} />}
      <ol className="blocks">
        {w.doc.blocks.map((b) => {
          // summarize contract: settings line first, then one line per item in order (rationale.md item 7).
          const [settings, ...lines] = summarizeBlock(b, lib);
          return (
            <li key={b.id} className="block">
              <div className="block-head">
                <strong>{b.title ?? kindLabel(b.kind)}</strong>
                <span className="kind">{kindLabel(b.kind)}</span>
              </div>
              <p className="small muted">{settings}</p>
              {b.note && <p className="small">{b.note}</p>}
              <ul className="items">
                {b.items.map((item, n) => (
                  <li key={item.id}>
                    <span className="ex-name">
                      <Link href={`/exercises/${encodeURIComponent(item.exercise)}`}>{lines[n] ?? exerciseLabel(lib, item.exercise)}</Link>{" "}
                      <ShortsLink name={lib.get(item.exercise)?.name ?? item.exercise} />
                    </span>
                    <Cue exercise={lib.get(item.exercise)} clamp />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
      {!archived && (
        <div className="archive-action">
          <ConfirmAction
            label="Archive workout"
            prompt={`Archive ${w.doc.name}? It disappears from Workouts and Drafts${usedBy.length > 0 ? `, and ${usedText} skip it until it is restored` : ""}. You can restore it from the archive.`}
            confirm="Archive"
            onConfirm={onArchive}
          />
        </div>
      )}
    </>
  );
}
