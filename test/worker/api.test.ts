/**
 * The whole Worker (OAuthProvider -> login gate -> Hono REST, and /mcp) in node, against Miniflare's D1 and KV.
 * The OAuth dance and the RPC helpers follow fridge-door's test/worker/mcp.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { UPPER_A } from "../../shared/workout/examples";
import { authRoutes } from "../../worker/auth";
import worker, { mcpApi } from "../../worker/index";
import { b64url, SESSION_COOKIE, STATE_COOKIE, signSession, type User, verifySession } from "../../worker/session";
import { LIB } from "../shared/fixtures";
import { type AuthedInit, authedRequest, type Local, resetDb, seedLibrary, startLocal, TEST_LOGINS, TEST_ORIGIN, TEST_SECRET } from "./miniflare";

let local: Local;
let env: Record<string, unknown>;

beforeAll(async () => {
  local = await startLocal();
});
afterAll(async () => {
  await local.mf.dispose();
});
beforeEach(async () => {
  await resetDb(local.db);
  await seedLibrary(local.db, LIB);
  const assets = { fetch: async () => new Response("asset") } as unknown as Fetcher;
  env = { DB: local.db, OAUTH_KV: local.kv, ASSETS: assets, SESSION_SECRET: TEST_SECRET, LOGINS: TEST_LOGINS, MCP_RESOURCE: `${TEST_ORIGIN}/mcp` };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ctx = (): ExecutionContext => ({ waitUntil: () => {}, passThroughOnException: () => {}, props: {} }) as unknown as ExecutionContext;
const call = async (path: string, init: AuthedInit = {}): Promise<Response> =>
  (await worker.fetch((await authedRequest(`${TEST_ORIGIN}${path}`, init)) as never, env as never, ctx())) as Response;
const json = (method: string, body: unknown, extra: AuthedInit = {}): AuthedInit => ({
  ...extra,
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
// biome-ignore lint/suspicious/noExplicitAny: test responses are inspected loosely
const body = async (res: Response): Promise<any> => res.json();

describe("login gate", () => {
  it("without a session: 401 JSON for /api, redirect for pages, 401 for assets, manifest public", async () => {
    const api = await call("/api/workouts", { as: null });
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: "auth_required" });
    const nav = await call("/workouts/upper-a", { as: null, headers: { accept: "text/html" } });
    expect(nav.status).toBe(302);
    expect(nav.headers.get("location")).toBe("/login?next=%2Fworkouts%2Fupper-a");
    expect((await call("/assets/index-abc.js", { as: null })).status).toBe(401);
    expect(await (await call("/manifest.webmanifest", { as: null })).text()).toBe("asset");
    expect(await (await call("/assets/index-abc.js")).text()).toBe("asset");
  });

  it("a forged cookie or a user removed from LOGINS gets nothing", async () => {
    const forged = await call("/api/me", { as: null, headers: { cookie: `${SESSION_COOKIE}=alice.9999999999.${"A".repeat(43)}` } });
    expect(forged.status).toBe(401);
    env.LOGINS = { bob: {} };
    expect((await call("/api/me", { as: "alice" })).status).toBe(401);
    expect(await body(await call("/api/me", { as: "bob" }))).toEqual({ user: "bob" });
  });

  it("slides the session: one older than a day is re-issued for 90 days, a fresh one and logout are not", async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const withSession = async (ageMs: number) => ({ as: null, headers: { cookie: `${SESSION_COOKIE}=${await signSession(TEST_SECRET, "alice", Date.now() - ageMs)}` } });
    const renewed = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));

    const old = await call("/api/me", await withSession(2 * DAY_MS));
    expect(await body(old)).toEqual({ user: "alice" });
    expect(renewed(old)).toMatch(/; Path=\/; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
    const value = renewed(old)!.split(";")[0]!.slice(SESSION_COOKIE.length + 1);
    expect((await verifySession(value, TEST_SECRET))?.expiresS).toBeGreaterThan(Date.now() / 1000 + 89.9 * DAY_MS / 1000);
    expect(renewed(await call("/workouts", await withSession(2 * DAY_MS)))).toBeDefined();

    expect(renewed(await call("/api/me", await withSession(DAY_MS / 2)))).toBeUndefined();
    const logout = await call("/logout", { ...(await withSession(2 * DAY_MS)), method: "POST" });
    expect(logout.headers.getSetCookie()).toEqual([`${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
  });

  describe("Google callback", () => {
    const authEnv = { SESSION_SECRET: TEST_SECRET, GOOGLE_CLIENT_ID: "g-client", GOOGLE_CLIENT_SECRET: "g-secret", LOGINS: TEST_LOGINS };
    const get = (path: string, headers: Record<string, string> = {}) => authRoutes(new Request(`${TEST_ORIGIN}${path}`, { headers }), authEnv) as Promise<Response>;
    const cookieValue = (res: Response, name: string): string | undefined => {
      const set = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
      return set?.split(";")[0]?.slice(name.length + 1);
    };
    const idToken = (claims: Record<string, unknown>): string => ["{}", JSON.stringify(claims), "sig"].map((p) => b64url(new TextEncoder().encode(p))).join(".");

    async function googleLogin(email: string) {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const start = await get("/auth/google/start?next=/workouts");
      const sent = new URL(start.headers.get("location")!).searchParams;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ id_token: idToken({ iss: "https://accounts.google.com", aud: "g-client", nonce: sent.get("nonce"), email_verified: true, email }) })),
      );
      const res = await get(`/auth/google/callback?code=c&state=${sent.get("state")}`, { cookie: `${STATE_COOKIE}=${cookieValue(start, STATE_COOKIE)}` });
      return { res, session: (await verifySession(cookieValue(res, SESSION_COOKIE), TEST_SECRET))?.user ?? null };
    }

    it("logs in an allowlisted email as its household member", async () => {
      const { res, session } = await googleLogin("Alice@Example.com");
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/workouts");
      expect(session).toBe("alice");
    });
    it("rejects an email that is not in LOGINS", async () => {
      const { res, session } = await googleLogin("stranger@example.com");
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("stranger@example.com is not allowed to use worg");
      expect(session).toBeNull();
    });
  });
});

describe("REST", () => {
  async function created(): Promise<{ id: string; version: number }> {
    const res = await call("/api/workouts", json("POST", { workout: UPPER_A }));
    expect(res.status).toBe(201);
    const { workout } = await body(res);
    return { id: workout.id, version: workout.version };
  }

  it("create, edit with ops, conflict, op error, publish, run list", async () => {
    const w = await created();
    expect(w).toEqual({ id: "upper-a", version: 1 });

    const edit = await call(`/api/workouts/${w.id}/ops`, json("POST", { expectedVersion: 1, ops: [{ op: "addItems", blockId: "b4", exercises: ["side-plank"] }] }));
    expect(edit.status).toBe(200);
    expect(await body(edit)).toMatchObject({ workout: { version: 2 }, created: ["i9"] });

    const stale = await call(`/api/workouts/${w.id}/ops`, json("POST", { expectedVersion: 1, ops: [{ op: "setMeta", name: "Lost" }] }, { as: "bob" }));
    expect(stale.status).toBe(409);
    expect(await body(stale)).toMatchObject({ error: "conflict", current: { version: 2, draft: { updatedBy: "alice" } } });

    const bad = await call(`/api/workouts/${w.id}/ops`, json("POST", { expectedVersion: 2, ops: [{ op: "setMeta", name: "Ok" }, { op: "removeItem", itemId: "i77" }] }));
    expect(bad.status).toBe(422);
    expect(await body(bad)).toEqual({ error: "invalid_op", opIndex: 1, message: "no item i77" });

    const malformed = await call(`/api/workouts/${w.id}/ops`, json("POST", { expectedVersion: 2, ops: [{ op: "removeBlock", blockId: "x" }] }));
    expect(malformed.status).toBe(400);
    expect((await body(malformed)).issues[0].path).toBe("ops.0.blockId");

    expect(await body(await call("/api/workouts"))).toEqual([]);
    const pub = await call(`/api/workouts/${w.id}/publish`, json("POST", { expectedVersion: 2 }));
    expect(pub.status).toBe(200);
    expect(await body(pub)).toMatchObject({ workout: { version: 3, draft: null, published: { publishedBy: "alice" } } });
    expect((await body(await call("/api/workouts"))).map((x: { id: string }) => x.id)).toEqual(["upper-a"]);
    expect((await body(await call("/api/workouts?layer=published&kind=sets&variant=drop"))).length).toBe(1);
  });

  it("publish of an incomplete draft lists problems; discard of a never-published workout archives it", async () => {
    const res = await call("/api/workouts", json("POST", { workout: { name: "Half done", blocks: [{ kind: "amrap" }] } }));
    const { workout } = await body(res);
    const pub = await call(`/api/workouts/${workout.id}/publish`, json("POST", { expectedVersion: 1 }));
    expect(pub.status).toBe(422);
    expect(await body(pub)).toMatchObject({ error: "not_publishable", problems: [{ blockId: "b1" }] });
    const discard = await call(`/api/workouts/${workout.id}/discard`, json("POST", { expectedVersion: 1 }));
    expect(await body(discard)).toMatchObject({ workout: { archivedAt: expect.any(String) } });
    expect(await body(await call("/api/workouts?layer=draft"))).toEqual([]);
  });

  it("archive and unarchive, with archived workouts findable on request", async () => {
    const w = await created();
    await call(`/api/workouts/${w.id}/publish`, json("POST", { expectedVersion: 1 }));
    expect(await body(await call(`/api/workouts/${w.id}/archive`, json("POST", { expectedVersion: 2 })))).toMatchObject({ workout: { version: 3, archivedAt: expect.any(String) } });
    expect(await body(await call("/api/workouts"))).toEqual([]);
    expect((await body(await call("/api/workouts?include_archived=true"))).map((x: { id: string }) => x.id)).toEqual(["upper-a"]);
    expect((await call(`/api/workouts/${w.id}/unarchive`, json("POST", { expectedVersion: 2 }))).status).toBe(409);
    const u = await call(`/api/workouts/${w.id}/unarchive`, json("POST", { expectedVersion: 3 }));
    expect(await body(u)).toMatchObject({ workout: { version: 4, archivedAt: null } });
    expect((await body(await call("/api/workouts"))).map((x: { id: string }) => x.id)).toEqual(["upper-a"]);
  });

  it("sessions: person from the login, replay is a duplicate, wrong revision is 422", async () => {
    const w = await created();
    const pub = await body(await call(`/api/workouts/${w.id}/publish`, json("POST", { expectedVersion: 1 })));
    const s = { id: crypto.randomUUID(), workoutId: w.id, revisionId: pub.workout.published.revisionId, finishedAt: "2026-11-26T18:00:00.000Z" };
    const first = await call("/api/sessions", json("POST", { ...s, person: "alice" }, { as: "bob" }));
    expect(first.status).toBe(201);
    expect((await call("/api/sessions", json("POST", s, { as: "bob" }))).status).toBe(200);
    expect((await call("/api/sessions", json("POST", { ...s, id: crypto.randomUUID(), revisionId: 999 }))).status).toBe(422);
    expect(await body(await call("/api/sessions"))).toMatchObject([{ id: s.id, person: "bob" }]);
  });

  it("exercises and the offline snapshot", async () => {
    const res = await call("/api/exercises?groups=chest,triceps&q=push");
    expect((await body(res)).map((e: { id: string }) => e.id)).toEqual(["push-up"]);
    const createdEx = await call("/api/exercises", json("POST", { name: "Turkish get-up", groups: ["core", "shoulders"], equipment: ["Kettle Bell"] }));
    expect(await body(createdEx)).toMatchObject({ id: "turkish-get-up", equipment: ["kettle-bell"] });
    expect((await call("/api/exercises/turkish-get-up/archive", { method: "POST" })).status).toBe(200);
    await created();
    const snap = await body(await call("/api/snapshot"));
    expect(snap.user).toBe("alice");
    expect(snap.exercises).toHaveLength(LIB.size + 1);
    expect(snap.workouts.map((w: { id: string }) => w.id)).toEqual(["upper-a"]);
  });

  it("exercise archive and unarchive, idempotent; archived ones searchable on request", async () => {
    const ids = async (q: string) => (await body(await call(`/api/exercises${q}`))).map((e: { id: string }) => e.id);
    expect(await body(await call("/api/exercises/push-up/archive", { method: "POST" }))).toMatchObject({ id: "push-up", archivedAt: expect.any(String) });
    expect(await ids("?q=push")).toEqual([]);
    expect(await ids("?q=push&include_archived=true")).toEqual(["push-up"]);
    const u = await call("/api/exercises/push-up/unarchive", { method: "POST" });
    expect(await body(u)).toMatchObject({ id: "push-up", archivedAt: null });
    expect((await call("/api/exercises/push-up/unarchive", { method: "POST" })).status).toBe(200);
    expect(await ids("?q=push")).toEqual(["push-up"]);
    expect((await call("/api/exercises/nope/unarchive", { method: "POST" })).status).toBe(404);
  });

  it("a stored doc newer than this Worker is a 503 newer_doc, not a crash", async () => {
    await local.db
      .prepare("INSERT INTO workouts (id, draft_doc, draft_updated_by, draft_updated_at, write_token, created_by, created_at) VALUES ('future', ?1, 'bob', ?2, 't', 'bob', ?2)")
      .bind(JSON.stringify({ schemaVersion: 99, name: "From the future", blocks: [] }), "2026-11-26T00:00:00.000Z")
      .run();
    const res = await call("/api/workouts/future");
    expect(res.status).toBe(503);
    expect(await body(res)).toMatchObject({ error: "newer_doc" });
  });
});

// ---------- MCP over OAuth ----------

const REDIRECT = "https://client.example/callback";
const cookiesOf = (res: Response): string =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function connect(as: User): Promise<string> {
  const reg = await call("/register", {
    as: null,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude", token_endpoint_auth_method: "none" }),
  });
  expect(reg.status).toBe(201);
  const clientId = ((await reg.json()) as { client_id: string }).client_id;
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    state: "st",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${TEST_ORIGIN}/mcp`,
  });
  const page = await call(`/authorize?${params}`, { as });
  const html = await page.text();
  expect(html).toContain(`as <strong>${as}</strong>`);
  const handle = html.match(/name="handle" value="([^"]+)"/)![1]!;
  const approved = await call("/authorize", {
    as,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookiesOf(page) },
    body: new URLSearchParams({ handle, user: as, action: "approve" }).toString(),
  });
  expect(approved.status).toBe(302);
  const code = new URL(approved.headers.get("location")!).searchParams.get("code")!;
  const token = await call("/token", {
    as: null,
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: `${TEST_ORIGIN}/mcp` }).toString(),
  });
  expect(token.status).toBe(200);
  return ((await token.json()) as { access_token: string }).access_token;
}

// biome-ignore lint/suspicious/noExplicitAny: JSON-RPC results are inspected loosely
type RpcResult = { result?: any; error?: { code: number; message: string } };

async function rpc(token: string, method: string, params: unknown = {}): Promise<RpcResult> {
  const res = await call("/mcp", {
    as: null,
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const data = res.headers.get("content-type")?.includes("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .at(-1)!
    : text;
  return JSON.parse(data) as RpcResult;
}

// biome-ignore lint/suspicious/noExplicitAny: structured tool output is inspected loosely
async function tool(token: string, name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string; data: any }> {
  const { result, error } = await rpc(token, "tools/call", { name, arguments: args });
  if (error) throw new Error(`${name}: ${error.message}`);
  return { isError: result.isError, text: (result.content as { text: string }[]).map((c) => c.text).join("\n"), data: result.structuredContent };
}

describe("MCP", () => {
  it("rejects /mcp without a token, and a grant for someone no longer in LOGINS", async () => {
    expect((await call("/mcp", { as: null, method: "POST", body: "{}" })).status).toBe(401);
    expect((await call("/mcp", { as: "alice", method: "POST", body: "{}" })).status).toBe(401);
    const res = await mcpApi.fetch(new Request(`${TEST_ORIGIN}/mcp`, { method: "POST", body: "{}" }) as never, env as never, { ...ctx(), props: { user: "eve" } } as never);
    expect(res.status).toBe(403);
  });

  it("lists the tools with the generated kinds reference, and instructions naming the user", async () => {
    const token = await connect("bob");
    const init = await rpc(token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result.instructions).toContain("You act as bob");
    const { result } = await rpc(token, "tools/list");
    const tools = result.tools as { name: string; description: string }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "archive_exercise",
      "archive_workout",
      "create_workout",
      "discard_draft",
      "edit_workout",
      "fill_block",
      "get_exercise",
      "get_workout",
      "list_sessions",
      "publish_workout",
      "put_exercise",
      "search_exercises",
      "search_workouts",
      "unarchive_exercise",
      "unarchive_workout",
    ]);
    const edit = tools.find((t) => t.name === "edit_workout")!;
    expect(edit.description).toContain("### Sets");
    expect(edit.description).toContain("`drop` (Drop set");
    const kinds = await rpc(token, "resources/read", { uri: "worg://kinds" });
    expect(kinds.result.contents[0].text).toContain("## Block kinds");
  });

  it("Claude's authoring loop: create, edit, stale edit, op error, publish; attributed to the token's user", async () => {
    const token = await connect("bob");
    const c = await tool(token, "create_workout", { workout: UPPER_A });
    expect(c.isError).toBeFalsy();
    expect(c.data).toMatchObject({ id: "upper-a", version: 1, status: "draft, never published", draft: { updated_by: "bob", publish_problems: [] } });
    expect(c.data.markdown).toContain("[b3]");

    const e = await tool(token, "edit_workout", {
      id: "upper-a",
      expected_version: 1,
      ops: [
        { op: "replaceItem", itemId: "i5", exercise: "pull-up" },
        { op: "setPrescription", itemId: "i4", prescription: { targets: [{ reps: 6, kg: 18 }] } },
      ],
    });
    expect(e.isError).toBeFalsy();
    expect(e.data.version).toBe(2);
    expect(e.data.markdown).toContain("6 @ 18kg");

    const stale = await tool(token, "edit_workout", { id: "upper-a", expected_version: 1, ops: [{ op: "setMeta", name: "Lost" }] });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("it is now version 2");

    const bad = await tool(token, "edit_workout", { id: "upper-a", expected_version: 2, ops: [{ op: "setMeta", name: "x" }, { op: "addItems", blockId: "b1", exercises: ["moon-walk"] }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("op 1 failed");
    expect(bad.text).toContain("moon-walk");

    const p = await tool(token, "publish_workout", { id: "upper-a", expected_version: 2 });
    expect(p.data).toMatchObject({ version: 3, status: "published", published: { published_by: "bob" } });

    const found = await tool(token, "search_workouts", { kind: "sets", variant: "drop" });
    expect(found.data.workouts).toMatchObject([{ id: "upper-a", has_draft: false }]);
    const ex = await tool(token, "get_exercise", { id: "pull-up" });
    expect(ex.data.used_by).toEqual([{ id: "upper-a", name: "Upper A", layer: "published" }]);
  });

  it("archive_workout and unarchive_workout round trip; search_workouts finds archived ones on request", async () => {
    const token = await connect("alice");
    await tool(token, "create_workout", { workout: UPPER_A });
    await tool(token, "publish_workout", { id: "upper-a", expected_version: 1 });
    const a = await tool(token, "archive_workout", { id: "upper-a", expected_version: 2 });
    expect(a.data).toMatchObject({ version: 3, status: "archived" });
    expect((await tool(token, "search_workouts", {})).data.workouts).toEqual([]);
    const found = await tool(token, "search_workouts", { include_archived: true });
    expect(found.data.workouts).toMatchObject([{ id: "upper-a", archived: true }]);
    const u = await tool(token, "unarchive_workout", { id: "upper-a", expected_version: 3 });
    expect(u.data).toMatchObject({ version: 4, status: "published" });
    expect((await tool(token, "search_workouts", {})).data.workouts).toMatchObject([{ id: "upper-a", archived: false }]);
  });

  it("archive_exercise and unarchive_exercise round trip; search_exercises finds archived ones on request", async () => {
    const token = await connect("alice");
    expect((await tool(token, "archive_exercise", { id: "push-up" })).data).toMatchObject({ exercise: { id: "push-up", archived: true } });
    expect((await tool(token, "search_exercises", { query: "push" })).data.exercises).toEqual([]);
    expect((await tool(token, "search_exercises", { query: "push", include_archived: true })).data.exercises).toMatchObject([{ id: "push-up", archived: true }]);
    const u = await tool(token, "unarchive_exercise", { id: "push-up" });
    expect(u.data.exercise).toMatchObject({ id: "push-up" });
    expect(u.data.exercise.archived).toBeUndefined();
    expect((await tool(token, "unarchive_exercise", { id: "push-up" })).isError).toBeFalsy();
    expect((await tool(token, "search_exercises", { query: "push" })).data.exercises).toMatchObject([{ id: "push-up" }]);
    expect((await tool(token, "unarchive_exercise", { id: "nope" })).isError).toBe(true);
  });

  it("create_workout names the failing block", async () => {
    const token = await connect("alice");
    const r = await tool(token, "create_workout", { workout: { name: "Typo", blocks: [{ kind: "emom", items: ["pull-up"] }, { kind: "emom", items: ["pul-up"] }] } });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("block 1 failed");
  });
});
