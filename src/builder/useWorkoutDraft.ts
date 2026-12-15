/**
 * Builder state for one workout. Applies ops locally at once (applyOps, same function the Worker
 * runs) so drag-and-drop feels instant, and ships them to POST /api/workouts/:id/ops.
 *
 * Send discipline (draftMachine.ts, a pure reducer with its own tests): one request in flight per workout. Ops
 * dispatched meanwhile are buffered and sent as the next batch with the version the previous response returned, so
 * the builder never conflicts with itself. A real conflict (someone else, or Claude, edited) -> replace local state
 * with `current` from the response and show "Updated by <who>" (decisions.md: reject + reload, no merge UI).
 *
 * Editing assumes connectivity (decisions.md): a failed request undoes the change and says so.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { Library } from "../../shared/exercise";
import type { DocProblem, WorkoutDoc } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";
import { setWorkout } from "../store/snapshot";
import type { Notice, SaveStatus } from "../components/SaveStatus";
import { type DraftEvent, initMachine, isIdle, type Machine, reduce, saveStatus, takeBatch, type WholeAction } from "./draftMachine";
import { type WorkoutView, workoutApi, type WriteOutcome } from "./workoutApi";

export type DraftState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; doc: WorkoutDoc; view: WorkoutView; save: SaveStatus; notice: Notice | null; isDraft: boolean; /** publish/discard/archive/restore running: editing is off */ locked: boolean };

/** What publish / discard / archive / restore report back to the page. */
export type WriteResult = { ok: true; view: WorkoutView } | { ok: false; message: string; problems?: DocProblem[]; newer?: boolean };

export function useWorkoutDraft(
  workoutId: string,
  lib: Library,
): {
  state: DraftState;
  dispatch: (ops: EditOp[]) => void;
  publish: () => Promise<WriteResult>;
  discard: () => Promise<WriteResult>;
  archive: () => Promise<WriteResult>;
  restore: () => Promise<WriteResult>;
  dismiss: () => void;
} {
  const machine = useRef<Machine | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [, render] = useReducer((n: number) => n + 1, 0);
  const waiters = useRef<(() => void)[]>([]);
  const libRef = useRef(lib);
  libRef.current = lib;

  const apply = useCallback(
    (e: DraftEvent): void => {
      if (!machine.current) return;
      const before = machine.current.view;
      const next = takeBatch(reduce(machine.current, e, libRef.current));
      machine.current = next.machine;
      // The run list follows every confirmed server view as a whole row (draft flag, version AND published revision: a
      // conflict's current row may carry a newer revision too). setWorkout never moves a workout back.
      const after = next.machine.view;
      if (after !== before) setWorkout(after);
      if (next.batch) {
        const { expectedVersion, ops } = next.batch;
        void workoutApi.ops(workoutId, expectedVersion, ops).then((r) => apply(outcomeEvent(r)));
      }
      if (isIdle(machine.current)) for (const resolve of waiters.current.splice(0)) resolve();
      render();
    },
    [workoutId],
  );

  useEffect(() => {
    let live = true;
    machine.current = null;
    workoutApi.get(workoutId).then(
      (view) => {
        if (!live) return;
        machine.current = initMachine(view);
        render();
      },
      (e: unknown) => live && setLoadError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [workoutId]);

  const dispatch = useCallback((ops: EditOp[]) => apply({ type: "dispatch", ops }), [apply]);

  /** Resolves once every dispatched op is confirmed (or dropped), so a whole-workout write sees the latest version. */
  const idle = (): Promise<void> => (machine.current && !isIdle(machine.current) ? new Promise((resolve) => waiters.current.push(resolve)) : Promise.resolve());

  /**
   * Publish / discard / archive / restore. Locks editing first, lets the queued edits flush, and runs only if every save since the
   * lock succeeded as ours: after a conflict or a failed save the server holds something else than what the user saw.
   */
  const whole = async (action: WholeAction, call: (version: number) => Promise<WriteOutcome>): Promise<WriteResult> => {
    if (!machine.current) return { ok: false, message: "Not loaded yet" };
    if (machine.current.lock) return { ok: false, message: "Another action is still running" };
    apply({ type: "lock", action });
    await idle();
    const m = machine.current;
    if (!m) return { ok: false, message: "Not loaded yet" };
    if (m.lock?.outcome !== "ok") {
      apply({ type: "unlock" });
      const what = { publish: "Not published", discard: "Not discarded", archive: "Not archived", restore: "Not restored" }[action];
      return {
        ok: false,
        message: m.lock?.outcome === "conflict" ? `${what}: someone else changed this workout. Check the reloaded version and try again.` : `${what}: your last changes could not be saved.`,
      };
    }
    const r = await call(m.view.version);
    if (r.ok) {
      apply({ type: "replaced", view: r.view });
      return { ok: true, view: r.view };
    }
    if (r.reason === "conflict") apply({ type: "conflict", current: r.current });
    apply({ type: "unlock" });
    if (r.reason === "conflict") return { ok: false, message: "This workout changed meanwhile. Check the reloaded version and try again." };
    if (r.reason === "not_publishable") return { ok: false, message: "Not ready to publish", problems: r.problems };
    return { ok: false, message: r.message, newer: r.reason === "failed" && r.newer };
  };

  const m = machine.current;
  const state: DraftState = m
    ? { status: "ready", doc: m.doc, view: m.view, save: saveStatus(m), notice: m.notice, isDraft: m.view.draft !== null || !isIdle(m), locked: m.lock !== null }
    : loadError !== null
      ? { status: "error", message: loadError }
      : { status: "loading" };

  return {
    state,
    dispatch,
    publish: () => whole("publish", (v) => workoutApi.publish(workoutId, v)),
    discard: () => whole("discard", (v) => workoutApi.discard(workoutId, v)),
    archive: () => whole("archive", (v) => workoutApi.archive(workoutId, v)),
    restore: () => whole("restore", (v) => workoutApi.unarchive(workoutId, v)),
    dismiss: () => apply({ type: "dismiss" }),
  };
}

function outcomeEvent(r: WriteOutcome): DraftEvent {
  if (r.ok) return { type: "saved", view: r.view };
  switch (r.reason) {
    case "conflict":
      return { type: "conflict", current: r.current };
    case "invalid_op":
      return { type: "rejected", message: r.message };
    case "not_publishable":
      return { type: "failed", message: "not publishable" };
    case "failed":
      return { type: "failed", message: r.message, newer: r.newer };
  }
}
