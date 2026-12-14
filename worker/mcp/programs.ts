/**
 * The program MCP tools: list, get, create, edit, archive, unarchive. Every write goes through programStore
 * (worker/programs.ts); progress is shared/program/progress.ts over the person's runs and slotAvailability.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ProgramDocInputSchema, ProgramIdSchema, RHYTHM_DESCRIPTION } from "../../shared/program/doc";
import { ProgramOpSchema, programToMarkdown } from "../../shared/program/ops";
import { currentRuns, type Launch, type NextUp, nextUp, type ProgramRun, skipReason, slotLabel, whatsNext, type Workouts } from "../../shared/program/progress";
import { type ProgramView, type ProgramWrite, slotAvailability } from "../programs";
import { latestRuns } from "../sessions";
import { fail, type McpContext, ok, READ, type ToolResult, WRITE } from "./tool";

const noProgram = (id: string): string => `No program "${id}". Use list_programs to find ids.`;

function describeNext(doc: ProgramView["doc"], next: NextUp): Record<string, unknown> {
  const last = (r: ProgramRun | null) => r && { slot: r.slotId, finished_at: r.finishedAt };
  const launch = (l: Launch) => ({ slot: l.slot.id, label: slotLabel(doc, l.slot), workout: l.workout.id, workout_name: l.workout.name });
  const skipped = next.skipped.map((s) => ({ slot: s.slot.id, workout: s.slot.workout, reason: s.reason }));
  switch (next.state) {
    case "next":
      return { state: "next", ...launch(next), last: last(next.last), skipped };
    case "finished":
      return {
        state: "finished",
        last: last(next.last),
        skipped,
        restart: next.restart && launch(next.restart),
        hint: "mode once: every slot is done. Running `restart` (the first runnable slot) starts the plan over; the walk continues from there.",
      };
    case "empty":
      return { state: "empty", last: last(next.last), skipped };
  }
}

/** The program as Claude sees it after any read or write, with `next` for `person`. */
function describeProgram(v: ProgramView, next: NextUp, workouts: Workouts, person: string): Record<string, unknown> {
  const name = (id: string) => workouts.get(id)?.name ?? null;
  return {
    id: v.id,
    version: v.version,
    name: v.doc.name,
    rhythm: v.doc.rhythm ?? null,
    mode: v.doc.mode,
    archived: v.archivedAt !== null,
    updated_by: v.updatedBy,
    updated_at: v.updatedAt,
    slots: v.doc.slots.map((s) => {
      const why = skipReason(workouts, s.workout);
      return { id: s.id, label: s.label ?? null, workout: s.workout, workout_name: name(s.workout), ...(why ? { unrunnable: why } : {}) };
    }),
    next: { person, ...describeNext(v.doc, next) },
    markdown: programToMarkdown(v.doc, name),
  };
}

