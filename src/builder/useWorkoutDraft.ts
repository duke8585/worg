/**
 * Builder state for one workout. Applies ops locally at once (applyOps, same function the Worker
 * runs) so drag-and-drop feels instant, and ships them to POST /api/workouts/:id/ops.
 *
 * Send discipline: one request in flight per workout. Ops dispatched meanwhile are buffered and
 * sent as the next batch with the version the previous response returned, so the builder never
 * conflicts with itself. A real conflict (someone else, or Claude, edited) -> replace local state
 * with `current` from the response and show "Updated by <who>, your last change was not saved"
 * (decisions.md: reject + reload, no merge UI).
 *
 * Editing assumes connectivity (decisions.md): offline, dispatch is disabled and the builder shows read-only.
 */
import type { Library } from "../../shared/exercise";
import type { WorkoutDoc } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";

export type DraftState =
  | { status: "loading" }
  | { status: "ready"; doc: WorkoutDoc; version: number; pending: number; isDraft: boolean }
  | { status: "conflict"; doc: WorkoutDoc; version: number; by: string }
  | { status: "error"; message: string };

export function useWorkoutDraft(workoutId: string, lib: Library): {
  state: DraftState;
  dispatch: (ops: EditOp[]) => void;
  publish: () => Promise<void>;
  discard: () => Promise<void>;
} {
  // TODO: optimistic = applyOps(confirmedDoc, [...inflight, ...buffered], lib); on server ok: confirmedDoc = res.view.draft.doc
  //   Local applyOps failing = a builder bug or stale UI; drop the op and toast, never send it.
  throw new Error("not implemented");
}
