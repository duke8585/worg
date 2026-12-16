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
 *   - A finished once program restarts by running its first runnable slot again (`restart`): that run is the newest,
 *     so it becomes the anchor and the walk continues from there. No reset marker is needed.
 */
import type { ProgramDoc, ProgramTag, Section, Slot } from "./doc";

/** A tagged session reduced to what progress needs. Server rows and runs the device just recorded both become this. */
export type ProgramRun = { sessionId: string; programId: string; slotId: string; finishedAt: string };

/** Why a slot's workout cannot be played now. "missing": no such workout (only after a manual DB change). */
export type SkipReason = "archived" | "not published" | "missing";

/** What the caller knows about one workout. Runnable = published and not archived: exactly the SPA's run list. */
export type Availability = { runnable: true; name: string; revisionId: number } | { runnable: false; name: string; reason: Exclude<SkipReason, "missing"> };
export type Workouts = ReadonlyMap<string, Availability>;

export type SkippedSlot = { slot: Slot; reason: SkipReason };

/** A slot that can be launched now, with the workout it plays. */
export type Launch = { slot: Slot; index: number; workout: { id: string; name: string; revisionId: number } };

export type NextUp =
  /** `last` is the run the position hangs on (null = never started). */
  | ({ state: "next"; last: ProgramRun | null; skipped: SkippedSlot[] } & Launch)
  /** mode "once" and the walk ran off the end. `restart`: the first runnable slot; running it (tagged) starts the plan over. */
  | { state: "finished"; last: ProgramRun; skipped: SkippedSlot[]; restart: Launch | null }
  /** No slots, or none runnable. */
  | { state: "empty"; last: ProgramRun | null; skipped: SkippedSlot[] };

/** The total order of runs: finishedAt as an instant, then session id. Negative when `a` is older. */
function compareRuns(a: ProgramRun, b: ProgramRun): number {
  const t = Date.parse(a.finishedAt) - Date.parse(b.finishedAt);
  if (t !== 0) return t;
  return a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
}

/** The newest run of a current slot of this program, or null. */
function anchorOf(programId: string, doc: ProgramDoc, runs: readonly ProgramRun[]): ProgramRun | null {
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
      if (doc.mode === "once" && last) return { state: "finished", last, skipped, restart: firstRunnable(doc, workouts) };
      i = 0;
    }
    const launch = launchable(doc, i, workouts);
    if ("workout" in launch) return { state: "next", ...launch, last, skipped };
    skipped.push(launch);
  }
  return { state: "empty", last, skipped };
}

function launchable(doc: ProgramDoc, index: number, workouts: Workouts): Launch | SkippedSlot {
  const slot = doc.slots[index]!;
  const a = workouts.get(slot.workout);
  if (a?.runnable) return { slot, index, workout: { id: slot.workout, name: a.name, revisionId: a.revisionId } };
  return { slot, reason: skipReason(workouts, slot.workout)! };
}

/** Why a slot pointing at `workoutId` is skipped, or null when it can be played. */
export function skipReason(workouts: Workouts, workoutId: string): SkipReason | null {
  const a = workouts.get(workoutId);
  return a === undefined ? "missing" : a.runnable ? null : a.reason;
}

/** A workout's display name; its id when the caller knows nothing about it. */
export const workoutName = (workouts: Workouts, workoutId: string): string => workouts.get(workoutId)?.name ?? workoutId;

/**
 * What a Start button runs: the next slot, or after a finished once-through the restart. null: nothing to start.
 * `again` tells the two apart for the label ("Start X" or "Start over with X").
 */
export function startOf(next: NextUp): { launch: Launch; again: boolean } | null {
  if (next.state === "next") return { launch: next, again: false };
  if (next.state === "finished" && next.restart) return { launch: next.restart, again: true };
  return null;
}

function firstRunnable(doc: ProgramDoc, workouts: Workouts): Launch | null {
  for (let i = 0; i < doc.slots.length; i++) {
    const launch = launchable(doc, i, workouts);
    if ("workout" in launch) return launch;
  }
  return null;
}

/** What progress needs of a program; callers pass richer rows (worker ProgramView, SPA ProgramRow). */
export type ProgramRef = { id: string; doc: ProgramDoc };
export type BoardEntry<P extends ProgramRef = ProgramRef> = { program: P; next: NextUp };

/** Programs by name, then id: the one order of every program list. */
export const byProgramName = (a: ProgramRef, b: ProgramRef): number => a.doc.name.localeCompare(b.doc.name) || a.id.localeCompare(b.id);

/** Newest run of a current slot; null = never started. */
export const lastRunAt = (e: BoardEntry): string | null => e.next.last?.finishedAt ?? null;

/**
 * "What's next for me?" for every program in one call: the Programs page and MCP list_programs. Programs with something
 * to run come first, most due first: the program trained longest ago, then never-started ones. Finished and empty
 * programs follow, by name. Leaving archived programs out is the caller's job.
 */
export function whatsNext<P extends ProgramRef>(programs: readonly P[], runs: readonly ProgramRun[], workouts: Workouts): BoardEntry<P>[] {
  const board = programs.map((program) => ({ program, next: nextUp(program.id, program.doc, runs, workouts) }));
  const active = (e: BoardEntry<P>) => (e.next.state === "next" ? 0 : 1);
  return board.sort((a, b) => {
    if (active(a) !== active(b)) return active(a) - active(b);
    const [la, lb] = active(a) === 0 ? [lastRunAt(a), lastRunAt(b)] : [null, null];
    if (la === null || lb === null) return la === lb ? byProgramName(a.program, b.program) : la === null ? 1 : -1;
    return Date.parse(la) - Date.parse(lb) || byProgramName(a.program, b.program);
  });
}