export function registerProgramTools(server: McpServer, { db, user, store, programs }: McpContext): void {
  const Person = z.string().optional().describe(`Whose position to show (a household login). Default: you (${user}).`);
  const ProgramId = ProgramIdSchema.describe("Program id, from list_programs");
  const ProgramVersion = z
    .number()
    .int()
    .positive()
    .describe("The `version` from your last list_programs/get_program/edit result. A stale version is rejected with the current program; re-read and redo your change.");

  /** What every program read and write needs besides the views: their slots' availability and the person's runs. */
  const progressOf = async (person: string, views: readonly ProgramView[]) => {
    const [workouts, runs] = await Promise.all([slotAvailability(store, views), latestRuns(db, person)]);
    return { workouts, runs: currentRuns(views, runs) };
  };
  /** One program with `next` for `person`. */
  const describeOne = async (v: ProgramView, person: string) => {
    const { workouts, runs } = await progressOf(person, [v]);
    return describeProgram(v, nextUp(v.id, v.doc, runs, workouts), workouts, person);
  };

  const programWritten = async (id: string, r: ProgramWrite, what: (opIndex: number) => string = (n) => `op ${n}`): Promise<ToolResult> => {
    if (r.ok) {
      const removed = r.removed ?? [];
      return ok({
        ...(await describeOne(r.view, user)),
        ...(r.created ? { created: r.created } : {}),
        ...(removed.length > 0
          ? { removed, note: `Removed slots ${removed.join(", ")}: runs that filled them no longer count, so people whose last run was one of them continue from their newest run of a remaining slot.` }
          : {}),
      });
    }
    switch (r.reason) {
      case "conflict":
        return fail(
          `Not saved: program "${id}" changed since the version you sent (it is now version ${r.current.version}). Nothing was applied. The current state is below; redo your change against it.`,
          { current: await describeOne(r.current, user) },
        );
      case "not_found":
        return fail(noProgram(id));
      case "invalid_op":
        return fail(`Not saved: ${what(r.error.opIndex)} failed: ${r.error.message}. Nothing was applied; fix it and send the whole batch again.`, { op_index: r.error.opIndex });
    }
  };

  const OPS_DOC = [
    "Ops (slots are addressed by the ids in the program's markdown, s1, s2, ...; ids are never reused):",
    `- setMeta{name?, rhythm?, notes?, mode?}: rhythm and notes take null to clear. rhythm: ${RHYTHM_DESCRIPTION}`,
    "- addSlots{slots: [workout id | {workout, label}], at?}: new slots get fresh ids; `at` = 0-based position, default end. The same workout may appear in several slots.",
    "- removeSlot{slotId}: runs of a removed slot stop counting (the result lists them in `removed`).",
    "- moveSlot{slotId, to}",
    "- updateSlot{slotId, workout?, label?}: repoint a slot to another workout or relabel it (label null clears). The slot keeps its id, so nobody loses their place.",
  ].join("\n");

  server.registerTool(
    "list_programs",
    {
      description:
        "\"What should I train next?\" lands here. Every live program (most due first: trained longest ago, then never-started ones) with its slots and `next` for `person`: the slot and workout to do next, and the run the position hangs on. Slots whose workout is archived or not published are listed with `unrunnable` and skipped. `version` is what edit_program needs.",
      inputSchema: z.object({ person: Person, include_archived: z.boolean().default(false) }),
      annotations: READ,
    },
    async ({ person, include_archived }) => {
      const who = person ?? user;
      const views = await programs.list({ includeArchived: include_archived });
      const { workouts, runs } = await progressOf(who, views);
      return ok({ person: who, programs: whatsNext(views, runs, workouts).map((e) => describeProgram(e.program, e.next, workouts, who)) });
    },
  );
  server.registerTool(
    "get_program",
    {
      description: "One program: version, name, rhythm, mode, its slots with ids and workout names, markdown, and `next` for `person`.",
      inputSchema: z.object({ id: ProgramId, person: Person }),
      annotations: READ,
    },
    async ({ id, person }) => {
      const view = await programs.get(id);
      if (!view) return fail(noProgram(id));
      return ok(await describeOne(view, person ?? user));
    },
  );
  server.registerTool(
    "create_program",
    {
      description: [
        "Create a program: an ordered rotation of workouts. It is live at once (no draft). `slots` are workout ids from search_workouts in order, or {workout, label} (label: a short chip like \"A\" or \"Mon\").",
        "mode loop (default) repeats forever (A, B, A, B, ...); mode once is a finite plan, finished after its last slot (write an 8-week plan as its 24 slots).",
        `You SHOULD set rhythm when creating a program. ${RHYTHM_DESCRIPTION}`,
        "Archived or unpublished workouts may sit in a slot and are skipped until they can be run. An error names the failing slot by its 0-based index; nothing is saved.",
        'Example: {"program":{"name":"Upper","rhythm":"Mon A, Thu B, rest between","slots":[{"workout":"upper-a","label":"A"},{"workout":"upper-b","label":"B"}]}}',
      ].join("\n"),
      inputSchema: z.object({ program: ProgramDocInputSchema }),
      annotations: WRITE,
    },
    async ({ program }) => programWritten(program.name, await programs.create(program), (n) => (n < 0 ? "the program's name/rhythm/notes/mode" : `slot ${n}`)),
  );
  server.registerTool(
    "edit_program",
    {
      description: [
        "Apply edit ops to a program; it is live at once. All ops apply or none; an error names the failing op index (0-based). Archived programs can be edited too (like archived workouts); the edit shows once it is restored.",
        OPS_DOC,
        'Example: {"id":"upper","expected_version":3,"ops":[{"op":"addSlots","slots":["mobility-a"],"at":1},{"op":"setMeta","rhythm":"Mon A, Wed mobility, Fri B"}]}',
        "Returns the new version, the slot ids this batch created, the ones it removed, and `next` for you.",
      ].join("\n"),
      inputSchema: z.object({ id: ProgramId, expected_version: ProgramVersion, ops: z.array(ProgramOpSchema).min(1).max(50) }),
      annotations: WRITE,
    },
    async ({ id, expected_version, ops }) => programWritten(id, await programs.edit(id, expected_version, ops)),
  );
  server.registerTool(
    "archive_program",
    {
      description:
        "Archive a program: it leaves the program list; nothing is deleted, sessions keep their program tag. Reversible with unarchive_program. Archiving an archived program is a no-op.",
      inputSchema: z.object({ id: ProgramId, expected_version: ProgramVersion }),
      annotations: { ...WRITE, destructiveHint: true },
    },
    async ({ id, expected_version }) => programWritten(id, await programs.archive(id, expected_version)),
  );
  server.registerTool(
    "unarchive_program",
    {
      description:
        "Restore an archived program as it was; everyone continues where their sessions left them. Find archived programs with list_programs include_archived. Unarchiving a live program is a no-op.",
      inputSchema: z.object({ id: ProgramId, expected_version: ProgramVersion }),
      annotations: WRITE,
    },
    async ({ id, expected_version }) => programWritten(id, await programs.unarchive(id, expected_version)),
  );
}
