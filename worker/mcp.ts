/**
 * MCP tools. Same shape as fridge-door worker/mcp.ts: one stateless McpServer per request, bound to
 * the OAuth user, so Claude acts as that household member. Every workout write goes through
 * workoutStore (worker/workouts.ts), every program write through programStore (worker/programs.ts);
 * this file only maps tool input -> store call -> tool result.
 *
 * Kind documentation in descriptions is GENERATED from the registry (kindsReference()), so adding a
 * kind updates what Claude is told without touching this file.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { EquipmentSchema, type Exercise, ExerciseIdSchema, ExerciseInputSchema, equipmentInUse, type Library, MUSCLE_GROUPS, MuscleGroupSchema } from "../shared/exercise";
import { FillRequestSchema, findExercises } from "../shared/fillers";
import { BlockIdSchema } from "../shared/kinds/kind";
import { BlockKindSchema, blockVariant, kindLabel, kindsReference } from "../shared/kinds/registry";
import { checkPublishable, type WorkoutDoc, WorkoutDocInputSchema } from "../shared/workout/doc";
import { NOTES_MARKDOWN } from "../shared/markdown";
import { docToMarkdown, estimateSeconds } from "../shared/workout/derive";
import { EditOpSchema } from "../shared/workout/ops";
import { ProgramDocInputSchema, ProgramIdSchema, RHYTHM_DESCRIPTION } from "../shared/program/doc";
import { ProgramOpSchema, programToMarkdown } from "../shared/program/ops";
import { availabilityOf, currentRuns, type NextUp, type ProgramRun, slotLabel, whatsNext, type Workouts } from "../shared/program/progress";
import { archiveExercise, createExercise, type ExerciseWrite, getExercise, replaceExercise, unarchiveExercise } from "./exercises";
import type { ProgramStore, ProgramView, ProgramWrite } from "./programs";
import { latestRuns, listSessions } from "./sessions";
import type { WorkoutStore, WorkoutView, WriteResult } from "./workouts";

export type McpContext = { db: D1Database; user: string; origin: string; store: WorkoutStore; programs: ProgramStore; library: () => Promise<Library> };

type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const ok = (data: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (message: string, data?: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text: data ? `${message}\n${JSON.stringify(data)}` : message }],
  isError: true,
});

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const WorkoutId = z.string().min(1).max(80).describe("Workout id, from search_workouts");
const Version = z
  .number()
  .int()
  .positive()
  .describe("The `version` from your last get_workout/edit result. A stale version is rejected with the current workout; re-read and redo your change.");

const now = (): string => new Date().toISOString();
const minutes = (seconds: number | null): number | null => (seconds === null ? null : Math.round(seconds / 60));
const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

function serverInstructions(user: string): string {
  return [
    `worg is a household workout organizer. You act as ${user}; every change is attributed to ${user}.`,
    "A workout is a list of typed blocks (free, timed, emom, amrap, sets). The block kinds reference is in the create_workout and edit_workout descriptions and in the worg://kinds resource; read it before writing blocks.",
    "New workouts are drafts. Edits always go to the draft; the household runs the published version until publish_workout.",
    "A workout's notes are Markdown (links, bold, lists) and the app renders them with clickable links; its focus is one plain line.",
    "Prefer edit_workout with small ops over rewriting. Blocks and items have short ids (b2, i7) shown in every workout's markdown.",
    "Every write takes expected_version and returns the new version; pass that one to your next write.",
    "Exercise ids are slugs from search_exercises. Unknown ids are rejected; never invent one, create it with put_exercise if the user wants it.",
    "Sessions are read-only for you: list_sessions shows what was run and the comments people left.",
    "A program is an ordered rotation of workouts (slots): whoever feels like training does the next slot. Where each person stands is derived from their sessions, never stored; list_programs answers \"what should I train next?\" for anyone. Program edits go live at once (no drafts).",
    "When you create a program, set its `rhythm`: a soft week suggestion in plain words (e.g. \"Mon+Tue A, Wed rest, Thu+Fri B, Sun rest\"). It is advisory and shown on the program card; the slot order alone decides what is next.",
  ].join("\n");
}

const compactExercise = (e: Exercise) => ({
  id: e.id,
  name: e.name,
  groups: e.groups,
  equipment: e.equipment,
  tags: e.tags,
  intensity: e.intensity,
  side_mode: e.sideMode,
  ...(e.archivedAt ? { archived: true } : {}),
});

/** The workout as Claude sees it after any read or write: the doc edits apply to (draft, else published), rendered with ids. */
function describeWorkout(v: WorkoutView, lib: Library): Record<string, unknown> {
  const doc: WorkoutDoc = v.draft?.doc ?? v.published!.doc;
  const status = v.archivedAt ? "archived" : v.draft ? (v.published ? "published, with a pending draft" : "draft, never published") : "published";
  const problems = v.draft ? checkPublishable(v.draft.doc, lib) : null;
  return {
    id: v.id,
    version: v.version,
    status,
    published: v.published && {
      revision_id: v.published.revisionId,
      published_at: v.published.publishedAt,
      published_by: v.published.publishedBy,
      // Only worth repeating when the draft differs from it.
      ...(v.draft ? { markdown: docToMarkdown(v.published.doc, lib) } : {}),
    },
    draft: v.draft && { updated_at: v.draft.updatedAt, updated_by: v.draft.updatedBy, publish_problems: problems?.ok === false ? problems.problems : [] },
    estimated_minutes: minutes(estimateSeconds(doc, lib)),
    markdown: docToMarkdown(doc, lib),
    doc,
  };
}

