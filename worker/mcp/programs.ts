/**
 * The program MCP tools: list, get, create, edit, archive, unarchive. Every write goes through programStore
 * (worker/programs.ts); progress is shared/program/progress.ts over the person's runs and slotAvailability. Slot
 * overrides are checked against each workout's CURRENT published revision (shared/program/overrides.ts) on every read,
 * and a write answers with `warnings` for the ones that do not apply (the write itself is never rejected for them).
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Library } from "../../shared/exercise";
import { type ProgramDoc, ProgramDocInputSchema, ProgramIdSchema, RHYTHM_DESCRIPTION, type Slot } from "../../shared/program/doc";
import { ProgramOpSchema, programToMarkdown } from "../../shared/program/ops";
import { applyOverrides, type OverrideResult } from "../../shared/program/overrides";
import { currentRuns, type Launch, type NextUp, nextUp, type ProgramRun, sectionOf, skipReason, slotLabel, whatsNext, type Workouts } from "../../shared/program/progress";
import type { WorkoutDoc } from "../../shared/workout/doc";
import { type ProgramView, type ProgramWrite, slotAvailability } from "../programs";
import { latestRuns } from "../sessions";
import { fail, type McpContext, ok, READ, type ToolResult, WRITE } from "./tool";

const noProgram = (id: string): string => `No program "${id}". Use list_programs to find ids.`;

/** A slot's overrides replayed on its workout's published doc; null when there is none to check against. */
type Checks = (slot: Slot) => OverrideResult[] | null;

/** "applies" or "stale: <reason>", what get_program shows per override. */
const statusOf = (r: OverrideResult): string => (r.ok ? "applies" : `stale: ${r.reason}`);
const UNCHECKED = "stale: the workout has no published revision to apply it to";

/** Overrides of `slot` with describe and status. */
function overridesOf(slot: Slot, checks: Checks): Record<string, unknown>[] {
  const results = checks(slot);
  return (slot.overrides ?? []).map((o, k) => {
    const r = results?.[k];
    return { ...o, describe: r?.describe ?? null, status: r ? statusOf(r) : UNCHECKED };
  });
}

/** Every override of the doc that does not apply to its workout's current published revision. */
function warningsOf(doc: ProgramDoc, checks: Checks): Record<string, unknown>[] {
  return doc.slots.flatMap((slot) => {
    const results = checks(slot);
    return (slot.overrides ?? []).flatMap((o, k) => {
      const r = results?.[k];
      if (r?.ok) return [];
      return [{ slot: slot.id, change: k, op: o.op, describe: r?.describe ?? null, status: r ? statusOf(r) : UNCHECKED }];
    });
  });
}

function describeNext(doc: ProgramView["doc"], next: NextUp): Record<string, unknown> {
  const last = (r: ProgramRun | null) => r && { slot: r.slotId, finished_at: r.finishedAt };
  const launch = (l: Launch) => {
    const section = sectionOf(doc, l.slot);
    return {
      slot: l.slot.id,
      label: slotLabel(doc, l.slot),
      workout: l.workout.id,
      workout_name: l.workout.name,
      ...(section ? { section: { title: section.title, note: section.note ?? null } } : {}),
      ...(l.slot.note ? { note: l.slot.note } : {}),
    };
  };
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
function describeProgram(v: ProgramView, next: NextUp, workouts: Workouts, person: string, checks: Checks): Record<string, unknown> {
  const name = (id: string) => workouts.get(id)?.name ?? null;
  const text = (slot: Slot, k: number): string | null => {
    const r = checks(slot)?.[k];
    return r ? `${r.describe} (${statusOf(r)})` : null;
  };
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
      return {
        id: s.id,
        label: s.label ?? null,
        workout: s.workout,
        workout_name: name(s.workout),
        ...(why ? { unrunnable: why } : {}),
        ...(s.note ? { note: s.note } : {}),
        ...(s.overrides ? { overrides: overridesOf(s, checks) } : {}),
      };
    }),
    sections: v.doc.sections ?? [],
    next: { person, ...describeNext(v.doc, next) },
    markdown: programToMarkdown(v.doc, name, text),
  };
}

