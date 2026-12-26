/**
 * REST API for the SPA. Every workout write goes through workoutStore (worker/workouts.ts), every program write through
 * programStore (worker/programs.ts); this file maps request -> store call -> JSON, the same way mcp.ts maps tool input.
 */
import { type Context, Hono } from "hono";
import { z } from "zod";
import { ExerciseFilterSchema, findExercises } from "../shared/fillers";
import { ExerciseInputSchema, type Library } from "../shared/exercise";
import { ProgramDocInputSchema } from "../shared/program/doc";
import { ProgramOpSchema } from "../shared/program/ops";
import { currentRuns } from "../shared/program/progress";
import { SessionInputSchema } from "../shared/session";
import { WorkoutDocInputSchema } from "../shared/workout/doc";
import { EditOpSchema } from "../shared/workout/ops";
import { NewerDocError, StoredDocError } from "../shared/storedDoc";
import { type AuthEnv, authRoutes, devLoginEnabled, PUBLIC_PATHS, renewedSessionCookie, requestUser, sessionInfo, unauthenticated } from "./auth";
import { archiveExercise, createExercise, type ExerciseWrite, getExercise, loadLibrary, replaceExercise, unarchiveExercise } from "./exercises";
import type { AuthProvider, User } from "./session";
import { seed } from "./seed";
import { knownWorkoutIds, type ProgramStore, type ProgramWrite, programStore, slotAvailability } from "./programs";
import { latestRuns, listSessions, recordSession } from "./sessions";
import { type WorkoutStore, workoutStore, type WriteResult } from "./workouts";

export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Optional link to the source repository, shown as a GitHub icon in the top bar (wrangler.jsonc vars). */
  REPO_URL?: string;
} & AuthEnv;
type Env = {
  Bindings: Bindings;
  Variables: { user: User; provider: AuthProvider | null; library: () => Promise<Library>; store: WorkoutStore; programs: ProgramStore };
};

/** Loads once per request: a write and the view it returns share one read of the library. */
export function memo<T>(load: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => {
    p ??= load();
    return p;
  };
}

const app = new Hono<Env>().basePath("/api");

/** The acting user comes from the session cookie, never from the client. */
app.use("*", async (c, next) => {
  const info = await sessionInfo(c.req.raw, c.env);
  if (!info) return c.json({ error: "auth_required" }, 401, { "cache-control": "no-store" });
  const { user, provider } = info;
  const library = memo(() => loadLibrary(c.env.DB));
  c.set("user", user);
  c.set("provider", provider);
  c.set("library", library);
  c.set("store", workoutStore(c.env.DB, { user, via: "app" }, library));
  c.set(
    "programs",
    programStore(
      c.env.DB,
      { user, via: "app" },
      memo(() => knownWorkoutIds(c.env.DB)),
    ),
  );
  await next();
});

app.onError((err, c) => {
  // A doc written by a newer build than this Worker (a rollback): the data is fine, this deploy is too old.
  if (err instanceof NewerDocError) return c.json({ error: "newer_doc", message: err.message }, 503);
  if (err instanceof StoredDocError) {
    console.error(err);
    return c.json({ error: "corrupt_doc", message: err.message }, 500);
  }
  console.error(err);
  return c.json({ error: "internal", message: err.message }, 500);
});

const now = (): string => new Date().toISOString();

/** Parse a JSON body with a zod schema, or answer 400 with the issues (paths name the op index, e.g. `ops.2.blockId`). */
async function parseBody<T>(c: Context<Env>, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, res: c.json({ error: "validation", issues: [{ path: "", message: "Invalid JSON" }] }, 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, res: c.json({ error: "validation", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400) };
  }
  return { ok: true, data: parsed.data };
}

/** One mapping from store results to HTTP, so every workout route answers conflicts and op errors alike. */
function written(c: Context<Env>, r: WriteResult, okStatus: 200 | 201 = 200): Response {
  if (r.ok) return c.json({ workout: r.view, ...(r.created ? { created: r.created } : {}) }, okStatus);
  switch (r.reason) {
    case "conflict":
      return c.json({ error: "conflict", current: r.current }, 409);
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "invalid_op":
      return c.json({ error: "invalid_op", opIndex: r.error.opIndex, message: r.error.message }, 422);
    case "not_publishable":
      return c.json({ error: "not_publishable", problems: r.problems }, 422);
  }
}

/** The program twin of `written`: same statuses, plus the slot ids an edit created and removed. */
function programWritten(c: Context<Env>, r: ProgramWrite, okStatus: 200 | 201 = 200): Response {
  if (r.ok) return c.json({ program: r.view, ...(r.created ? { created: r.created } : {}), ...(r.removed ? { removed: r.removed } : {}) }, okStatus);
  switch (r.reason) {
    case "conflict":
      return c.json({ error: "conflict", current: r.current }, 409);
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "invalid_op":
      return c.json({ error: "invalid_op", opIndex: r.error.opIndex, message: r.error.message }, 422);
  }
}

