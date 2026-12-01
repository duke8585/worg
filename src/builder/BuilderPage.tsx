/**
 * The visual builder for one workout's draft. Every interaction is an EditOp from shared/workout/ops.ts, applied
 * locally at once and sent by useWorkoutDraft; publish problems and the duration are derived live from the same doc.
 */
import { useCallback, useMemo, useState } from "react";
import type { ExerciseId } from "../../shared/exercise";
import type { BlockId, ItemId } from "../../shared/kinds/kind";
import { type Block, PALETTE } from "../../shared/kinds/registry";
import { estimateSeconds } from "../../shared/workout/derive";
import { checkPublishable, type DocProblem, exerciseIds } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";
import { Link, navigate } from "../lib/router";
import { ConfirmAction } from "../components/ConfirmAction";
import { loadSnapshot, type Snapshot } from "../store/snapshot";
import { BlockCard, blockName } from "./BlockCard";
import { useSortDrag } from "./drag";
import { FillSheet, type FillMode } from "./FillSheet";
import { TextField } from "./fields";
import { Picker } from "./Picker";
import { useWorkoutDraft } from "./useWorkoutDraft";

type SheetState = { type: "add"; blockId: BlockId } | { type: "swap"; itemId: ItemId } | { type: "fill"; blockId: BlockId; mode: FillMode } | null;

const minutes = (s: number | null): string => (s === null ? "No fixed length" : `About ${Math.max(1, Math.round(s / 60))} min`);

