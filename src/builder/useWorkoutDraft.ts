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
import { type DraftEvent, initMachine, isIdle, type Machine, type Notice, reduce, type SaveStatus, saveStatus, takeBatch } from "./draftMachine";
import { type WorkoutView, workoutApi, type WriteOutcome } from "./workoutApi";

export type DraftState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; doc: WorkoutDoc; view: WorkoutView; save: SaveStatus; notice: Notice | null; isDraft: boolean };

/** What publish / discard / restore report back to the page. */
export type WriteResult = { ok: true; view: WorkoutView } | { ok: false; message: string; problems?: DocProblem[] };

export function useWorkoutDraft(
  workoutId: string,
  lib: Library,
): {
  state: DraftState;
  dispatch: (ops: EditOp[]) => void;
  publish: () => Promise<WriteResult>;
  discard: () => Promise<WriteResult>;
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
      const next = takeBatch(reduce(machine.current, e, libRef.current));
      machine.current = next.machine;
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

  const whole = async (call: (version: number) => Promise<WriteOutcome>): Promise<WriteResult> => {
    await idle();
    if (!machine.current) return { ok: false, message: "not loaded" };
    const r = await call(machine.current.view.version);
    if (r.ok) {
      apply({ type: "replaced", view: r.view });
      return { ok: true, view: r.view };
    }
    if (r.reason === "conflict") {
      apply({ type: "conflict", current: r.current });
      return { ok: false, message: "This workout changed meanwhile. Check the reloaded version and try again." };
    }
    if (r.reason === "not_publishable") return { ok: false, message: "Not ready to publish", problems: r.problems };
    return { ok: false, message: r.message };
  };

  const m = machine.current;
  const state: DraftState = m
    ? { status: "ready", doc: m.doc, view: m.view, save: saveStatus(m), notice: m.notice, isDraft: m.view.draft !== null || !isIdle(m) }
    : loadError !== null
      ? { status: "error", message: loadError }
      : { status: "loading" };

  return {
    state,
    dispatch,
    publish: () => whole((v) => workoutApi.publish(workoutId, v)),
    discard: () => whole((v) => workoutApi.discard(workoutId, v)),
    restore: () => whole((v) => workoutApi.unarchive(workoutId, v)),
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
    case "failed":
      return { type: "failed", message: r.reason === "failed" ? r.message : "not publishable" };
  }
}
