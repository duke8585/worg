/**
 * MCP tools. Same shape as fridge-door worker/mcp.ts: one stateless McpServer per request, bound to
 * the OAuth user, so Claude acts as that household member. Every workout write goes through
 * workoutStore (worker/workouts.ts); this file only maps tool input -> store call -> tool result.
 *
 * Kind documentation in descriptions is GENERATED from the registry (kindsReference()), so adding a
 * kind updates what Claude is told without touching this file.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { EquipmentSchema, ExerciseIdSchema, ExerciseInputSchema, MuscleGroupSchema } from "../shared/exercise";
import { FillRequestSchema } from "../shared/fillers";
import { BlockIdSchema } from "../shared/kinds/kind";
import { BlockKindSchema, kindsReference } from "../shared/kinds/registry";
import { WorkoutDocInputSchema } from "../shared/workout/doc";
import { EditOpSchema } from "../shared/workout/ops";
import type { WorkoutStore } from "./workouts";

export type McpContext = { db: D1Database; user: string; origin: string; store: WorkoutStore };

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const WorkoutId = z.string().min(1).max(80).describe("Workout id, from search_workouts");
const Version = z.number().int().positive().describe("The `version` from your last get_workout/edit result. A stale version is rejected with the current workout; re-read and redo your change.");

function serverInstructions(user: string): string {
  return [
    `worg is a household workout organizer. You act as ${user}; every change is attributed to ${user}.`,
    "A workout is a list of typed blocks (free, timed, emom, amrap, sets). Read the worg://kinds resource or get_workout's `kinds` before writing blocks.",
    "New workouts are drafts. Edits always go to the draft; the household runs the published version until publish_workout.",
    "Prefer edit_workout with small ops over rewriting. Blocks and items have short ids (b2, i7) shown by get_workout.",
    "Exercise ids are slugs from search_exercises. Unknown ids are rejected; never invent one, create it with put_exercise if the user wants it.",
    "Sessions are read-only for you: list_sessions shows what was run and the comments people left.",
  ].join("\n");
}

export function createWorgServer({ user, store }: McpContext): McpServer {
  const server = new McpServer({ name: "worg", version: "1.0.0" }, { instructions: serverInstructions(user) });

  // ---- exercises ----
  server.registerTool(
    "search_exercises",
    {
      description: "Find exercises. Every query word must match the name, a muscle group, a tag or an equipment value. Filters AND together. Archived exercises are excluded unless include_archived.",
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        groups: z.array(MuscleGroupSchema).optional(),
        equipment: z.array(EquipmentSchema).optional(),
        tags: z.array(z.string()).optional(),
        include_archived: z.boolean().default(false),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      annotations: READ,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "get_exercise",
    { description: "One exercise with all fields, its updated_at (for put_exercise) and the workouts using it (from the index).", inputSchema: z.object({ id: ExerciseIdSchema }), annotations: READ },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "put_exercise",
    {
      description: "Create an exercise (omit expected_updated_at; id is derived from the name) or replace one (pass id and the updated_at you read). Renames propagate to every workout.",
      inputSchema: z.object({ id: ExerciseIdSchema.optional(), expected_updated_at: z.string().optional(), exercise: ExerciseInputSchema }),
      annotations: WRITE,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "archive_exercise",
    { description: "Soft-delete. Workouts that use it keep working and show it as archived. Fillers and search skip it.", inputSchema: z.object({ id: ExerciseIdSchema }), annotations: WRITE },
    async () => {
      throw new Error("not implemented");
    },
  );

  // ---- workouts ----
  server.registerTool(
    "search_workouts",
    {
      description: "List workouts. layer 'published' = the run list, 'draft' = pending drafts. Filter by name words, an exercise used, a block kind, or a variant (e.g. kind 'sets' + variant 'drop').",
      inputSchema: z.object({
        layer: z.enum(["published", "draft"]).default("published"),
        query: z.string().max(200).optional(),
        exercise: ExerciseIdSchema.optional(),
        kind: BlockKindSchema.optional(),
        variant: z.string().optional(),
        max_minutes: z.number().int().positive().optional(),
      }),
      annotations: READ,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "get_workout",
    {
      description: "One workout: version, published doc + revision id, draft doc (if any), a markdown rendering with block/item ids, estimated duration, and publish problems of the draft.",
      inputSchema: z.object({ id: WorkoutId }),
      annotations: READ,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "create_workout",
    {
      description: `Create a new workout as a DRAFT from a full description. Blocks use the authoring form: \`kind\` or \`preset\`, kind fields, and items as exercise ids or {exercise, ...prescription}. Defaults fill anything omitted.\n\n${kindsReference()}`,
      inputSchema: z.object({ workout: WorkoutDocInputSchema }),
      annotations: WRITE,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "edit_workout",
    {
      description: [
        "Apply edit ops to the workout's draft (created from the published version if none). All ops apply or none; an error names the failing op index.",
        "Ops: setMeta, addBlock{at?, block}, removeBlock{blockId}, moveBlock{blockId,to}, updateBlock{blockId, patch}, changeKind{blockId, kind|preset},",
        "addItems{blockId, exercises, at?}, removeItem{itemId}, moveItem{itemId, toBlockId, at?}, replaceItem{itemId, exercise}, setPrescription{itemId, prescription}.",
        "To rewrite most of a workout, removeBlock + addBlock in one call.",
        "",
        kindsReference(),
      ].join("\n"),
      inputSchema: z.object({ id: WorkoutId, expected_version: Version, ops: z.array(EditOpSchema).min(1).max(50) }),
      annotations: WRITE,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "fill_block",
    {
      description: "Add exercises to a block of the draft. random: balanced pick across the given muscle groups, no duplicates within the workout when enough exist. search: top matches for a query. Returns the edited workout and the added item ids.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version, block_id: BlockIdSchema, fill: FillRequestSchema }),
      annotations: WRITE,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "publish_workout",
    {
      description: "Publish the draft: it becomes the version people run, and a revision is recorded. Fails with a list of problems if the draft is incomplete (e.g. a block without exercises). Publishing with no draft is a no-op.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: WRITE,
    },
    async () => {
      throw new Error("not implemented");
    },
  );
  server.registerTool(
    "discard_draft",
    {
      description: "Throw away the draft and keep the published version. On a workout that was never published, this archives it.",
      inputSchema: z.object({ id: WorkoutId, expected_version: Version }),
      annotations: { ...WRITE, destructiveHint: true },
    },
    async () => {
      throw new Error("not implemented");
    },
  );

  // ---- sessions ----
  server.registerTool(
    "list_sessions",
    {
      description: "Finished sessions, newest first: who, which workout and revision, when, and their comment. Default: everyone in the household, last 30 days.",
      inputSchema: z.object({
        person: z.string().optional(),
        workout_id: WorkoutId.optional(),
        since: z.iso.date().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      annotations: READ,
    },
    async () => {
      throw new Error("not implemented");
    },
  );

  // TODO: resource worg://kinds -> kindsReference(); worg://muscle-groups from the const list;
  //   worg://equipment -> equipmentInUse(library) (derived from data, no list in code).
  return server;
}
