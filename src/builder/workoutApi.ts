/**
 * The workout endpoints the builder, the drafts list and the workout pages use (worker/app.ts). Every doc that arrives goes through
 * readDoc, the one way stored JSON becomes a WorkoutDoc; errors keep their HTTP shape so the draft machine can tell a
 * conflict (409, with `current`) from a rejected op (422 invalid_op) and a failed publish (422 not_publishable).
 */
import type { DocProblem, WorkoutDocInput } from "../../shared/workout/doc";
import type { EditOp } from "../../shared/workout/ops";
import { api, postWrite, type WriteFailure } from "../lib/api";
import { readView, type WireView, type WorkoutView } from "./view";

export type { WorkoutView } from "./view";

/** A write's outcome, with the failure shapes of app.ts `written` kept apart. */
export type WriteOutcome = { ok: true; view: WorkoutView } | WriteFailure<WorkoutView> | { ok: false; reason: "not_publishable"; problems: DocProblem[] };

const write = (path: string, json: unknown): Promise<WriteOutcome> =>
  postWrite(path, json, {
    ok: (body) => ({ ok: true as const, view: readView((body as { workout: WireView }).workout) }),
    current: (wire) => readView(wire as WireView),
    other: (status, b) => (status === 422 && b.error === "not_publishable" ? { ok: false as const, reason: "not_publishable" as const, problems: (b.problems as DocProblem[]) ?? [] } : null),
  });

export const workoutApi = {
  get: async (id: string): Promise<WorkoutView> => readView((await api<WireView>(`/workouts/${encodeURIComponent(id)}`)).body),
  /** Household drafts: never-published workouts and published ones with pending changes. */
  drafts: async (opts: { includeArchived?: boolean } = {}): Promise<WorkoutView[]> =>
    (await api<WireView[]>(`/workouts?layer=draft${opts.includeArchived ? "&include_archived=true" : ""}`)).body.map(readView),
  /** Archived workouts, published or not: each once, whichever layers it has. */
  archived: async (): Promise<WorkoutView[]> => {
    const [published, drafts] = await Promise.all(["published", "draft"].map((layer) => api<WireView[]>(`/workouts?layer=${layer}&include_archived=true`)));
    const byId = new Map([...published!.body, ...drafts!.body].map((w) => [w.id, w]));
    return [...byId.values()].filter((w) => w.archivedAt !== null).map(readView);
  },
  create: (workout: WorkoutDocInput) => write("/workouts", { workout }),
  ops: (id: string, expectedVersion: number, ops: readonly EditOp[]) => write(`/workouts/${encodeURIComponent(id)}/ops`, { expectedVersion, ops }),
  publish: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/publish`, { expectedVersion }),
  discard: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/discard`, { expectedVersion }),
  archive: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/archive`, { expectedVersion }),
  unarchive: (id: string, expectedVersion: number) => write(`/workouts/${encodeURIComponent(id)}/unarchive`, { expectedVersion }),
};
