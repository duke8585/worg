/**
 * Where a person stands in a program. Derived, never stored: there is no cursor table to keep in sync with sessions,
 * program edits and a second device. The SPA (snapshot + runs it just recorded) and the Worker (MCP list_programs) call
 * the same functions.
 *
 * THE rule: next = the first runnable slot after the last slot this person ran.
 *   - "last" is a total order: finishedAt, then session id, so any input order gives the same anchor.
 *   - Only runs of slots still in the doc count; a run of a removed slot moves nothing.
 *   - A slot whose workout cannot be played (archived, never published) is skipped with a reason, never a dead end.
 *   - loop wraps around; once is finished after its last slot.
 */
import type { ProgramDoc, Slot } from "./doc";

/** A tagged session reduced to what progress needs. Server rows and runs the device just recorded both become this. */
export type ProgramRun = { sessionId: string; programId: string; slotId: string; finishedAt: string };

/** Why a slot's workout cannot be played now. "missing": no such workout (only after a manual DB change). */
export type SkipReason = "archived" | "not published" | "missing";

/** What the caller knows about one workout. Runnable = published and not archived: exactly the SPA's run list. */
export type Availability = { runnable: true; name: string; revisionId: number } | { runnable: false; name: string; reason: Exclude<SkipReason, "missing"> };
export type Workouts = ReadonlyMap<string, Availability>;

export type SkippedSlot = { slot: Slot; reason: SkipReason };

export type NextUp =
  /** `workout` is ready to launch; `last` is the run the position hangs on (null = never started). */
  | { state: "next"; slot: Slot; index: number; workout: { id: string; name: string; revisionId: number }; last: ProgramRun | null; skipped: SkippedSlot[] }
  /** mode "once" and the walk ran off the end. Running any slot again (e.g. the first) restarts from there. */
  | { state: "finished"; last: ProgramRun; skipped: SkippedSlot[] }
  /** No slots, or none runnable. */
  | { state: "empty"; last: ProgramRun | null; skipped: SkippedSlot[] };

/** One ISO precision (ms, `toISOString()`), so finished_at compares correctly as text in SQL. Throws on an invalid date. */
export const normalizeInstant = (iso: string): string => new Date(iso).toISOString();

/** The total order of runs: finishedAt as an instant, then session id. Negative when `a` is older. */
export function compareRuns(a: ProgramRun, b: ProgramRun): number {
  const t = Date.parse(a.finishedAt) - Date.parse(b.finishedAt);
  if (t !== 0) return t;
  return a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
}

/** The newest run of a current slot of this program, or null. */
export function anchorOf(programId: string, doc: ProgramDoc, runs: readonly ProgramRun[]): ProgramRun | null {
  const slots = new Set(doc.slots.map((s) => s.id));
  let anchor: ProgramRun | null = null;
  for (const r of runs) {
    if (r.programId !== programId || !slots.has(r.slotId)) continue;
    if (anchor === null || compareRuns(r, anchor) > 0) anchor = r;
  }
  return anchor;
}

/**
 * `runs` = any superset of this person's runs of this program, in any order. Only the newest run per slot matters, so
 * the server may send just those (worker/sessions.ts latestRuns).
 */
export function nextUp(programId: string, doc: ProgramDoc, runs: readonly ProgramRun[], workouts: Workouts): NextUp {
  const last = anchorOf(programId, doc, runs);
  const n = doc.slots.length;
  const skipped: SkippedSlot[] = [];
  let i = last ? doc.slots.findIndex((s) => s.id === last.slotId) + 1 : 0;
  for (let steps = 0; steps < n; steps++, i++) {
    if (i >= n) {
      if (doc.mode === "once" && last) return { state: "finished", last, skipped };
      i = 0;
    }
    const slot = doc.slots[i]!;
    const a = workouts.get(slot.workout);
    if (a?.runnable) return { state: "next", slot, index: i, workout: { id: slot.workout, name: a.name, revisionId: a.revisionId }, last, skipped };
    skipped.push({ slot, reason: a ? a.reason : "missing" });
  }
  return { state: "empty", last, skipped };
}