function exerciseWritten(c: Context<Env>, r: ExerciseWrite): Response {
  if (r.ok) return c.json(r.exercise);
  if (r.reason === "conflict") return c.json({ error: "conflict", current: r.current }, 409);
  return c.json({ error: "not_found" }, 404);
}

const Versioned = z.object({ expectedVersion: z.number().int().positive() });
const list = (s: string | undefined): string[] => (s ? s.split(",").filter(Boolean) : []);

// ---------- identity ----------
app.get("/me", (c) =>
  c.json(
    {
      user: c.get("user"),
      provider: c.get("provider"),
      repoUrl: c.env.REPO_URL || null,
    },
    200,
    { "cache-control": "no-store" },
  ),
);

/**
 * Everything the SPA caches for offline use: the library (archived included, workouts may reference them), every live
 * workout, every live program, the login's newest run per current program slot (`myRuns`), and `availability`: runnable
 * or why not for every live workout and every workout a slot points at (worker/programs.ts slotAvailability).
 * `myRuns` and `availability` cover archived programs too, so restoring one shows the right next slot at once;
 * `archivedPrograms` (ids and versions) lets the SPA ignore an edit ack older than an archive made elsewhere.
 */
app.get("/snapshot", async (c) => {
  const store = c.get("store");
  const user = c.get("user");
  const [lib, published, drafts, everyProgram, runs] = await Promise.all([
    c.get("library")(),
    store.list({ layer: "published" }),
    store.list({ layer: "draft" }),
    c.get("programs").list({ includeArchived: true }),
    latestRuns(c.env.DB, user),
  ]);
  const workouts = new Map([...published, ...drafts].map((w) => [w.id, w]));
  const availability = await slotAvailability(store, everyProgram, [...workouts.values()]);
  const programs = everyProgram.filter((p) => p.archivedAt === null);
  return c.json({
    user,
    exercises: [...lib.values()],
    workouts: [...workouts.values()],
    programs,
    archivedPrograms: everyProgram.filter((p) => p.archivedAt !== null).map((p) => ({ id: p.id, version: p.version })),
    myRuns: currentRuns(everyProgram, runs),
    availability: Object.fromEntries(availability),
  });
});

// ---------- exercises ----------
/** `q` searches name, groups, tags, equipment; `groups`, `equipment`, `tags` are comma lists (any-of); filters AND together. */
app.get("/exercises", async (c) => {
  const filter = ExerciseFilterSchema.safeParse({
    groups: list(c.req.query("groups")),
    equipment: list(c.req.query("equipment")),
    tags: list(c.req.query("tags")),
  });
  if (!filter.success) return c.json({ error: "validation", issues: filter.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
  return c.json(findExercises(await c.get("library")(), c.req.query("q") ?? "", filter.data, c.req.query("include_archived") === "true"));
});

app.get("/exercises/:id", async (c) => {
  const e = await getExercise(c.env.DB, c.req.param("id"));
  return e ? c.json(e) : c.json({ error: "not_found" }, 404);
});

app.post("/exercises", async (c) => {
  const body = await parseBody(c, ExerciseInputSchema);
  if (!body.ok) return body.res;
  return c.json(await createExercise(c.env.DB, body.data, c.get("user"), now()), 201);
});

app.put("/exercises/:id", async (c) => {
  const body = await parseBody(c, z.object({ expectedUpdatedAt: z.string(), exercise: ExerciseInputSchema }));
  if (!body.ok) return body.res;
  return exerciseWritten(c, await replaceExercise(c.env.DB, c.req.param("id"), body.data.expectedUpdatedAt, body.data.exercise, c.get("user"), now()));
});

app.post("/exercises/:id/archive", async (c) => exerciseWritten(c, await archiveExercise(c.env.DB, c.req.param("id"), c.get("user"), now())));
app.post("/exercises/:id/unarchive", async (c) => exerciseWritten(c, await unarchiveExercise(c.env.DB, c.req.param("id"), c.get("user"), now())));

// ---------- workouts ----------
app.get("/workouts", async (c) => {
  const layer = c.req.query("layer") ?? "published";
  if (layer !== "published" && layer !== "draft") return c.json({ error: "validation", issues: [{ path: "layer", message: "published or draft" }] }, 400);
  const q = (k: string) => c.req.query(k) || undefined;
  const includeArchived = c.req.query("include_archived") === "true";
  return c.json(await c.get("store").list({ layer, exercise: q("exercise"), kind: q("kind"), variant: q("variant"), query: q("q"), includeArchived }));
});

app.get("/workouts/:id", async (c) => {
  const w = await c.get("store").get(c.req.param("id"));
  return w ? c.json(w) : c.json({ error: "not_found" }, 404);
});

app.post("/workouts", async (c) => {
  const body = await parseBody(c, z.object({ workout: WorkoutDocInputSchema }));
  if (!body.ok) return body.res;
  return written(c, await c.get("store").create(body.data.workout), 201);
});

app.post("/workouts/:id/ops", async (c) => {
  const body = await parseBody(c, Versioned.extend({ ops: z.array(EditOpSchema).min(1).max(50) }));
  if (!body.ok) return body.res;
  return written(c, await c.get("store").edit(c.req.param("id"), body.data.expectedVersion, body.data.ops));
});

app.post("/workouts/:id/publish", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return written(c, await c.get("store").publish(c.req.param("id"), body.data.expectedVersion));
});

app.post("/workouts/:id/discard", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return written(c, await c.get("store").discardDraft(c.req.param("id"), body.data.expectedVersion));
});