/** Store failure -> tool error that tells Claude what to do next. `what` names the op index in the caller's terms. */
function writeFailure(id: string, r: Exclude<WriteResult, { ok: true }>, lib: Library, what: (opIndex: number) => string = (n) => `op ${n}`): ToolResult {
  switch (r.reason) {
    case "conflict":
      return fail(
        `Not saved: workout "${id}" changed since the version you sent (it is now version ${r.current.version}). Nothing was applied. The current state is below; redo your change against it.`,
        { current: describeWorkout(r.current, lib) },
      );
    case "not_found":
      return fail(`No workout "${id}". Use search_workouts (layer "draft" for drafts) to find ids.`);
    case "invalid_op":
      return fail(`Not saved: ${what(r.error.opIndex)} failed: ${r.error.message}. Nothing was applied; fix it and send the whole batch again.`, {
        op_index: r.error.opIndex,
      });
    case "not_publishable":
      return fail(
        `Not published: the draft has ${r.problems.length} problem${r.problems.length === 1 ? "" : "s"}. Fix them with edit_workout, then publish again.\n${r.problems
          .map((p) => `- ${p.blockId ? `[${p.blockId}] ` : ""}${p.message}`)
          .join("\n")}`,
      );
  }
}

async function written(id: string, r: WriteResult, lib: Library, what?: (opIndex: number) => string): Promise<ToolResult> {
  if (!r.ok) return writeFailure(id, r, lib, what);
  return ok({ ...describeWorkout(r.view, lib), ...(r.created ? { created: r.created } : {}) });
}

function exerciseFailure(id: string, r: Exclude<ExerciseWrite, { ok: true }>): ToolResult {
  if (r.reason === "not_found") return fail(`No exercise "${id}". Use search_exercises to find ids.`);
  return fail(`Not saved: exercise "${id}" changed since you read it (updated_at is now ${r.current.updatedAt}). Re-read it, reapply your change and retry.`, {
    current: r.current,
  });
}

const GROUP_IDS = MUSCLE_GROUPS.map((g) => g.id).join(", ");

const CREATE_EXAMPLE = JSON.stringify({
  workout: {
    name: "Upper A",
    focus: "Horizontal push, vertical pull",
    blocks: [
      { kind: "timed", title: "warmup", workSeconds: 45, restSeconds: 15, rounds: 1, items: ["wall-angels", "db-halo"] },
      { preset: "superset", title: "strength", restSeconds: 90, items: [{ exercise: "db-floor-press", sets: 4, targets: [{ reps: 8, kg: 16 }] }, "trx-face-pull"] },
    ],
  },
});

