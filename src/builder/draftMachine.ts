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
 * - A rejected or failed request reverts to the confirmed doc and replays the buffer on top of it.
 */
import type { Library } from "../../shared/exercise";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { applyOps, type EditOp } from "../../shared/workout/ops";
import { editableDoc, lastWriter, type WorkoutView } from "./view";

export type Notice =
  | { kind: "conflict"; by: string }
  /** The server refused a batch (422) or the builder produced an op that does not apply locally. */
  | { kind: "rejected"; message: string }
  /** Network or server error: the change was undone. */
  | { kind: "failed"; message: string };

export type Machine = {
  view: WorkoutView;
  inflight: EditOp[] | null;
  buffer: EditOp[];
  doc: WorkoutDoc;
  notice: Notice | null;
};

export type DraftEvent =
  | { type: "dispatch"; ops: readonly EditOp[] }
  /** The in-flight batch succeeded. */
  | { type: "saved"; view: WorkoutView }
  | { type: "conflict"; current: WorkoutView }
  | { type: "rejected"; message: string }
  | { type: "failed"; message: string }
  /** A whole-workout write outside the op stream (publish, discard, restore). Only sent while idle. */
  | { type: "replaced"; view: WorkoutView }
  | { type: "dismiss" };

export type Batch = { expectedVersion: number; ops: EditOp[] };
export type SaveStatus = "saving" | "saved" | "conflict" | "error";

export const initMachine = (view: WorkoutView): Machine => ({ view, inflight: null, buffer: [], doc: editableDoc(view), notice: null });

/**
 * What goes over the wire is JSON, so the local copy is normalized the same way first (an `undefined` field would
 * be applied locally but dropped on the wire, and the two docs would differ).
 */
const asSent = (ops: readonly EditOp[]): EditOp[] => JSON.parse(JSON.stringify(ops)) as EditOp[];

/** Replay unsent ops on a new base. If they no longer apply, they are dropped with a notice. */
function rebase(m: Machine, view: WorkoutView, lib: Library, notice: Notice | null): Machine {
  const base = editableDoc(view);
  const pending = [...(m.inflight ?? []), ...m.buffer];
  if (pending.length === 0) return { view, inflight: null, buffer: [], doc: base, notice };
  const r = applyOps(base, pending, lib);
  if (r.ok) return { view, inflight: null, buffer: pending, doc: r.doc, notice };
  return { view, inflight: null, buffer: [], doc: base, notice: notice ?? { kind: "rejected", message: r.error.message } };
}

export function reduce(m: Machine, e: DraftEvent, lib: Library): Machine {
  switch (e.type) {
    case "dispatch": {
      if (e.ops.length === 0) return m;
      const ops = asSent(e.ops);
      const r = applyOps(m.doc, ops, lib);
      if (!r.ok) return { ...m, notice: { kind: "rejected", message: r.error.message } };
      // A fresh edit means the user has seen the last notice (and, after a conflict, works on the reloaded doc).
      return { ...m, buffer: [...m.buffer, ...ops], doc: r.doc, notice: null };
    }
    case "saved":
      // The server ran the same ops on the same base, so only the buffer needs replaying.
      return rebase({ ...m, inflight: null }, e.view, lib, m.notice);
    case "conflict":
      return { view: e.current, inflight: null, buffer: [], doc: editableDoc(e.current), notice: { kind: "conflict", by: lastWriter(e.current) } };
    case "rejected":
      return rebase({ ...m, inflight: null }, m.view, lib, { kind: "rejected", message: e.message });
    case "failed":
      return rebase({ ...m, inflight: null }, m.view, lib, { kind: "failed", message: e.message });
    case "replaced":
      return rebase(m, e.view, lib, null);
    case "dismiss":
      return { ...m, notice: null };
  }
}

/** Start the next request if none is in flight: the whole buffer becomes one batch at the confirmed version. */
export function takeBatch(m: Machine): { machine: Machine; batch: Batch | null } {
  if (m.inflight !== null || m.buffer.length === 0) return { machine: m, batch: null };
  return { machine: { ...m, inflight: m.buffer, buffer: [] }, batch: { expectedVersion: m.view.version, ops: m.buffer } };
}

export const isIdle = (m: Machine): boolean => m.inflight === null && m.buffer.length === 0;

export function saveStatus(m: Machine): SaveStatus {
  if (!isIdle(m)) return "saving";
  if (m.notice?.kind === "conflict") return "conflict";
  if (m.notice?.kind === "failed") return "error";
  return "saved";
}
