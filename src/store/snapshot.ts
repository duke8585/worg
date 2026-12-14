/**
 * GET /api/snapshot -> library + published workouts + programs and my runs, held in a signal. Docs go through readDoc /
 * readProgramDoc (upcast + validate), the one way stored JSON becomes a doc. U4a keeps this in memory only; IndexedDB
 * caching is U4b.
 */
import { type Exercise, type ExerciseId, type Library, libraryOf } from "../../shared/exercise";
import { type ProgramDoc, readProgramDoc } from "../../shared/program/doc";
import { type Availability, type BoardEntry, mergeRuns, type ProgramRun, whatsNext, type Workouts } from "../../shared/program/progress";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { readDoc } from "../../shared/workout/upcast";
import { api } from "../lib/api";
import { signal } from "../lib/signal";

/**
 * `hasDraft`: someone is editing it; the run list still plays this published doc until they publish.
 * `version`: the row's concurrency token, the expectedVersion for archive.
 */
export type PublishedWorkout = { id: string; version: number; revisionId: number; doc: WorkoutDoc; createdAt: string; publishedAt: string; hasDraft: boolean };

/** worker/programs.ts ProgramView, live ones only. `version` is the expectedVersion for edits. */
export type ProgramEntry = { id: string; version: number; doc: ProgramDoc; updatedAt: string; updatedBy: string; archivedAt: string | null };

/**
 * `programs`: live programs by name. `myRuns`: the login's newest run per current slot, merged with the runs this device
 * recorded since the page loaded. `availability`: runnable or why not, for every live workout and every workout a live
 * program's slot points at (worker/programs.ts slotAvailability).
 */
export type Snapshot = { user: string; library: Library; workouts: PublishedWorkout[]; programs: ProgramEntry[]; myRuns: ProgramRun[]; availability: Workouts };

export type WireProgram = Omit<ProgramEntry, "doc"> & { doc: unknown };

type Wire = {
  user: string;
  exercises: Exercise[];
  /** Live workouts, published and draft-only; only the published ones are runnable. */
  workouts: { id: string; version: number; createdAt: string; published: { revisionId: number; doc: unknown; publishedAt: string } | null; draft: unknown }[];
  programs: WireProgram[];
  myRuns: ProgramRun[];
  availability: Record<string, Availability>;
};

/**
 * The workout ids the program editor's local op check accepts (applyProgramOps `known`): the availability keys. The
 * server accepts any workout that exists, a superset, so a batch that passes here is not rejected for its workout ids.
 */
export const knownWorkouts = (data: Snapshot): ReadonlySet<string> => new Set(data.availability.keys());

export const readProgram = (p: WireProgram): ProgramEntry => ({
  id: p.id,
  version: p.version,
  doc: readProgramDoc(p.doc),
  updatedAt: p.updatedAt,
  updatedBy: p.updatedBy,
  archivedAt: p.archivedAt,
});

/**
 * Runs this device recorded (a 2xx from POST /api/sessions) since the page loaded. Every snapshot merges them in, so a
 * snapshot that was read before the session landed can never roll "next" back. When the offline outbox lands, its
 * pending entries join here too.
 */
const recorded: ProgramRun[] = [];

/** A tagged session the server accepted: count it at once, and in every later snapshot. */
export function recordRun(run: ProgramRun): void {
  recorded.push(run);
  const s = snapshot.get();
  if (s.status === "ready") put({ ...s.data, myRuns: mergeRuns(s.data.myRuns, [run]) });
}

/** "What's next for me?" over the snapshot: every live program, most due first. */
export const board = (data: Snapshot): BoardEntry<ProgramEntry>[] => whatsNext(data.programs, data.myRuns, data.availability);

export type SnapshotState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Snapshot };

export const snapshot = signal<SnapshotState>({ status: "loading" });

/**
 * Snapshot replacement is ordered. `writes` counts every change to the data (local or loaded); `loads` numbers the
 * fetches. A response is applied only if it is the newest fetch and nothing changed locally since it started: a stale
 * response must not undo a confirmed local write (say, put back a program this device just archived). When a local
 * write raced it, fetch again: that write is already on the server, so the next answer includes it.
 */
let writes = 0;
let loads = 0;

function put(data: Snapshot): void {
  writes++;
  snapshot.set({ status: "ready", data });
}

export async function loadSnapshot(): Promise<void> {
  const load = ++loads;
  const seen = writes;
  try {
    const { body } = await api<Wire>("/snapshot");
    if (load !== loads) return;
    if (seen !== writes) return loadSnapshot();
    const workouts = body.workouts
      .filter((w) => w.published !== null)
      .map((w) => ({ id: w.id, version: w.version, revisionId: w.published!.revisionId, doc: readDoc(w.published!.doc), createdAt: w.createdAt, publishedAt: w.published!.publishedAt, hasDraft: w.draft !== null }))
      .sort((a, b) => a.doc.name.localeCompare(b.doc.name));
    const programs = body.programs.map(readProgram);
    const availability = new Map(Object.entries(body.availability));
    put({ user: body.user, library: libraryOf(body.exercises), workouts, programs, myRuns: mergeRuns(body.myRuns, recorded), availability });
  } catch (e) {
    if (load !== loads) return;
    // A failed refresh keeps the data the page already shows; only a first load has nothing to fall back to.
    if (snapshot.get().status !== "ready") snapshot.set({ status: "error", message: e instanceof Error ? e.message : String(e) });
  }
}

/** The builder's confirmed saves keep the run list's draft flag and version current without refetching the snapshot. */
export function setHasDraft(id: string, hasDraft: boolean, version: number): void {
  const s = snapshot.get();
  if (s.status !== "ready") return;
  const w = s.data.workouts.find((x) => x.id === id);
  if (!w || (w.hasDraft === hasDraft && w.version === version)) return;
  put({ ...s.data, workouts: s.data.workouts.map((x) => (x === w ? { ...x, hasDraft, version } : x)) });
}

/** A confirmed program write: replace it in the snapshot (an archived one leaves the list; a new one joins it by name). */
export function setProgram(p: ProgramEntry): void {
  const s = snapshot.get();
  if (s.status !== "ready") return;
  const others = s.data.programs.filter((x) => x.id !== p.id);
  const programs = p.archivedAt === null ? [...others, p].sort((a, b) => a.doc.name.localeCompare(b.doc.name) || a.id.localeCompare(b.id)) : others;
  put({ ...s.data, programs });
}

/**
 * POST /api/exercises/:id/archive or /unarchive (idempotent, no concurrency token) and put the answer into the
 * snapshot's library. Resolves to an error message, or null.
 */
export async function setExerciseArchived(id: ExerciseId, archived: boolean): Promise<string | null> {
  try {
    const { body } = await api<Exercise>(`/exercises/${encodeURIComponent(id)}/${archived ? "archive" : "unarchive"}`, { method: "POST" });
    const s = snapshot.get();
    if (s.status === "ready") put({ ...s.data, library: libraryOf([...s.data.library.values()].map((e) => (e.id === id ? body : e))) });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