export type ProgramEntry = { id: string; doc: ProgramDoc };
export type BoardEntry = { programId: string; name: string; rhythm: string | null; next: NextUp; /** newest run of a current slot; null = never started */ lastRunAt: string | null };

/**
 * "What's next for me?" for every program in one call: the Programs page and MCP list_programs. Most due first: the
 * program trained longest ago, then never-started ones by name. Leaving archived programs out is the caller's job.
 */
export function whatsNext(programs: readonly ProgramEntry[], runs: readonly ProgramRun[], workouts: Workouts): BoardEntry[] {
  const board = programs.map((p): BoardEntry => {
    const next = nextUp(p.id, p.doc, runs, workouts);
    return { programId: p.id, name: p.doc.name, rhythm: p.doc.rhythm ?? null, next, lastRunAt: next.last?.finishedAt ?? null };
  });
  return board.sort((a, b) => {
    if (a.lastRunAt === null || b.lastRunAt === null) return a.lastRunAt === b.lastRunAt ? a.name.localeCompare(b.name) : a.lastRunAt === null ? 1 : -1;
    return Date.parse(a.lastRunAt) - Date.parse(b.lastRunAt) || a.name.localeCompare(b.name);
  });
}

/** The tag a session carries: "this run filled that slot of that program". */
export type ProgramTag = { programId: string; slotId: string };

/**
 * The tag for a run started OUTSIDE a program (from the workout list). Never guesses: exactly one program whose next slot
 * plays `workoutId` gives its tag; none or several give null. The finish screen shows it as a removable chip.
 */
export function tagFor(workoutId: string, board: readonly BoardEntry[]): ProgramTag | null {
  const hits = board.flatMap((e) => (e.next.state === "next" && e.next.workout.id === workoutId ? [{ programId: e.programId, slotId: e.next.slot.id }] : []));
  return hits.length === 1 ? hits[0]! : null;
}

/** A session (stored, or just recorded on this device) as a run; null when it carries no tag. */
export const runOf = (s: { id: string; finishedAt: string; program?: ProgramTag | undefined }): ProgramRun | null =>
  s.program ? { sessionId: s.id, programId: s.program.programId, slotId: s.program.slotId, finishedAt: s.finishedAt } : null;

/** Server runs plus runs this device recorded since, each session once. Order does not matter to nextUp. */
export function mergeRuns(server: readonly ProgramRun[], local: readonly ProgramRun[]): ProgramRun[] {
  const ids = new Set(server.map((r) => r.sessionId));
  return [...server, ...local.filter((r) => !ids.has(r.sessionId))];
}

/** Keep only runs of slots the programs still have: what the server sends the SPA, bounded by the current slot count. */
export function currentRuns(programs: readonly ProgramEntry[], runs: readonly ProgramRun[]): ProgramRun[] {
  const slots = new Map(programs.map((p) => [p.id, new Set(p.doc.slots.map((s) => s.id))]));
  return runs.filter((r) => slots.get(r.programId)?.has(r.slotId) ?? false);
}

/** Reverse lookup, in memory: programs are few and tiny, so there is no index table. */
export function slotsUsing(doc: ProgramDoc, workoutId: string): Slot[] {
  return doc.slots.filter((s) => s.workout === workoutId);
}

/** Slot display: its label, else its 1-based position ("slot 3"). */
export const slotLabel = (doc: ProgramDoc, slot: Slot): string => slot.label ?? `slot ${doc.slots.indexOf(slot) + 1}`;

/** The parts of a workout row (worker WorkoutView, or its wire form) that decide whether its slot can be played. */
export type WorkoutState = { archivedAt: string | null; published: { revisionId: number; doc: { name: string } } | null; draft: { doc: { name: string } } | null };

export function availabilityOf(w: WorkoutState): Availability {
  const name = (w.published ?? w.draft)?.doc.name ?? "";
  if (w.archivedAt !== null) return { runnable: false, name, reason: "archived" };
  if (w.published === null) return { runnable: false, name, reason: "not published" };
  return { runnable: true, name, revisionId: w.published.revisionId };
}