/**
 * Checks for the slots of `docs`: each slot with overrides replayed on its workout's published doc. One getMany for all
 * of their workouts, and the library only when some slot has overrides.
 */
async function checksFor(store: McpContext["store"], library: () => Promise<Library>, docs: readonly ProgramDoc[]): Promise<Checks> {
  const ids = [...new Set(docs.flatMap((d) => d.slots.filter((s) => s.overrides).map((s) => s.workout)))];
  if (ids.length === 0) return () => null;
  const [views, lib] = await Promise.all([store.getMany(ids), library()]);
  const published = new Map<string, WorkoutDoc>(views.flatMap((v) => (v.published ? [[v.id, v.published.doc] as const] : [])));
  return (slot) => {
    const doc = published.get(slot.workout);
    return doc && slot.overrides ? applyOverrides(doc, slot.overrides, lib).results : null;
  };
}

export function registerProgramTools(server: McpServer, { db, user, store, programs, library }: McpContext): void {
  const Person = z.string().optional().describe(`Whose position to show (a household login). Default: you (${user}).`);
  const ProgramId = ProgramIdSchema.describe("Program id, from list_programs");
  const ProgramVersion = z
    .number()
    .int()
    .positive()
    .describe("The `version` from your last list_programs/get_program/edit result. A stale version is rejected with the current program; re-read and redo your change.");

  /** What every program read and write needs besides the views: their slots' availability and the person's runs. */
  const progressOf = async (person: string, views: readonly ProgramView[]) => {
    const [workouts, runs, checks] = await Promise.all([slotAvailability(store, views), latestRuns(db, person), checksFor(store, library, views.map((v) => v.doc))]);
    return { workouts, runs: currentRuns(views, runs), checks };
  };
  /** One program with `next` for `person`. */
  const describeOne = async (v: ProgramView, person: string) => {
    const { workouts, runs, checks } = await progressOf(person, [v]);
    return { described: describeProgram(v, nextUp(v.id, v.doc, runs, workouts), workouts, person, checks), checks };
  };

  const programWritten = async (id: string, r: ProgramWrite, what: (opIndex: number) => string = (n) => `op ${n}`): Promise<ToolResult> => {
    if (r.ok) {
      const removed = r.removed ?? [];
      const { described, checks } = await describeOne(r.view, user);
      const warnings = warningsOf(r.view.doc, checks);
      return ok({
        ...described,
        ...(warnings.length > 0
          ? {
              warnings,
              warnings_note:
                "Saved, but these changes do not apply to the workout's current published revision: each run skips them and the app shows them as not applied. Check ids and `for` with get_workout, then fix or remove them (updateSlot overrides).",
            }
          : {}),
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
          { current: (await describeOne(r.current, user)).described },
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
    "- updateSlot{slotId, workout?, label?, note?, overrides?}: repoint a slot to another workout, relabel it (label null clears), set its note (null clears) or replace its overrides (the whole list; [] or null clears). The slot keeps its id, so nobody loses their place.",
    "- setSections{sections: [{from: slot id, title, note?}]}: replaces every section ([] clears). A section runs from its `from` slot to the slot before the next section; slots before the first belong to none.",
    '- repeatAsWeeks{times: 2..12, title?: "Week"}: the current slots are week 1; appends times-1 copies (workout and label only, no notes or overrides, fresh slot ids) and sets sections "Week 1" .. "Week N". Only on a program without sections.',
    "Removing or moving the first slot of a section passes the section on to the slot after it, so the heading stays where it was.",
  ].join("\n");

  const PLAN_DOC = [
    "Plans: a finite program (mode once) is usually N weeks of the same few workouts. Write the week once, then repeatAsWeeks (or create_program with `sections` at slot indexes), then change single slots.",
    "Slot note (max 200 chars): free text shown with the slot and in the runner (\"go heavy, last week\"). Use notes for anything the app should only show; nothing is computed from them.",
    "Slot overrides change numbers of the slot's workout for that run only, without copying the workout. Each is a workout edit op with a guard:",
    "  {op:\"setPrescription\", itemId, for: <the item's exercise id>, prescription}  or  {op:\"updateBlock\", blockId, for: <the block's kind>, patch}.",
    "  Find item and block ids with get_workout (its markdown lists them). prescription/patch are exactly what edit_workout's setPrescription/updateBlock take for that kind, merged over the workout's own values.",
    "Overrides are replayed on the workout's live published revision every run. A later workout edit can break one (item removed, exercise replaced, kind changed, a value the kind no longer accepts): that override is then skipped and shown as stale until you fix or remove it; the rest still apply. get_program shows `describe` and `status` per override; writes answer with `warnings` for the ones that do not apply.",
    "kg is only ever set, never calculated: send the number you want.",
    'Example (burpees 10 reps + Jefferson curl 8 @ 8kg, week 2 goes to 12 kg, burpees untouched): {"op":"updateSlot","slotId":"s4","note":"Jefferson curl heavier","overrides":[{"op":"setPrescription","itemId":"i2","for":"jefferson-curl","prescription":{"targets":[{"reps":8,"kg":12}]}}]}',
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
      const { workouts, runs, checks } = await progressOf(who, views);
      return ok({ person: who, programs: whatsNext(views, runs, workouts).map((e) => describeProgram(e.program, e.next, workouts, who, checks)) });
    },
  );
  server.registerTool(
    "get_program",
    {
      description:
        "One program: version, name, rhythm, mode, `sections`, its slots with ids, workout names, `note` and `overrides` (each with `describe` and `status`: \"applies\" or \"stale: <reason>\", checked against the workout's current published revision), markdown, and `next` for `person` (with its section and note).",
      inputSchema: z.object({ id: ProgramId, person: Person }),
      annotations: READ,
    },
    async ({ id, person }) => {
      const view = await programs.get(id);
      if (!view) return fail(noProgram(id));
      return ok((await describeOne(view, person ?? user)).described);
    },
  );
  server.registerTool(
    "create_program",
    {
      description: [
        "Create a program: an ordered rotation of workouts. It is live at once (no draft). `slots` are workout ids from search_workouts in order, or {workout, label} (label: a short chip like \"A\" or \"Mon\").",
        "mode loop (default) repeats forever (A, B, A, B, ...); mode once is a finite plan, finished after its last slot (write an 8-week plan as its 24 slots).",
        `You SHOULD set rhythm when creating a program. ${RHYTHM_DESCRIPTION}`,
        "Archived or unpublished workouts may sit in a slot and are skipped until they can be run. An error names the failing slot by its 0-based index (or the sections); nothing is saved.",
        "Slots may carry `note` and `overrides`; `sections` are [{at: 0-based slot index, title, note?}].",
        PLAN_DOC,
        'Example: {"program":{"name":"Upper","rhythm":"Mon A, Thu B, rest between","slots":[{"workout":"upper-a","label":"A"},{"workout":"upper-b","label":"B"}]}}',
        'Example plan: {"program":{"name":"Strength 3 weeks","mode":"once","slots":["upper-a","upper-b","upper-a","upper-b"],"sections":[{"at":0,"title":"Week 1"},{"at":2,"title":"Week 2"}]}}',
      ].join("\n"),
      inputSchema: z.object({ program: ProgramDocInputSchema }),
      annotations: WRITE,
    },
    async ({ program }) =>
      programWritten(program.name, await programs.create(program), (n) => (n < 0 ? "the program's name/rhythm/notes/mode" : n >= program.slots.length ? "sections" : `slot ${n}`)),
  );
  server.registerTool(
    "edit_program",
    {
      description: [
        "Apply edit ops to a program; it is live at once. All ops apply or none; an error names the failing op index (0-based). Archived programs can be edited too (like archived workouts); the edit shows once it is restored.",
        OPS_DOC,
        PLAN_DOC,
        'Example: {"id":"upper","expected_version":3,"ops":[{"op":"addSlots","slots":["mobility-a"],"at":1},{"op":"setMeta","rhythm":"Mon A, Wed mobility, Fri B"}]}',
        'Example plan: {"id":"upper","expected_version":4,"ops":[{"op":"setMeta","mode":"once"},{"op":"repeatAsWeeks","times":3}]}',
        "Returns the new version, the slot ids this batch created, the ones it removed, `warnings` for overrides that do not apply, and `next` for you.",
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
