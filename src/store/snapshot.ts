/**
 * GET /api/snapshot -> library + published workouts, held in a signal. Docs go through readDoc (upcast + validate),
 * the one way stored JSON becomes a WorkoutDoc. U4a keeps this in memory only; IndexedDB caching is U4b.
 */
import { type Exercise, type Library, libraryOf } from "../../shared/exercise";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { readDoc } from "../../shared/workout/upcast";
import { api } from "../lib/api";
import { signal } from "../lib/signal";

/** `hasDraft`: someone is editing it; the run list still plays this published doc until they publish. */
export type PublishedWorkout = { id: string; revisionId: number; doc: WorkoutDoc; publishedAt: string; hasDraft: boolean };

export type Snapshot = { user: string; library: Library; workouts: PublishedWorkout[] };

type Wire = {
  user: string;
  exercises: Exercise[];
  workouts: { id: string; archivedAt: string | null; published: { revisionId: number; doc: unknown; publishedAt: string } | null; draft: unknown | null }[];
};

export type SnapshotState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Snapshot };

export const snapshot = signal<SnapshotState>({ status: "loading" });

export async function loadSnapshot(): Promise<void> {
  try {
    const { body } = await api<Wire>("/snapshot");
    const workouts = body.workouts
      .filter((w) => w.published !== null && w.archivedAt === null)
      .map((w) => ({ id: w.id, revisionId: w.published!.revisionId, doc: readDoc(w.published!.doc), publishedAt: w.published!.publishedAt, hasDraft: w.draft !== null }))
      .sort((a, b) => a.doc.name.localeCompare(b.doc.name));
    snapshot.set({ status: "ready", data: { user: body.user, library: libraryOf(body.exercises), workouts } });
  } catch (e) {
    snapshot.set({ status: "error", message: e instanceof Error ? e.message : String(e) });
  }
}