/** Every workout (archived and draft-only included) as progress.ts sees it: runnable, or why not. */
async function loadWorkouts(store: WorkoutStore): Promise<Workouts> {
  const views = (await Promise.all((["published", "draft"] as const).map((layer) => store.list({ layer, includeArchived: true })))).flat();
  return new Map(views.map((v) => [v.id, availabilityOf(v)]));
}

function describeNext(doc: ProgramView["doc"], next: NextUp): Record<string, unknown> {
  const last = (r: ProgramRun | null) => r && { slot: r.slotId, finished_at: r.finishedAt };
  const skipped = next.skipped.map((s) => ({ slot: s.slot.id, workout: s.slot.workout, reason: s.reason }));
  switch (next.state) {
    case "next":
      return { state: "next", slot: next.slot.id, label: slotLabel(doc, next.slot), workout: next.workout.id, workout_name: next.workout.name, last: last(next.last), skipped };
    case "finished":
      return { state: "finished", last: last(next.last), skipped, hint: "mode once: every slot is done. Running any slot again restarts from there." };
    case "empty":
      return { state: "empty", last: last(next.last), skipped };
  }
}

/** The program as Claude sees it after any read or write, with `next` for `person`. */
function describeProgram(v: ProgramView, workouts: Workouts, runs: readonly ProgramRun[], person: string): Record<string, unknown> {
  const [entry] = whatsNext([{ id: v.id, doc: v.doc }], runs, workouts);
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
      const a = workouts.get(s.workout);
      return { id: s.id, label: s.label ?? null, workout: s.workout, workout_name: name(s.workout), ...(a?.runnable ? {} : { unrunnable: a ? a.reason : "missing" }) };
    }),
    next: { person, ...describeNext(v.doc, entry!.next) },
    markdown: programToMarkdown(v.doc, name),
  };
}

function programFailure(id: string, r: Exclude<ProgramWrite, { ok: true }>, workouts: Workouts, runs: readonly ProgramRun[], person: string, what: (opIndex: number) => string): ToolResult {
  switch (r.reason) {
    case "conflict":
      return fail(
        `Not saved: program "${id}" changed since the version you sent (it is now version ${r.current.version}). Nothing was applied. The current state is below; redo your change against it.`,
        { current: describeProgram(r.current, workouts, runs, person) },
      );
    case "not_found":
      return fail(`No program "${id}". Use list_programs to find ids.`);
    case "invalid_op":
      return fail(`Not saved: ${what(r.error.opIndex)} failed: ${r.error.message}. Nothing was applied; fix it and send the whole batch again.`, { op_index: r.error.opIndex });
  }
}