export function BuilderPage({ id, data }: { id: string; data: Snapshot }) {
  const lib = data.library;
  const { state, dispatch, publish, discard, archive, restore, dismiss } = useWorkoutDraft(id, lib);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [palette, setPalette] = useState(false);
  const [busy, setBusy] = useState<"publish" | "discard" | "archive" | null>(null);
  const [writeError, setWriteError] = useState<{ message: string; problems?: DocProblem[] } | null>(null);

  const doc = state.status === "ready" ? state.doc : null;
  const onBlockDrop = useCallback(
    (blockId: string, _list: string, to: number) => {
      if (!doc || doc.blocks.findIndex((b) => b.id === blockId) === to) return;
      dispatch([{ op: "moveBlock", blockId: blockId as BlockId, to }]);
    },
    [doc, dispatch],
  );
  const onItemDrop = useCallback(
    (itemId: string, toBlockId: string, at: number) => {
      if (!doc) return;
      const from = doc.blocks.find((b) => b.items.some((i) => i.id === itemId));
      if (from?.id === toBlockId && from.items.findIndex((i) => i.id === itemId) === at) return;
      const to = doc.blocks.find((b) => b.id === toBlockId);
      if (to && to.id !== from?.id && to.items.length >= 20) return;
      dispatch([{ op: "moveItem", itemId: itemId as ItemId, toBlockId: toBlockId as BlockId, at }]);
    },
    [doc, dispatch],
  );
  const blockSort = useSortDrag("blocks", onBlockDrop);
  const itemSort = useSortDrag("items", onItemDrop);

  const derived = useMemo(() => {
    if (!doc) return null;
    const check = checkPublishable(doc, lib);
    const problems = check.ok ? [] : check.problems;
    return { problems, seconds: estimateSeconds(doc, lib), inWorkout: new Set(exerciseIds(doc)), exercises: doc.blocks.reduce((n, b) => n + b.items.length, 0) };
  }, [doc, lib]);

  if (state.status === "loading") return <p className="muted">Loading...</p>;
  if (state.status === "error")
    return (
      <p className="error">
        Could not open this workout: {state.message}. <Link href="/drafts">Drafts</Link>
      </p>
    );
  const { view, save, notice, isDraft, locked } = state;
  const d = state.doc;
  const { problems, seconds, inWorkout, exercises } = derived!;
  const published = view.published !== null;
  const archived = view.archivedAt !== null;
  const blockProblems = (b: Block): string[] => problems.filter((p) => p.blockId === b.id).map((p) => p.message);
  const blockOf = (blockId: BlockId): Block | undefined => d.blocks.find((b) => b.id === blockId);
  const canPublish = isDraft && problems.length === 0 && !archived && busy === null && !locked;
  const publishHint = archived
    ? "Restore the workout to publish it"
    : !isDraft
      ? "No changes since the last publish"
      : problems.length > 0
        ? `Fix ${problems.length} ${problems.length === 1 ? "problem" : "problems"} to publish`
        : save === "saving"
          ? "Saving..."
          : published
            ? "Ready, replaces the live version"
            : "Ready to publish";

  const addBlock = (preset: string): void => {
    dispatch([{ op: "addBlock", block: { preset } }]);
    setPalette(false);
  };

  const onPublish = async (): Promise<void> => {
    setBusy("publish");
    setWriteError(null);
    const r = await publish();
    if (r.ok) {
      await loadSnapshot();
      navigate(`/workouts/${encodeURIComponent(id)}`);
      return;
    }
    setBusy(null);
    setWriteError(r);
  };

  const onDiscard = async (): Promise<void> => {
    setBusy("discard");
    setWriteError(null);
    const r = await discard();
    if (r.ok) {
      await loadSnapshot();
      navigate(published ? `/workouts/${encodeURIComponent(id)}` : "/drafts");
      return;
    }
    setBusy(null);
    setWriteError(r);
  };

  /** Stays on the page: the archived notice shows, with Restore right there. */
  const onArchive = async (): Promise<void> => {
    setBusy("archive");
    setWriteError(null);
    const r = await archive();
    setBusy(null);
    if (r.ok) await loadSnapshot();
    else setWriteError(r);
  };

  const picking = sheet?.type === "add" ? blockOf(sheet.blockId) : undefined;
  const filling = sheet?.type === "fill" ? blockOf(sheet.blockId) : undefined;

  return (
    <div className="builder">
      <div className="builder-top">
        <Link href="/drafts" className="small">
          ← Drafts
        </Link>
        <span className="builder-top-end">
          <Link href="/help" className="button help-btn" aria-label="Block types help" title="Block types">
            ?
          </Link>
          <SavePill status={save} />
        </span>
      </div>

      {notice && (
        <div className={`notice ${notice.kind}`} role={notice.kind === "conflict" ? "alert" : "status"}>
          <p>
            {notice.kind === "conflict" ? (
              <>
                <strong>Updated by {notice.by}.</strong> This is the latest version; check that your last change is still in it.
              </>
            ) : notice.kind === "failed" ? (
              <>
                <strong>Not saved.</strong> {notice.message}. {lostText(notice.lost)}
              </>
            ) : (
              <>
                <strong>Change not applied.</strong> {notice.message} {lostText(notice.lost)}
              </>
            )}
          </p>
          <button type="button" className="ghost icon" aria-label="Dismiss" onClick={dismiss}>
            ×
          </button>
        </div>
      )}
      {archived && (
        <div className="notice archived" role="status">
          <p>
            <strong>Archived.</strong> This workout is hidden from the lists.
          </p>
          <button
            type="button"
            disabled={locked}
            onClick={() => {
              setWriteError(null);
              void restore().then((r) => (r.ok ? loadSnapshot() : setWriteError(r)));
            }}
          >
            Restore
          </button>
        </div>
      )}

      {/* Editing is off while publish / discard / archive / restore runs (draftMachine lock). */}
      <fieldset className="edit-area" disabled={locked}>
      <section className="meta">
        <p className="eyebrow">{published ? (isDraft ? "Editing a published workout" : "Published workout") : "New workout, not published yet"}</p>
        <TextField label="Name" hideLabel value={d.name} required maxLength={80} className="name-input" onCommit={(name) => dispatch([{ op: "setMeta", name }])} />
        <details open={Boolean(d.focus || d.notes)}>
          <summary>Focus and notes</summary>
          <TextField label="Focus" value={d.focus ?? ""} placeholder="e.g. horizontal push, vertical pull" maxLength={120} onCommit={(focus) => dispatch([{ op: "setMeta", focus }])} />
          <TextField label="Notes" multiline value={d.notes ?? ""} placeholder="Anything to remember for this workout. Markdown works: [label](https://...), **bold**, - lists" maxLength={4000} onCommit={(notes) => dispatch([{ op: "setMeta", notes }])} />
        </details>
        {published && !isDraft && <p className="small muted">Edits go to a draft. The workouts list keeps the published version until you publish.</p>}
      </section>

      <ol className={`bblocks${blockSort.drag && blockSort.drag.index === d.blocks.length - 1 ? " drop-end" : ""}`} data-sort-list="blocks:all">
        {d.blocks.map((b, n) => (
          <BlockCard
            key={b.id}
            block={b}
            index={n}
            blocks={d.blocks}
            lib={lib}
            problems={blockProblems(b)}
            dispatch={dispatch}
            actions={{
              addExercises: (blk) => setSheet({ type: "add", blockId: blk.id }),
              swap: (itemId) => setSheet({ type: "swap", itemId }),
              fill: (blk, mode) => setSheet({ type: "fill", blockId: blk.id, mode }),
            }}
            blockDrag={blockSort.drag}
            blockHandle={blockSort.handleProps}
            itemDrag={itemSort.drag}
            itemHandle={itemSort.handleProps}
          />
        ))}
      </ol>

      {palette || d.blocks.length === 0 ? (
        <section className="palette" aria-label="Add a block">
          <div className="palette-head">
            <h2>Add a block</h2>
            {d.blocks.length > 0 && (
              <button type="button" className="ghost icon" aria-label="Close" onClick={() => setPalette(false)}>
                ×
              </button>
            )}
          </div>
          <div className="tiles">
            {PALETTE.map((p) => (
              <button key={p.preset} type="button" className="tile" onClick={() => addBlock(p.preset)} disabled={d.blocks.length >= 30}>
                <strong>{p.label}</strong>
                <span className="small muted">{p.blurb}</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <button type="button" className="add-block" onClick={() => setPalette(true)} disabled={d.blocks.length >= 30}>
          + Add block
        </button>
      )}

      </fieldset>

      <section className="summary" aria-label="Summary">
        <h2>Summary</h2>
        <p className="summary-line">
          <strong>{minutes(seconds)}</strong>
          <span className="muted">
            {" "}
            · {d.blocks.length} {d.blocks.length === 1 ? "block" : "blocks"} · {exercises} {exercises === 1 ? "exercise" : "exercises"}
          </span>
        </p>
        {seconds === null && d.blocks.length > 0 && <p className="small muted">Sets counted in reps and stopwatch blocks take as long as they take.</p>}
        {problems.length > 0 ? (
          <>
            <p className="small problems-head">Before publishing:</p>
            <ul className="problems">
              {problems.map((p) => {
                const n = p.blockId ? d.blocks.findIndex((b) => b.id === p.blockId) : -1;
                return <li key={`${p.blockId ?? ""}${p.message}`}>{n >= 0 ? `Block ${n + 1} (${blockName(d.blocks[n]!)}): ${p.message}` : p.message}</li>;
              })}
            </ul>
          </>
        ) : (
          d.blocks.length > 0 && <p className="small ok-line">Nothing to fix.</p>
        )}
        {writeError && (
          <div className="error small" role="alert">
            {writeError.message}
            {writeError.problems && (
              <ul>
                {writeError.problems.map((p) => (
                  <li key={p.message}>{p.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!archived && (
          <div className="discard">
            {(isDraft || !published) && (
              <ConfirmAction
                label="Discard draft"
                prompt={
                  published
                    ? "Discard your changes? The published version stays as it is."
                    : "Discard this workout? It was never published, so it is archived. You can restore it from Drafts."
                }
                confirm={published ? "Discard changes" : "Discard workout"}
                cancel="Keep editing"
                disabled={busy !== null}
                onConfirm={onDiscard}
              />
            )}
            {/* A never-published workout has no separate archive: discarding it archives it. */}
            {published && (
              <ConfirmAction
                label="Archive workout"
                prompt={`Archive ${d.name}? It disappears from Workouts and Drafts. You can restore it from the archive.`}
                confirm="Archive"
                disabled={busy !== null || locked}
                onConfirm={onArchive}
              />
            )}
          </div>
        )}
      </section>

      <div className="publish-bar">
        <div className="publish-text">
          <strong>{minutes(seconds)}</strong>
          <span className={`small ${problems.length > 0 && isDraft ? "warn" : "muted"}`}>{publishHint}</span>
        </div>
        <button type="button" className="primary" disabled={!canPublish} onClick={() => void onPublish()} title={publishHint}>
          {busy === "publish" ? "Publishing..." : "Publish"}
        </button>
      </div>

      {(sheet?.type === "add" && picking) || sheet?.type === "swap" ? (
        <Picker
          lib={lib}
          inWorkout={inWorkout}
          mode={
            sheet.type === "add"
              ? { type: "add", blockTitle: blockName(picking!), room: 20 - picking!.items.length }
              : { type: "swap", current: d.blocks.flatMap((b) => b.items).find((i) => i.id === sheet.itemId)?.exercise ?? ("" as ExerciseId) }
          }
          onClose={() => setSheet(null)}
          onPick={(ids) => {
            const op: EditOp =
              sheet.type === "add" ? { op: "addItems", blockId: sheet.blockId, exercises: ids } : { op: "replaceItem", itemId: sheet.itemId, exercise: ids[0]! };
            dispatch([op]);
            setSheet(null);
          }}
        />
      ) : null}
      {sheet?.type === "fill" && filling && (
        <FillSheet
          lib={lib}
          doc={d}
          blockId={filling.id}
          room={20 - filling.items.length}
          initial={sheet.mode}
          onClose={() => setSheet(null)}
          onFill={(op) => {
            dispatch([op]);
            setSheet(null);
          }}
        />
      )}
    </div>
  );
}

const lostText = (lost: number): string => (lost <= 1 ? "That change was undone." : `${lost} changes were undone.`);

function SavePill({ status }: { status: "saving" | "saved" | "conflict" | "error" }) {
  const text = { saving: "Saving...", saved: "Saved", conflict: "Reloaded", error: "Not saved" }[status];
  return (
    <span className={`save-pill ${status}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {text}
    </span>
  );
}