app.post("/workouts/:id/archive", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return written(c, await c.get("store").archive(c.req.param("id"), body.data.expectedVersion));
});

app.post("/workouts/:id/unarchive", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return written(c, await c.get("store").unarchive(c.req.param("id"), body.data.expectedVersion));
});

/** Maintenance after an index-shape change (migrations/0001_init.sql, workout_exercises). Safe to rerun. */
app.post("/admin/reindex", async (c) => c.json(await c.get("store").rebuildIndex()));

/**
 * Local dev only (same gate as the dev login: DEV_LOGIN=true and a loopback host): import the EB seed (worker/seed.ts) as
 * the logged-in user. Idempotent. `npm run seed` calls it. Answers 404 anywhere else, so a deployed Worker has no seed route.
 */
app.post("/dev/seed", async (c) => {
  if (!devLoginEnabled(new URL(c.req.url), c.env)) return c.json({ error: "not_found" }, 404);
  return c.json(await seed(c.env.DB, c.get("user")));
});

// ---------- programs ----------
/** Live programs by name; `include_archived=true` adds the archived ones. */
app.get("/programs", async (c) => c.json(await c.get("programs").list({ includeArchived: c.req.query("include_archived") === "true" })));

app.get("/programs/:id", async (c) => {
  const p = await c.get("programs").get(c.req.param("id"));
  return p ? c.json(p) : c.json({ error: "not_found" }, 404);
});

app.post("/programs", async (c) => {
  const body = await parseBody(c, z.object({ program: ProgramDocInputSchema }));
  if (!body.ok) return body.res;
  return programWritten(c, await c.get("programs").create(body.data.program), 201);
});

app.post("/programs/:id/ops", async (c) => {
  const body = await parseBody(c, Versioned.extend({ ops: z.array(ProgramOpSchema).min(1).max(50) }));
  if (!body.ok) return body.res;
  return programWritten(c, await c.get("programs").edit(c.req.param("id"), body.data.expectedVersion, body.data.ops));
});

app.post("/programs/:id/archive", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return programWritten(c, await c.get("programs").archive(c.req.param("id"), body.data.expectedVersion));
});

app.post("/programs/:id/unarchive", async (c) => {
  const body = await parseBody(c, Versioned);
  if (!body.ok) return body.res;
  return programWritten(c, await c.get("programs").unarchive(c.req.param("id"), body.data.expectedVersion));
});

// ---------- sessions ----------
app.get("/sessions", async (c) => {
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
  const q = (k: string) => c.req.query(k);
  const since = q("since");
  if (since !== undefined && Number.isNaN(Date.parse(since)))
    return c.json({ error: "validation", issues: [{ path: "since", message: "a date or datetime" }] }, 400);
  return c.json(await listSessions(c.env.DB, { person: q("person"), workoutId: q("workout_id"), programId: q("program_id"), since, limit }));
});

const RECORD_ERRORS = {
  revision_mismatch: "revisionId is not a revision of workoutId",
  unknown_program: "program is not a program, or slotId was never one of its slots",
} as const;

/** The outbox replays this until it gets 200/201; a 422 stays visible in the UI instead of retrying. */
app.post("/sessions", async (c) => {
  const body = await parseBody(c, SessionInputSchema);
  if (!body.ok) return body.res;
  const r = await recordSession(c.env.DB, c.get("user"), body.data, now());
  if ("error" in r) return c.json({ error: r.error, message: RECORD_ERRORS[r.error] }, 422);
  return c.json(r, r.stored === "new" ? 201 : 200);
});

app.notFound((c) => c.json({ error: "not_found" }, 404));

/**
 * Everything that is not OAuth or MCP (see index.ts). Login covers the static assets too
 * (assets.run_worker_first: true). /api goes to Hono and everything else to the assets binding,
 * which still applies the SPA fallback (deep links get index.html).
 */
async function route(req: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (pathname === "/api" || pathname.startsWith("/api/")) return app.fetch(req, env, ctx);
  if (PUBLIC_PATHS.has(pathname) || (await requestUser(req, env))) return env.ASSETS.fetch(req);
  return unauthenticated(req);
}

export const appHandler = {
  async fetch(req, env, ctx) {
    const handled = await authRoutes(req, env);
    if (handled) return handled;
    const [res, renewed] = await Promise.all([route(req, env, ctx), renewedSessionCookie(req, env)]);
    if (!renewed) return res;
    const out = new Response(res.body, res);
    out.headers.append("set-cookie", renewed);
    return out;
  },
} satisfies ExportedHandler<Bindings>;
