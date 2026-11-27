/**
 * The workout endpoints the builder and the drafts list use (worker/app.ts). Every doc that arrives goes through
 * readDoc, the one way stored JSON becomes a WorkoutDoc; errors keep their HTTP shape so the draft machine can tell a
 * conflict (409, with `current`) from a rejected op (422 invalid_op) and a failed publish (422 not_publishable).
 */
import type { DocProblem, WorkoutDocInput } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";
import { ApiError, api } from "../lib/api";
import { readView, type WireView, type WorkoutView } from "./view";

export type { WorkoutView } from "./view";

/** A write's outcome, with the failure shapes of app.ts `written` kept apart. */
export type WriteOutcome =
  | { ok: true; view: WorkoutView }
  | { ok: false; reason: "conflict"; current: WorkoutView }
  | { ok: false; reason: "invalid_op"; opIndex: number; message: string }
  | { ok: false; reason: "not_publishable"; problems: DocProblem[] }
  | { ok: false; reason: "failed"; message: string };

async function write(path: string, json: unknown): Promise<WriteOutcome> {
  try {
    const { body } = await api<{ workout: WireView }>(path, { method: "POST", json });
    return { ok: true, view: readView(body.workout) };
  } catch (e) {
    if (e instanceof ApiError) {
      const b = (e.body ?? {}) as { error?: string; current?: WireView; opIndex?: number; message?: string; problems?: DocProblem[] };
      if (e.status === 409 && b.error === "conflict" && b.current) return { ok: false, reason: "conflict", current: readView(b.current) };
      if (e.status === 422 && b.error === "invalid_op") return { ok: false, reason: "invalid_op", opIndex: b.opIndex ?? 0, message: b.message ?? "invalid edit" };
      if (e.status === 422 && b.error === "not_publishable") return { ok: false, reason: "not_publishable", problems: b.problems ?? [] };
    }
    return { ok: false, reason: "failed", message: e instanceof Error ? e.message : String(e) };
  }
}

export const workoutApi = {
  get: async (id: string): Promise<WorkoutView> => readView((await api<WireView>(`/workouts/${encodeURIComponent(id)}`)).body),
  /** Household drafts: never-published workouts and published ones with pending changes. */
  drafts: async (opts: { includeArchived?: boolean } = {}): Promise<WorkoutView[]> =>
    (await api<WireView[]>(`/workouts?layer=draft${opts.includeArchived ? "&include_archived=true" : ""}`)).body.map(readView),
  create: (workout: WorkoutDocInput) => write("/workouts", { workout }),
  ops: (id: string, expectedVersion: number, ops: readonly EditOp[]) => write(`/workouts/${encodeURIComponent(id)}/ops`, { expectedVersion, ops }),
  publish: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/publish`, { expectedVersion }),
  discard: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/discard`, { expectedVersion }),
  unarchive: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/unarchive`, { expectedVersion }),
};