export function createWorgServer({ db, user, store, programs, library }: McpContext): McpServer {
  const server = new McpServer({ name: "worg", version: "1.0.0" }, { instructions: serverInstructions(user) });

  // ---- exercises ----
  server.registerTool(
    "search_exercises",
    {
      description: `Find exercises in the household library. Every query word must match the name, a muscle group, a tag or an equipment value; name matches rank first. Filters AND together; within one list any value matches. Archived exercises are excluded unless include_archived. Muscle group ids: ${GROUP_IDS}. Equipment values in use: the worg://equipment resource. Without query or filters, lists the whole library.`,
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        groups: z.array(MuscleGroupSchema).optional(),
        equipment: z.array(EquipmentSchema).optional(),
        tags: z.array(z.string()).optional(),
        include_archived: z.boolean().default(false),
        limit: z.number().int().min(1).max(200).default(30),
      }),
      annotations: READ,
    },
    async ({ query, groups = [], equipment = [], tags = [], include_archived, limit }) => {
      const hits = findExercises(await library(), query ?? "", { groups, equipment, tags, intensity: [] }, include_archived);
      return ok({ total: hits.length, exercises: hits.slice(0, limit).map(compactExercise) });
    },
  );
  server.registerTool(
    "get_exercise",
    {
      description: "One exercise with all fields, its updated_at (pass it to put_exercise) and the workouts using it (published and draft).",
      inputSchema: z.object({ id: ExerciseIdSchema }),
      annotations: READ,
    },
    async ({ id }) => {
      const exercise = await getExercise(db, id);
      if (!exercise) return fail(`No exercise "${id}". Use search_exercises to find ids.`);
      const [published, drafts] = await Promise.all([store.list({ layer: "published", exercise: id }), store.list({ layer: "draft", exercise: id })]);
      const usedBy = [
        ...published.map((w) => ({ id: w.id, name: w.published!.doc.name, layer: "published" })),
        ...drafts.map((w) => ({ id: w.id, name: w.draft!.doc.name, layer: "draft" })),
      ];
      return ok({ exercise, used_by: usedBy });
    },
  );
  server.registerTool(
    "put_exercise",
    {
      description:
        "Create an exercise (omit id; the id is derived from the name) or replace every field of one (pass id and the updated_at you read with get_exercise as expected_updated_at). A rename propagates to every workout, since workouts reference exercises by id. `sideMode: leftRight` marks one-sided exercises; durations are always the total for both sides. `equipment` is free text normalized to a slug (\"Kettle Bell\" -> kettle-bell); reuse values from worg://equipment where they fit.",
      inputSchema: z.object({ id: ExerciseIdSchema.optional(), expected_updated_at: z.string().optional(), exercise: ExerciseInputSchema }),
      annotations: WRITE,
    },
    async ({ id, expected_updated_at, exercise }) => {
      if (id === undefined) return ok({ exercise: await createExercise(db, exercise, user, now()), created: true });
      if (expected_updated_at === undefined) return fail("To replace an exercise, pass expected_updated_at: the updated_at from get_exercise.");
      const r = await replaceExercise(db, id, expected_updated_at, exercise, user, now());
      return r.ok ? ok({ exercise: r.exercise }) : exerciseFailure(id, r);
    },
  );
  server.registerTool(
    "archive_exercise",
    {
      description: "Soft-delete an exercise. Workouts that use it keep working and show it as archived; fillers and search skip it. There is no hard delete.",
      inputSchema: z.object({ id: ExerciseIdSchema }),
      annotations: WRITE,
    },
    async ({ id }) => {
      const r = await archiveExercise(db, id, user, now());
      return r.ok ? ok({ exercise: compactExercise(r.exercise) }) : exerciseFailure(id, r);
    },
  );
  server.registerTool(
    "unarchive_exercise",
    {
      description:
        "Restore an archived exercise: search and fillers find it again. Workouts that use it were never affected. Find archived exercises with search_exercises include_archived. Unarchiving an active exercise is a no-op.",
      inputSchema: z.object({ id: ExerciseIdSchema }),
      annotations: WRITE,
    },
    async ({ id }) => {
      const r = await unarchiveExercise(db, id, user, now());
      return r.ok ? ok({ exercise: compactExercise(r.exercise) }) : exerciseFailure(id, r);
    },
  );

  // ---- workouts ----
  server.registerTool(
    "search_workouts",
    {
      description:
        "List workouts. layer 'published' = the run list, 'draft' = workouts with a pending draft (new or being edited). Archived workouts are left out unless include_archived (each row says `archived`); use that to find one to restore with unarchive_workout. Filters AND together: name/focus words, an exercise id used anywhere, a block kind, a variant (the sets mode: straight, pyramid, drop; e.g. kind 'sets' + variant 'drop' = workouts with a drop set), and max_minutes (estimated; open-ended workouts are left out).",
      inputSchema: z.object({
        layer: z.enum(["published", "draft"]).default("published"),
        query: z.string().max(200).optional(),
        exercise: ExerciseIdSchema.optional(),
        kind: BlockKindSchema.optional(),
        variant: z.string().optional(),
        max_minutes: z.number().int().positive().optional(),
        include_archived: z.boolean().default(false),
      }),
      annotations: READ,
    },
    async ({ layer, query, exercise, kind, variant, max_minutes, include_archived }) => {
      const [views, lib] = await Promise.all([store.list({ layer, query, exercise, kind, variant, includeArchived: include_archived }), library()]);
      const rows = views.map((v) => {
        const doc = layer === "published" ? v.published!.doc : v.draft!.doc;
        return {
          id: v.id,
          name: doc.name,
          ...(doc.focus ? { focus: doc.focus } : {}),
          version: v.version,
          has_draft: v.draft !== null,
          published: v.published !== null,
          archived: v.archivedAt !== null,
          estimated_minutes: minutes(estimateSeconds(doc, lib)),
          blocks: doc.blocks.map((b) => [b.title, kindLabel(b.kind), blockVariant(b)].filter(Boolean).join(" ")),
        };
      });
      const fits = max_minutes === undefined ? rows : rows.filter((r) => r.estimated_minutes !== null && r.estimated_minutes <= max_minutes);
      return ok({ total: fits.length, workouts: fits });
    },
  );
  server.registerTool(
    "get_workout",
    {
      description:
        "One workout: version (pass it to your next write), status, the doc edits apply to (the draft if there is one, else the published version) as JSON and as markdown with block/item ids, estimated duration, the draft's publish problems, the published revision (with its own markdown when a draft differs from it), and `programs`: the live programs with a slot pointing at it.",
      inputSchema: z.object({ id: WorkoutId }),
      annotations: READ,
    },
    async ({ id }) => {
      const [view, lib, usedBy] = await Promise.all([store.get(id), library(), programs.usedBy(id)]);
      if (!view) return fail(`No workout "${id}". Use search_workouts (layer "draft" for drafts) to find ids.`);
      return ok({ ...describeWorkout(view, lib), programs: usedBy });
    },
  );
  server.registerTool(
    "create_workout",
    {
      description: [
        "Create a new workout as a DRAFT from a full description; it is not in the run list until publish_workout.",
        "Blocks use the authoring form: `kind` or `preset`, the kind's fields, and `items` as exercise ids or {exercise, ...item fields}. Defaults fill anything omitted. The result shows the assigned block/item ids and `version`.",
        "An error names the failing block by its index (0-based); nothing is saved.",
        `Example: ${CREATE_EXAMPLE}`,
        "",
        kindsReference(),
      ].join("\n"),
      inputSchema: z.object({ workout: WorkoutDocInputSchema }),
      annotations: WRITE,
    },
    async ({ workout }) => {
      const r = await store.create(workout);
      return written(workout.name, r, await library(), (n) => (n < 0 ? "the workout's name/focus/notes" : `block ${n}`));
    },
  );
  server.registerTool(
    "edit_workout",
    {
      description: [
        "Apply edit ops to the workout's draft (created from the published version if there is none; the run list keeps the published version until publish_workout). All ops apply or none; an error names the failing op index (0-based).",
        "Ops (blocks and items are addressed by the ids in the markdown; item ids are unique across the workout):",
        `- setMeta{name?, focus?, notes?}: focus is one plain line; notes is ${NOTES_MARKDOWN} Put sources and other links in notes.`,
        "- addBlock{block, at?}: block in the same authoring form as create_workout (`kind` or `preset`, fields, items). `at` = 0-based position, default end.",
        "- removeBlock{blockId}, moveBlock{blockId, to}",
        "- updateBlock{blockId, patch}: title, note and any kind field, e.g. {rounds: 3} or {mode: 'drop'} (switching sets mode keeps the top target and gives the new mode's defaults: straight 3 sets, pyramid/drop a ladder from the top).",
        "- changeKind{blockId, kind | preset}: same exercises, new kind; item prescriptions reset to the new kind's defaults.",
        "- addItems{blockId, exercises: [ids], at?}: new items get the block's default prescription (copied from a sibling where sensible).",
        "- removeItem{itemId}, moveItem{itemId, toBlockId, at?} (keeps the prescription if the target block accepts it, else the target's default), replaceItem{itemId, exercise} (keeps the prescription)",
        "- setPrescription{itemId, prescription}: the kind's item fields, merged over the current ones, e.g. {target: {reps: 10}} (emom/amrap) or {sets: 4, targets: [{reps: 8, kg: 16}]} (straight sets) or {ladder: {top: {reps: 11}, step: 2}} (pyramid/drop: calculates the chain, see the sets kind).",
        'Example: {"id":"upper-a","expected_version":7,"ops":[{"op":"replaceItem","itemId":"i5","exercise":"trx-row"},{"op":"updateBlock","blockId":"b2","patch":{"restSeconds":120}}]}',
        "To rewrite most of a workout, removeBlock + addBlock in one call. Returns the new version, the ids this batch created, and the draft's markdown.",
        "",
        kindsReference(),
      ].join("\n"),
      inputSchema: z.object({ id: WorkoutId, expected_version: Version, ops: z.array(EditOpSchema).min(1).max(50) }),
      annotations: WRITE,
    },
    async ({ id, expected_version, ops }) => written(id, await store.edit(id, expected_version, ops), await library()),
  );
  server.registerTool(
    "fill_block",
    {
      description:
        "Add exercises to a block of the draft. mode random: a balanced pick across filter.groups (equal weight per group), no exercise already in the workout when enough are eligible, never one already in the block. mode search: the top matches for `query`, skipping exercises already in the workout. filter: {groups?, tags?, equipment? (requires one of), availableEquipment? (only exercises needing nothing else), intensity?}. Returns the edited workout and the added item ids (`created`).",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version, block_id: BlockIdSchema, fill: FillRequestSchema }),
      annotations: WRITE,
    },
    async ({ id, expected_version, block_id, fill }) => written(id, await store.fill(id, expected_version, block_id, fill), await library(), () => "the fill"),
  );
  server.registerTool(
    "publish_workout",
    {
      description:
        "Publish the draft: it becomes the version people run, and a revision is recorded (sessions point at revisions). Fails with a list of problems if the draft is incomplete (e.g. a block without exercises). With no draft this is a no-op that returns the current state.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: WRITE,
    },
    async ({ id, expected_version }) => written(id, await store.publish(id, expected_version), await library()),
  );
  server.registerTool(
    "discard_draft",
    {
      description:
        "Throw away the draft; the published version stays as it is. On a workout that was never published there is nothing to fall back to, so this archives the workout instead: it leaves the lists, and unarchive_workout restores it as a draft.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: { ...WRITE, destructiveHint: true },
    },
    async ({ id, expected_version }) => written(id, await store.discardDraft(id, expected_version), await library()),
  );

  server.registerTool(
    "archive_workout",
    {
      description:
        "Archive a workout, published or not: it disappears from the run list and the drafts list, but nothing is deleted (revisions and sessions stay). Programs with a slot pointing at it skip that slot until it is restored (the result lists them under `programs`). Reversible with unarchive_workout. Archiving an archived workout is a no-op.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: { ...WRITE, destructiveHint: true },
    },
    async ({ id, expected_version }) => {
      const [r, lib] = await Promise.all([store.archive(id, expected_version), library()]);
      if (!r.ok) return writeFailure(id, r, lib);
      const usedBy = await programs.usedBy(id);
      const note =
        usedBy.length === 0
          ? null
          : `Still in ${usedBy.map((p) => `${p.name} (${p.slots.map((s) => s.label ?? s.id).join(", ")})`).join("; ")}: those programs now skip it until it is restored.`;
      return ok({ ...describeWorkout(r.view, lib), programs: usedBy, ...(note ? { note } : {}) });
    },
  );
  server.registerTool(
    "unarchive_workout",
    {
      description:
        "Restore an archived workout (archived with archive_workout, or a never-published draft that discard_draft archived) to the lists as it was: its published version and draft come back unchanged. Find archived workouts with search_workouts include_archived. Unarchiving a live workout is a no-op.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: WRITE,
    },
    async ({ id, expected_version }) => written(id, await store.unarchive(id, expected_version), await library()),
  );

  // ---- sessions ----
  server.registerTool(
    "list_sessions",
    {
      description:
        "Finished sessions, newest first: who ran which workout (and which published revision), when, the comment they left, and the program slot the run filled (program_id, slot_id; null when it was run outside a program). Default: everyone in the household, the last 30 days. `since` is a date (YYYY-MM-DD).",
      inputSchema: z.object({
        person: z.string().optional(),
        workout_id: WorkoutId.optional(),
        program_id: ProgramIdSchema.optional(),
        since: z.iso.date().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: READ,
    },
    async ({ person, workout_id, program_id, since, limit }) => {
      const sessions = await listSessions(db, { person, workoutId: workout_id, programId: program_id, since: since ?? daysAgo(30), limit });
      const programNames = new Map<string, string>();
      for (const id of new Set(sessions.flatMap((s) => (s.program ? [s.program.programId] : [])))) {
        const p = await programs.get(id);
        if (p) programNames.set(id, p.doc.name);
      }
      const names = new Map<string, string>();
      for (const id of new Set(sessions.map((s) => s.workoutId))) {
        const v = await store.get(id);
        if (v) names.set(id, (v.published?.doc ?? v.draft!.doc).name);
      }
      return ok({
        sessions: sessions.map((s) => ({
          id: s.id,
          person: s.person,
          workout_id: s.workoutId,
          workout_name: names.get(s.workoutId) ?? null,
          revision_id: s.revisionId,
          finished_at: s.finishedAt,
          comment: s.comment ?? null,
          program_id: s.program?.programId ?? null,
          program_name: s.program ? (programNames.get(s.program.programId) ?? null) : null,
          slot_id: s.program?.slotId ?? null,
        })),
      });
    },
  );

  // ---- programs ----
  const Person = z.string().optional().describe(`Whose position to show (a household login). Default: you (${user}).`);
  const ProgramId = ProgramIdSchema.describe("Program id, from list_programs");
  const ProgramVersion = z
    .number()
    .int()
    .positive()
    .describe("The `version` from your last list_programs/get_program/edit result. A stale version is rejected with the current program; re-read and redo your change.");
  /** What every program read and write needs besides the view: every workout's availability and the person's runs. */
  const progressOf = async (person: string, views: readonly ProgramView[]) => {
    const [workouts, runs] = await Promise.all([loadWorkouts(store), latestRuns(db, person)]);
    return { workouts, runs: currentRuns(views.map((v) => ({ id: v.id, doc: v.doc })), runs) };
  };
  const programWritten = async (id: string, r: ProgramWrite, what: (opIndex: number) => string = (n) => `op ${n}`): Promise<ToolResult> => {
    const view = r.ok ? r.view : r.reason === "conflict" ? r.current : null;
    const { workouts, runs } = await progressOf(user, view ? [view] : []);
    if (!r.ok) return programFailure(id, r, workouts, runs, user, what);
    const removed = r.removed ?? [];
    return ok({
      ...describeProgram(r.view, workouts, runs, user),
      ...(r.created ? { created: r.created } : {}),
      ...(removed.length > 0
        ? { removed, note: `Removed slots ${removed.join(", ")}: runs that filled them no longer count, so people whose last run was one of them continue from their newest run of a remaining slot.` }
        : {}),
    });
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
      const order = whatsNext(views.map((v) => ({ id: v.id, doc: v.doc })), runs, workouts).map((e) => e.programId);
      const byId = new Map(views.map((v) => [v.id, v]));
      return ok({ person: who, programs: order.map((id) => describeProgram(byId.get(id)!, workouts, runs, who)) });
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
      if (!view) return fail(`No program "${id}". Use list_programs to find ids.`);
      const who = person ?? user;
      const { workouts, runs } = await progressOf(who, [view]);
      return ok(describeProgram(view, workouts, runs, who));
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
        "Apply edit ops to a program; it is live at once. All ops apply or none; an error names the failing op index (0-based).",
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

  // ---- reference resources ----
  server.registerResource("kinds", "worg://kinds", { title: "Block kinds", description: "Fields, presets and examples of every block kind", mimeType: "text/markdown" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: kindsReference() }],
  }));
  server.registerResource("muscle-groups", "worg://muscle-groups", { title: "Muscle groups", mimeType: "application/json" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(MUSCLE_GROUPS) }],
  }));
  server.registerResource(
    "equipment",
    "worg://equipment",
    { title: "Equipment in use", description: "Distinct equipment values of the active library", mimeType: "application/json" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(equipmentInUse(await library())) }] }),
  );

  return server;
}
