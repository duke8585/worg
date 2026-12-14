/**
 * The builder's send discipline as a pure reducer, so it is testable without React or fetch (useWorkoutDraft drives it).
 *
 *   confirmed view --(inflight ops)--> server
 *   doc = applyOps(confirmed doc, [...inflight, ...buffer])   (optimistic, what the user sees)
 *
 * - One request in flight per workout. Ops dispatched meanwhile wait in `buffer` and go out as the next batch with the
 *   version the previous response returned, so the builder never conflicts with itself.
 * - A local applyOps failure is a builder bug or a stale UI: the op is dropped with a notice and never sent.
 * - A real conflict (someone else or Claude wrote): local state becomes the server's `current`, unsent ops are dropped,
 *   and the notice names who wrote (decisions.md: reject and reload, no merge UI).
 * - A rejected or failed request reverts to the confirmed doc and drops every unsent edit too (replaying them on the
 *   rolled-back doc could hit the wrong block); the notice says how many changes were lost.
 * - A save answered with a version beyond expected + 1 means another writer got in between: handled as a conflict.
 * - Publish / discard / archive / restore lock the machine: no new edits, the queued ones flush, and the action only runs if every
 *   save since the lock succeeded as ours (`lock.outcome`).
 * - A batch carries at most MAX_BATCH_OPS ops (the API limit), never splitting one dispatched group.
 */
import type { Library } from "../../shared/exercise";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { applyOps, type EditOp } from "../../shared/workout/ops";
import { editableDoc, lastWriter, type WorkoutView } from "./view";

export type Notice =
  | { kind: "conflict"; by: string }
  /** The server refused a batch (422) or the builder produced an op that does not apply locally. `lost`: changes dropped. */
  | { kind: "rejected"; message: string; lost: number }
  /** Network or server error: the changes were undone. */
  | { kind: "failed"; message: string; lost: number };

export type WholeAction = "publish" | "discard" | "archive" | "restore";
/** While set, edits are refused. `outcome` turns from "ok" to the first save failure seen after locking. */
export type Lock = { action: WholeAction; outcome: "ok" | Notice["kind"] };

/** One dispatch: its ops stay together in one batch (all-or-nothing, as the user made them). */
type Group = EditOp[];

export type Machine = {
  view: WorkoutView;
  inflight: { expectedVersion: number; groups: Group[] } | null;
  buffer: Group[];
  doc: WorkoutDoc;
  notice: Notice | null;
  lock: Lock | null;
};

export type DraftEvent =
  | { type: "dispatch"; ops: readonly EditOp[] }
  /** The in-flight batch succeeded. */
  | { type: "saved"; view: WorkoutView }
  | { type: "conflict"; current: WorkoutView }
  | { type: "rejected"; message: string }
  | { type: "failed"; message: string }
  | { type: "lock"; action: WholeAction }
  | { type: "unlock" }
  /** The locked whole-workout write (publish, discard, archive, restore) succeeded. Unlocks. */
  | { type: "replaced"; view: WorkoutView }
  | { type: "dismiss" };

export type Batch = { expectedVersion: number; ops: EditOp[] };
export type SaveStatus = "saving" | "saved" | "conflict" | "error";

/** POST /api/workouts/:id/ops accepts at most 50 ops (worker/app.ts). */
export const MAX_BATCH_OPS = 50;

export const initMachine = (view: WorkoutView): Machine => ({ view, inflight: null, buffer: [], doc: editableDoc(view), notice: null, lock: null });

/**
 * What goes over the wire is JSON, so the local copy is normalized the same way first (an `undefined` field would
 * be applied locally but dropped on the wire, and the two docs would differ).
 */
const asSent = (ops: readonly EditOp[]): EditOp[] => JSON.parse(JSON.stringify(ops)) as EditOp[];

const pendingGroups = (m: Machine): number => (m.inflight?.groups.length ?? 0) + m.buffer.length;
const withOutcome = (lock: Lock | null, outcome: Notice["kind"]): Lock | null => (lock && lock.outcome === "ok" ? { ...lock, outcome } : lock);

/** Server state wins and every unsent edit is dropped. */
function reload(m: Machine, view: WorkoutView, notice: Notice): Machine {
  return { view, inflight: null, buffer: [], doc: editableDoc(view), notice, lock: withOutcome(m.lock, notice.kind) };
}

export function reduce(m: Machine, e: DraftEvent, lib: Library): Machine {
  switch (e.type) {
    case "dispatch": {
      if (e.ops.length === 0 || m.lock) return m;
      const ops = asSent(e.ops);
      const r = applyOps(m.doc, ops, lib);
      if (!r.ok) return { ...m, notice: { kind: "rejected", message: r.error.message, lost: 1 } };
      // A fresh edit means the user has seen the last notice (and, after a conflict, works on the reloaded doc).
      return { ...m, buffer: [...m.buffer, ops], doc: r.doc, notice: null };
    }
    case "saved": {
      const expected = m.inflight?.expectedVersion ?? m.view.version;
      // A no-op batch keeps the version; one write of ours adds 1. More means someone else wrote in between.
      if (e.view.version > expected + 1) return reload(m, e.view, { kind: "conflict", by: lastWriter(e.view) });
      // The server ran the same ops on the same base, so only the buffer needs replaying.
      const base = editableDoc(e.view);
      const replay = applyOps(base, m.buffer.flat(), lib);
      if (replay.ok) return { ...m, view: e.view, inflight: null, doc: replay.doc };
      return reload(m, e.view, { kind: "rejected", message: replay.error.message, lost: m.buffer.length });
    }
    case "conflict":
      return reload(m, e.current, { kind: "conflict", by: lastWriter(e.current) });
    case "rejected":
    case "failed":
      // No targeted rebasing: the rolled-back doc may no longer have what the queued edits refer to.
      return reload(m, m.view, { kind: e.type, message: e.message, lost: pendingGroups(m) });
    case "lock":
      return m.lock ? m : { ...m, lock: { action: e.action, outcome: "ok" } };
    case "unlock":
      return { ...m, lock: null };
    case "replaced":
      return { ...m, view: e.view, inflight: null, buffer: [], doc: editableDoc(e.view), notice: null, lock: null };
    case "dismiss":
      return { ...m, notice: null };
  }
}

/** Start the next request if none is in flight: whole groups from the buffer, up to MAX_BATCH_OPS ops. */
export function takeBatch(m: Machine): { machine: Machine; batch: Batch | null } {
  if (m.inflight !== null || m.buffer.length === 0) return { machine: m, batch: null };
  let n = 0;
  let size = 0;
  while (n < m.buffer.length && (n === 0 || size + m.buffer[n]!.length <= MAX_BATCH_OPS)) size += m.buffer[n++]!.length;
  const groups = m.buffer.slice(0, n);
  const expectedVersion = m.view.version;
  return { machine: { ...m, inflight: { expectedVersion, groups }, buffer: m.buffer.slice(n) }, batch: { expectedVersion, ops: groups.flat() } };
}

export const isIdle = (m: Machine): boolean => m.inflight === null && m.buffer.length === 0;

export const saveStatus = (m: Machine): SaveStatus => statusOf(!isIdle(m), m.notice);

/** Saving while anything is unconfirmed; else what the notice says (a rejected op leaves the rest saved). The program editor uses it too. */
export function statusOf(busy: boolean, notice: Notice | null): SaveStatus {
  if (busy) return "saving";
  if (notice?.kind === "conflict") return "conflict";
  if (notice?.kind === "failed") return "error";
  return "saved";
}
