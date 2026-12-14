/**
 * GET /api/snapshot -> library + published workouts + programs and my runs, held in a signal. Docs go through readDoc /
 * readProgramDoc (upcast + validate), the one way stored JSON becomes a doc. U4a keeps this in memory only; IndexedDB
 * caching is U4b.
 */
import { type Exercise, type ExerciseId, type Library, libraryOf } from "../../shared/exercise";
import { type ProgramDoc, readProgramDoc } from "../../shared/program/doc";
import { type Availability, availabilityOf, type BoardEntry, byProgramName, mergeRuns, type ProgramRun, whatsNext, type Workouts } from "../../shared/program/progress";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { readDoc } from "../../shared/workout/upcast";
import type { WorkoutView } from "../builder/view";
import { api, isNewerDoc } from "../lib/api";
import { signal } from "../lib/signal";

/**
 * `hasDraft`: someone is editing it; the run list still plays this published doc until they publish.
 * `version`: the row's concurrency token, the expectedVersion for archive.
 */
export type PublishedWorkout = { id: string; version: number; revisionId: number; doc: WorkoutDoc; createdAt: string; publishedAt: string; hasDraft: boolean };

/** worker/programs.ts ProgramView as the SPA keeps it. `version` is the expectedVersion for edits. */
export type ProgramRow = { id: string; version: number; doc: ProgramDoc; updatedAt: string; updatedBy: string; archivedAt: string | null };

/**
 * `programs`: live programs by name. `myRuns`: the login's newest run per current slot of every program, archived ones
 * included, merged with the runs this device recorded since the page loaded. `availability`: runnable or why not, for
 * every live workout and every workout a program's slot points at (worker/programs.ts slotAvailability). Archived
 * programs are covered by both so that restoring one shows the right next slot at once.
 */
export type Snapshot = { user: string; library: Library; workouts: PublishedWorkout[]; programs: ProgramRow[]; myRuns: ProgramRun[]; availability: Workouts };

export type WireProgram = Omit<ProgramRow, "doc"> & { doc: unknown };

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

export const readProgram = (p: WireProgram): ProgramRow => ({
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
export const board = (data: Snapshot): BoardEntry<ProgramRow>[] => whatsNext(data.programs, data.myRuns, data.availability);

/**
 * `stale`: the last refresh failed; `data` is what the page showed before. `newer`: the server (or a doc in the answer) is
 * from a newer build than this page, so a reload is the fix, not a retry.
 */
export type Stale = { message: string; newer: boolean };
export type SnapshotState = { status: "loading" } | { status: "error"; message: string; newer: boolean } | { status: "ready"; data: Snapshot; stale?: Stale };

export const snapshot = signal<SnapshotState>({ status: "loading" });

/**
 * Snapshot replacement is ordered. `writes` counts every change to the data (local or loaded); `loads` numbers the
 * fetches. A response is applied only if it is the newest fetch and nothing changed locally since it started: a stale
 * response must not undo a confirmed local write (say, put back a program this device just archived). When a local
 * write raced it, fetch again: that write is already on the server, so the next answer includes it.
 */
let writes = 0;
let loads = 0;
/** The newest fetch: a superseded one resolves when this one has settled, so callers always see the latest state. */
let latest: Promise<void> = Promise.resolve();

/** A local change to the data. A failed-refresh notice stays: only a successful load clears it. */
function put(data: Snapshot): void {
  writes++;
  const s = snapshot.get();
  snapshot.set({ status: "ready", data, ...(s.status === "ready" && s.stale ? { stale: s.stale } : {}) });
}

/**
 * The highest version of each program and workout this page has seen. A write's ack may arrive after a newer version
 * (another write, or a load), and must not move the row back.
 */
const versions = { program: new Map<string, number>(), workout: new Map<string, number>() };
const seen = (kind: keyof typeof versions, id: string, version: number): boolean => {
  if ((versions[kind].get(id) ?? 0) > version) return false;
  versions[kind].set(id, version);
  return true;
};

export function loadSnapshot(): Promise<void> {
  const p = fetchSnapshot(++loads, writes);
  latest = p;
  return p;
}

async function fetchSnapshot(load: number, writesAtStart: number): Promise<void> {
  try {
    const { body } = await api<Wire>("/snapshot");
    if (load !== loads) return latest;
    if (writesAtStart !== writes) return loadSnapshot();
    const workouts = body.workouts
      .filter((w) => w.published !== null)
      .map((w) => ({ id: w.id, version: w.version, revisionId: w.published!.revisionId, doc: readDoc(w.published!.doc), createdAt: w.createdAt, publishedAt: w.published!.publishedAt, hasDraft: w.draft !== null }))
      .sort((a, b) => a.doc.name.localeCompare(b.doc.name));
    const programs = body.programs.map(readProgram);
    for (const p of programs) seen("program", p.id, p.version);
    for (const w of body.workouts) seen("workout", w.id, w.version);
    const availability = new Map(Object.entries(body.availability));
    writes++;
    snapshot.set({ status: "ready", data: { user: body.user, library: libraryOf(body.exercises), workouts, programs, myRuns: mergeRuns(body.myRuns, recorded), availability } });
  } catch (e) {
    if (load !== loads) return latest;
    // A failed refresh keeps the data the page already shows and says so (App's notice); only a first load has
    // nothing to fall back to. A newer build is a reload, not a retry, in both cases.
    const message = e instanceof Error ? e.message : String(e);
    const s = snapshot.get();
    if (s.status === "ready") snapshot.set({ ...s, stale: { message, newer: isNewerDoc(e) } });
    else snapshot.set({ status: "error", message, newer: isNewerDoc(e) });
  }
}

/** The builder's confirmed saves keep the run list's draft flag and version current without refetching the snapshot. */
export function setHasDraft(id: string, hasDraft: boolean, version: number): void {
  const s = snapshot.get();
  if (s.status !== "ready" || !seen("workout", id, version)) return;
  const w = s.data.workouts.find((x) => x.id === id);
  if (!w || (w.hasDraft === hasDraft && w.version === version)) return;
  put({ ...s.data, workouts: s.data.workouts.map((x) => (x === w ? { ...x, hasDraft, version } : x)) });
}

/**
 * A confirmed program write: replace it in the snapshot (an archived one leaves the list; a new one joins it by name).
 * Never moves a program back: an ack older than a version this page already has is ignored.
 */
export function setProgram(p: ProgramRow): void {
  const s = snapshot.get();
  if (s.status !== "ready" || !seen("program", p.id, p.version)) return;
  const others = s.data.programs.filter((x) => x.id !== p.id);
  put({ ...s.data, programs: p.archivedAt === null ? [...others, p].sort(byProgramName) : others });
}

/**
 * A confirmed workout write (publish, discard, archive, restore): the run list and availability follow it at once, so
 * a later refresh failing cannot leave an archived workout runnable. Never moves a workout back, like setProgram.
 */
export function setWorkout(v: WorkoutView): void {
  const s = snapshot.get();
  if (s.status !== "ready" || !seen("workout", v.id, v.version)) return;
  const others = s.data.workouts.filter((x) => x.id !== v.id);
  const p = v.archivedAt === null ? v.published : null;
  const workouts = p
    ? [...others, { id: v.id, version: v.version, revisionId: p.revisionId, doc: p.doc, createdAt: v.createdAt, publishedAt: p.publishedAt, hasDraft: v.draft !== null }].sort((a, b) =>
        a.doc.name.localeCompare(b.doc.name),
      )
    : others;
  const availability = new Map(s.data.availability);
  availability.set(v.id, availabilityOf(v));
  put({ ...s.data, workouts, availability });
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