/**
 * The tag for a run started OUTSIDE a program (from the workout list). Never guesses: exactly one program whose next slot
 * plays `workoutId` gives its tag; none or several give null. A finished program has no next slot, so it never claims a
 * run this way; its restart is explicit (NextUp.restart). The finish screen shows the tag as a removable chip.
 */
export function tagFor(workoutId: string, board: readonly BoardEntry[]): ProgramTag | null {
  const hits = board.flatMap((e) => (e.next.state === "next" && e.next.workout.id === workoutId ? [{ programId: e.program.id, slotId: e.next.slot.id }] : []));
  return hits.length === 1 ? hits[0]! : null;
}

/** Server runs plus runs this device recorded since, each session once. Order does not matter to nextUp. */
export function mergeRuns(server: readonly ProgramRun[], local: readonly ProgramRun[]): ProgramRun[] {
  const ids = new Set(server.map((r) => r.sessionId));
  return [...server, ...local.filter((r) => !ids.has(r.sessionId))];
}

/** Keep only runs of slots the programs still have: what the server sends the SPA, bounded by the current slot count. */
export function currentRuns(programs: readonly ProgramRef[], runs: readonly ProgramRun[]): ProgramRun[] {
  const slots = new Map(programs.map((p) => [p.id, new Set(p.doc.slots.map((s) => s.id))]));
  return runs.filter((r) => slots.get(r.programId)?.has(r.slotId) ?? false);
}

/** Reverse lookup, in memory: programs are few and tiny, so there is no index table. */
export function slotsUsing(doc: ProgramDoc, workoutId: string): Slot[] {
  return doc.slots.filter((s) => s.workout === workoutId);
}

/** Slot display: its label, else its 1-based position ("slot 3"). */
export const slotLabel = (doc: ProgramDoc, slot: Slot): string => slot.label ?? `slot ${doc.slots.indexOf(slot) + 1}`;

/** The section a slot sits in: the last one starting at or before it; null before the first section (or with none). */
export function sectionOf(doc: ProgramDoc, slot: Slot): Section | null {
  const at = doc.slots.indexOf(slot);
  let found: Section | null = null;
  for (const s of doc.sections ?? []) {
    const from = doc.slots.findIndex((x) => x.id === s.from);
    if (from <= at) found = s;
  }
  return found;
}

/**
 * A slot inside its section: its label, else its 1-based position in the section ("#3"); outside any section, slotLabel
 * ("slot 3").
 */
export function slotInSection(doc: ProgramDoc, slot: Slot): string {
  const section = sectionOf(doc, slot);
  if (slot.label || !section) return slotLabel(doc, slot);
  return `#${doc.slots.indexOf(slot) - doc.slots.findIndex((x) => x.id === section.from) + 1}`;
}

/** "Week 2 · B", "Week 2 · #3": the slot's section title (when it has one) and its place in it. Every place a slot is named. */
export const placeLabel = (doc: ProgramDoc, slot: Slot): string => {
  const section = sectionOf(doc, slot);
  return section ? `${section.title} · ${slotInSection(doc, slot)}` : slotLabel(doc, slot);
};

/** A program that has a slot pointing at a given workout, and which slots (`label`: slotLabel). */
export type ProgramUse = { id: string; name: string; slots: { id: string; label: string }[] };

/** The programs with a slot pointing at `workoutId`, in the order given. */
export function programsUsing(programs: readonly ProgramRef[], workoutId: string): ProgramUse[] {
  return programs.flatMap((p) => {
    const slots = slotsUsing(p.doc, workoutId);
    return slots.length === 0 ? [] : [{ id: p.id, name: p.doc.name, slots: slots.map((s) => ({ id: s.id, label: placeLabel(p.doc, s) })) }];
  });
}

/**
 * A program's slots for one workout in a line: up to 3 by place ("Week 1 · C, Week 2 · C"), more grouped by their label
 * within the section ("C x4", "A x3, #2 x3"); the same place twice is counted too ("Week 2 · A x2").
 */
export function slotsText(slots: readonly { label: string }[]): string {
  const short = slots.length > 3;
  const counts = new Map<string, number>();
  for (const s of slots) {
    const label = short ? s.label.split(" · ").at(-1)! : s.label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, n]) => (n > 1 ? `${label} x${n}` : label)).join(", ");
}

/** "Upper (A, slot 3); Plan (C x4)": how the app and MCP name the uses of a workout. */
export const usesText = (uses: readonly ProgramUse[]): string => uses.map((p) => `${p.name} (${slotsText(p.slots)})`).join("; ");

/** The parts of a workout row (worker WorkoutView, or its wire form) that decide whether its slot can be played. */
export type WorkoutState = { archivedAt: string | null; published: { revisionId: number; doc: { name: string } } | null; draft: { doc: { name: string } } | null };

export function availabilityOf(w: WorkoutState): Availability {
  const name = (w.published ?? w.draft)?.doc.name ?? "";
  if (w.archivedAt !== null) return { runnable: false, name, reason: "archived" };
  if (w.published === null) return { runnable: false, name, reason: "not published" };
  return { runnable: true, name, revisionId: w.published.revisionId };
}
