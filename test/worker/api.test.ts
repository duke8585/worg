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
    expect(await body(await call("/api/me", { as: "bob" }))).toEqual({ user: "bob", provider: null, repoUrl: null });
  });

  it("GET /api/me returns user, provider, repoUrl, and no-store cache header", async () => {
    const plain = await call("/api/me", { as: "alice", provider: "github" });
    expect(plain.headers.get("cache-control")).toBe("no-store");
    expect(await body(plain)).toEqual({ user: "alice", provider: "github", repoUrl: null });

    env.REPO_URL = "https://github.com/example/worg";
    const withRepo = await call("/api/me", { as: "alice", provider: "google" });
    expect(await body(withRepo)).toEqual({ user: "alice", provider: "google", repoUrl: "https://github.com/example/worg" });
  });

  it("slides the session: one older than a day is re-issued for 90 days preserving provider, a fresh one and logout are not", async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const withSession = async (ageMs: number, provider?: "google" | "github" | "dev") => ({
      as: null,
      headers: { cookie: `${SESSION_COOKIE}=${await signSession(TEST_SECRET, "alice", Date.now() - ageMs, provider)}` },
    });
    const renewed = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));

    const old = await call("/api/me", await withSession(2 * DAY_MS, "github"));
    expect(await body(old)).toEqual({ user: "alice", provider: "github", repoUrl: null });
    expect(renewed(old)).toMatch(/; Path=\/; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
    const value = renewed(old)!
      .split(";")[0]!
      .slice(SESSION_COOKIE.length + 1);
    const verified = await verifySession(value, TEST_SECRET);
    expect(verified?.expiresS).toBeGreaterThan(Date.now() / 1000 + (89.9 * DAY_MS) / 1000);
    expect(verified?.provider).toBe("github");
    expect(renewed(await call("/workouts", await withSession(2 * DAY_MS)))).toBeDefined();

    expect(renewed(await call("/api/me", await withSession(DAY_MS / 2)))).toBeUndefined();
    const logout = await call("/logout", { ...(await withSession(2 * DAY_MS)), method: "POST" });
    expect(logout.headers.getSetCookie()).toEqual([`${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
  });

  describe("Google callback", () => {
    const authEnv = { SESSION_SECRET: TEST_SECRET, GOOGLE_CLIENT_ID: "g-client", GOOGLE_CLIENT_SECRET: "g-secret", LOGINS: TEST_LOGINS };
    const get = (path: string, headers: Record<string, string> = {}) =>
      authRoutes(new Request(`${TEST_ORIGIN}${path}`, { headers }), authEnv) as Promise<Response>;
    const cookieValue = (res: Response, name: string): string | undefined => {
      const set = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
      return set?.split(";")[0]?.slice(name.length + 1);
    };
    const idToken = (claims: Record<string, unknown>): string =>
      ["{}", JSON.stringify(claims), "sig"].map((p) => b64url(new TextEncoder().encode(p))).join(".");

    async function googleLogin(email: string) {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const start = await get("/auth/google/start?next=/workouts");
      const sent = new URL(start.headers.get("location")!).searchParams;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json({ id_token: idToken({ iss: "https://accounts.google.com", aud: "g-client", nonce: sent.get("nonce"), email_verified: true, email }) }),
        ),
      );
      const res = await get(`/auth/google/callback?code=c&state=${sent.get("state")}`, { cookie: `${STATE_COOKIE}=${cookieValue(start, STATE_COOKIE)}` });
      return { res, session: await verifySession(cookieValue(res, SESSION_COOKIE), TEST_SECRET) };
    }

    it("logs in an allowlisted email as its household member with google provider", async () => {
      const { res, session } = await googleLogin("Alice@Example.com");
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/workouts");
      expect(session?.user).toBe("alice");
      expect(session?.provider).toBe("google");
    });
    it("dev login records dev provider in the session cookie", async () => {
      const devEnv = { SESSION_SECRET: TEST_SECRET, LOGINS: TEST_LOGINS, DEV_LOGIN: "true" };
      const res = (await authRoutes(
        new Request("http://localhost:8789/auth/dev", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ user: "alice", next: "/programs" }),
        }),
        devEnv,
      )) as Response;
      expect(res.status).toBe(303);
      const session = await verifySession(cookieValue(res, SESSION_COOKIE), TEST_SECRET);
      expect(session?.user).toBe("alice");
      expect(session?.provider).toBe("dev");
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

    const edit = await call(
      `/api/workouts/${w.id}/ops`,
      json("POST", { expectedVersion: 1, ops: [{ op: "addItems", blockId: "b4", exercises: ["side-plank"] }] }),
    );
    expect(edit.status).toBe(200);
    expect(await body(edit)).toMatchObject({ workout: { version: 2 }, created: ["i9"] });

    const stale = await call(`/api/workouts/${w.id}/ops`, json("POST", { expectedVersion: 1, ops: [{ op: "setMeta", name: "Lost" }] }, { as: "bob" }));
    expect(stale.status).toBe(409);
    expect(await body(stale)).toMatchObject({ error: "conflict", current: { version: 2, draft: { updatedBy: "alice" } } });

    const bad = await call(
      `/api/workouts/${w.id}/ops`,
      json("POST", {
        expectedVersion: 2,
        ops: [
          { op: "setMeta", name: "Ok" },
          { op: "removeItem", itemId: "i77" },
        ],
      }),
    );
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
    expect(await body(await call(`/api/workouts/${w.id}/archive`, json("POST", { expectedVersion: 2 })))).toMatchObject({
      workout: { version: 3, archivedAt: expect.any(String) },
    });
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

  it("programs: create, edit with removed slots, conflict, tagged session, snapshot next-up inputs", async () => {
    const w = await created();
    const pub = await body(await call(`/api/workouts/${w.id}/publish`, json("POST", { expectedVersion: 1 })));
    const res = await call(
      "/api/programs",
      json("POST", { program: { name: "Upper", rhythm: "Mon, Thu", slots: [{ workout: "upper-a", label: "A" }, "upper-a"] } }),
    );
    expect(res.status).toBe(201);
    expect(await body(res)).toMatchObject({ program: { id: "upper", version: 1, doc: { rhythm: "Mon, Thu", slotSeq: 2 } }, created: ["s1", "s2"] });
    expect((await call("/api/programs", json("POST", { program: { name: "Bad", slots: ["nope"] } }))).status).toBe(422);

    const edit = await call("/api/programs/upper/ops", json("POST", { expectedVersion: 1, ops: [{ op: "removeSlot", slotId: "s2" }] }));
    expect(await body(edit)).toMatchObject({ program: { version: 2 }, removed: ["s2"] });
    const stale = await call("/api/programs/upper/ops", json("POST", { expectedVersion: 1, ops: [{ op: "setMeta", name: "x" }] }));
    expect(stale.status).toBe(409);
    expect(await body(stale)).toMatchObject({ error: "conflict", current: { version: 2 } });

    const s = {
      id: crypto.randomUUID(),
      workoutId: w.id,
      revisionId: pub.workout.published.revisionId,
      finishedAt: "2026-12-12T18:40:00Z",
      program: { programId: "upper", slotId: "s1" },
    };
    expect((await call("/api/sessions", json("POST", s))).status).toBe(201);
    const ghost = await call("/api/sessions", json("POST", { ...s, id: crypto.randomUUID(), program: { programId: "upper", slotId: "s9" } }));
    expect(ghost.status).toBe(422);
    expect(await body(ghost)).toMatchObject({ error: "unknown_program" });
    expect((await call("/api/sessions?since=yesterday")).status).toBe(400);
    expect(await body(await call("/api/sessions?program_id=upper"))).toMatchObject([
      { id: s.id, finishedAt: "2026-12-12T18:40:00.000Z", program: { programId: "upper", slotId: "s1" } },
    ]);

    const snap = await body(await call("/api/snapshot"));
    expect(snap.programs).toMatchObject([{ id: "upper", version: 2 }]);
    expect(snap.myRuns).toEqual([{ sessionId: s.id, programId: "upper", slotId: "s1", finishedAt: "2026-12-12T18:40:00.000Z" }]);
    expect(snap.availability).toEqual({ "upper-a": { runnable: true, name: "Upper A", revisionId: pub.workout.published.revisionId } });
    expect((await body(await call("/api/snapshot", { as: "bob" }))).myRuns).toEqual([]);

    // An archived slot workout is not in the live lists; availability still says why it is skipped.
    const archived = await body(await call("/api/workouts/upper-a/archive", json("POST", { expectedVersion: 2 })));
    expect(archived).toMatchObject({ workout: { archivedAt: expect.any(String) } });
    expect((await body(await call("/api/snapshot"))).availability).toEqual({ "upper-a": { runnable: false, name: "Upper A", reason: "archived" } });

    expect(await body(await call("/api/programs/upper/archive", json("POST", { expectedVersion: 2 })))).toMatchObject({
      program: { archivedAt: expect.any(String) },
    });
    expect(await body(await call("/api/programs"))).toEqual([]);
    // Archived: not in `programs`, but its runs and slot workouts are, so a restore shows the right next slot at once.
    const archivedSnap = await body(await call("/api/snapshot"));
    expect(archivedSnap.programs).toEqual([]);
    expect(archivedSnap.archivedPrograms).toEqual([{ id: "upper", version: 3 }]);
    expect(archivedSnap.myRuns).toEqual([{ sessionId: s.id, programId: "upper", slotId: "s1", finishedAt: "2026-12-12T18:40:00.000Z" }]);
    expect(Object.keys(archivedSnap.availability)).toEqual(["upper-a"]);
    expect((await body(await call("/api/programs?include_archived=true"))).map((p: { id: string }) => p.id)).toEqual(["upper"]);
    // Like an archived workout, an archived program stays editable; the edit shows once it is restored.
    expect(await body(await call("/api/programs/upper/ops", json("POST", { expectedVersion: 3, ops: [{ op: "setMeta", rhythm: "Mon" }] })))).toMatchObject({
      program: { version: 4, archivedAt: expect.any(String), doc: { rhythm: "Mon" } },
    });
    expect(await body(await call("/api/programs/upper/unarchive", json("POST", { expectedVersion: 4 })))).toMatchObject({
      program: { version: 5, archivedAt: null },
    });
    expect((await call("/api/programs/nope")).status).toBe(404);
  });

  it("a stored doc newer than this Worker is a 503 newer_doc, not a crash", async () => {
    await local.db
      .prepare(
        "INSERT INTO workouts (id, draft_doc, draft_updated_by, draft_updated_at, write_token, created_by, created_at) VALUES ('future', ?1, 'bob', ?2, 't', 'bob', ?2)",
      )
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
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${TEST_ORIGIN}/mcp`,
    }).toString(),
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
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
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
    const res = await mcpApi.fetch(
      new Request(`${TEST_ORIGIN}/mcp`, { method: "POST", body: "{}" }) as never,
      env as never,
      { ...ctx(), props: { user: "eve" } } as never,
    );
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
      "archive_program",
      "archive_workout",
      "create_program",
      "create_workout",
      "discard_draft",
      "edit_program",
      "edit_workout",
      "fill_block",
      "get_exercise",
      "get_program",
      "get_workout",
      "list_programs",
      "list_sessions",
      "publish_workout",
      "put_exercise",
      "search_exercises",
      "search_workouts",
      "unarchive_exercise",
      "unarchive_program",
      "unarchive_workout",
    ]);
    expect(init.result.instructions).toContain("set its `rhythm`");
    expect(tools.find((t) => t.name === "create_program")!.description).toContain("You SHOULD set rhythm");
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

    const bad = await tool(token, "edit_workout", {
      id: "upper-a",
      expected_version: 2,
      ops: [
        { op: "setMeta", name: "x" },
        { op: "addItems", blockId: "b1", exercises: ["moon-walk"] },
      ],
    });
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
    expect((await tool(token, "search_exercises", { query: "push", include_archived: true })).data.exercises).toMatchObject([
      { id: "push-up", archived: true },
    ]);
    const u = await tool(token, "unarchive_exercise", { id: "push-up" });
    expect(u.data.exercise).toMatchObject({ id: "push-up" });
    expect(u.data.exercise.archived).toBeUndefined();
    expect((await tool(token, "unarchive_exercise", { id: "push-up" })).isError).toBeFalsy();
    expect((await tool(token, "search_exercises", { query: "push" })).data.exercises).toMatchObject([{ id: "push-up" }]);
    expect((await tool(token, "unarchive_exercise", { id: "nope" })).isError).toBe(true);
  });

  it("programs: create with rhythm, list_programs next-up per person, edit reports removed slots, archive_workout warns", async () => {
    const alice = await connect("alice");
    await tool(alice, "create_workout", { workout: UPPER_A });
    const pub = await tool(alice, "publish_workout", { id: "upper-a", expected_version: 1 });
    await tool(alice, "create_workout", { workout: { name: "Upper B", blocks: [{ kind: "emom", items: ["pull-up"] }] } });
    await tool(alice, "publish_workout", { id: "upper-b", expected_version: 1 });

    const c = await tool(alice, "create_program", {
      program: {
        name: "Upper",
        rhythm: "Mon A, Thu B",
        slots: [
          { workout: "upper-a", label: "A" },
          { workout: "upper-b", label: "B" },
        ],
      },
    });
    expect(c.isError).toBeFalsy();
    expect(c.data).toMatchObject({
      id: "upper",
      version: 1,
      rhythm: "Mon A, Thu B",
      mode: "loop",
      next: { person: "alice", state: "next", slot: "s1", label: "A", workout: "upper-a" },
    });
    expect(c.data.markdown).toContain("[s2] B: Upper B (upper-b)");
    const bad = await tool(alice, "create_program", { program: { name: "Typo", slots: ["upper-a", "upper-c"] } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("slot 1 failed");

    // Alice ran A from the program on her phone.
    const s = {
      id: crypto.randomUUID(),
      workoutId: "upper-a",
      revisionId: pub.data.published.revision_id,
      finishedAt: "2026-12-12T18:40:00.000Z",
      program: { programId: "upper", slotId: "s1" },
    };
    expect((await call("/api/sessions", json("POST", s))).status).toBe(201);

    const bob = await connect("bob");
    expect((await tool(bob, "list_programs", {})).data.programs).toMatchObject([{ id: "upper", next: { person: "bob", slot: "s1" } }]);
    expect((await tool(bob, "list_programs", { person: "alice" })).data.programs).toMatchObject([
      { id: "upper", next: { person: "alice", slot: "s2", workout_name: "Upper B", last: { slot: "s1", finished_at: "2026-12-12T18:40:00.000Z" } } },
    ]);
    expect((await tool(alice, "get_program", { id: "upper" })).data.next).toMatchObject({ slot: "s2" });
    const sessions = await tool(bob, "list_sessions", { program_id: "upper", since: "2026-12-01" });
    expect(sessions.data.sessions).toMatchObject([{ id: s.id, program_id: "upper", program_name: "Upper", slot_id: "s1" }]);

    const e = await tool(bob, "edit_program", {
      id: "upper",
      expected_version: 1,
      ops: [
        { op: "removeSlot", slotId: "s2" },
        { op: "addSlots", slots: ["upper-b"] },
      ],
    });
    expect(e.data).toMatchObject({ version: 2, created: ["s3"], removed: ["s2"], updated_by: "bob" });
    expect(e.data.note).toContain("no longer count");
    const stale = await tool(bob, "edit_program", { id: "upper", expected_version: 1, ops: [{ op: "setMeta", name: "x" }] });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("it is now version 2");

    expect((await tool(alice, "get_workout", { id: "upper-b" })).data.programs).toEqual([
      { id: "upper", name: "Upper", slots: [{ id: "s3", label: "slot 2" }] },
    ]);
    const archived = await tool(alice, "archive_workout", { id: "upper-b", expected_version: 2 });
    expect(archived.data.note).toContain("Still in Upper (slot 2)");
    expect((await tool(alice, "get_program", { id: "upper" })).data).toMatchObject({
      slots: [{ id: "s1" }, { id: "s3", unrunnable: "archived" }],
      next: { slot: "s1", skipped: [{ slot: "s3", reason: "archived" }] },
    });

    const a = await tool(alice, "archive_program", { id: "upper", expected_version: 2 });
    expect(a.data).toMatchObject({ archived: true, version: 3 });
    expect((await tool(alice, "list_programs", {})).data.programs).toEqual([]);
    expect((await tool(alice, "list_programs", { include_archived: true })).data.programs).toMatchObject([{ id: "upper", archived: true }]);
    expect((await tool(alice, "unarchive_program", { id: "upper", expected_version: 3 })).data).toMatchObject({ archived: false, version: 4 });
  });

  it("MCP repeats, undoes, moves a divider and preserves notes and slot identity", async () => {
    const client = await connect("alice");
    await tool(client, "create_workout", { workout: UPPER_A });
    await tool(client, "publish_workout", { id: "upper-a", expected_version: 1 });
    const id = "weeks";
    await tool(client, "create_program", { program: { name: "Weeks", notes: "Keep me", slots: ["upper-a", "upper-a"] } });
    const edit = async (expected_version: number, ...ops: unknown[]) => (await tool(client, "edit_program", { id, expected_version, ops })).data;
    const repeat = { op: "repeatAsWeeks", times: 2 };
    expect(await edit(1, repeat)).toMatchObject({ can_undo_repeat: true, notes: "Keep me" });
    expect(await edit(2, { op: "undoRepeat" })).toMatchObject({ removed: ["s3", "s4"], sections: [], can_undo_repeat: false });
    await edit(3, repeat);
    const sections = [
      { from: "s1", title: "Week 1" },
      { from: "s6", title: "Week 2", note: "Easy" },
    ];
    expect(await edit(4, { op: "setSections", sections })).toMatchObject({ sections, can_undo_repeat: false });
    const moved = await edit(5, { op: "moveSlot", slotId: "s5", to: 2, head: true });
    expect(moved.sections[1]).toEqual({ ...sections[1], from: "s5" });
    const read = await tool(client, "get_program", { id, inspect_slot: "s5" });
    expect(read.data.notes).toBe("Keep me");
    expect(read.data.inspection.effective).toEqual(read.data.inspection.published);
    expect((await tool(client, "get_program", { id, inspect_slot: "s3" })).isError).toBe(true);
  });

  it("program plans: create with sections at indexes, overrides with changes per slot, warnings after a write", async () => {
    const alice = await connect("alice");
    await tool(alice, "create_workout", { workout: UPPER_A });
    await tool(alice, "publish_workout", { id: "upper-a", expected_version: 1 });
    // UPPER_A: b1 timed (i1-i3), b2 superset db-floor-press i4 (4 x 8 @ 16kg) + trx-face-pull i5.
    const heavier = { op: "setPrescription", itemId: "i4", for: "db-floor-press", prescription: { targets: [{ reps: 8, kg: 18 }] } };
    const c = await tool(alice, "create_program", {
      program: {
        name: "Plan",
        mode: "once",
        slots: ["upper-a", { workout: "upper-a", note: "heavier", overrides: [heavier] }],
        sections: [
          { at: 0, title: "Week 1" },
          { at: 1, title: "Week 2", note: "go" },
        ],
      },
    });
    expect(c.isError).toBeFalsy();
    expect(c.data.warnings).toBeUndefined();
    expect(c.data.sections).toEqual([
      { from: "s1", title: "Week 1" },
      { from: "s2", title: "Week 2", note: "go" },
    ]);
    expect(c.data.slots[1]).toMatchObject({
      id: "s2",
      note: "heavier",
      overrides: [heavier],
      changes: [{ index: 0, describe: "DB floor press: 4 x 8 @ 16kg -> 4 x 8 @ 18kg", status: "applies" }],
    });
    expect(c.data.markdown).toContain("## Week 2 - go");
    expect(c.data.markdown).not.toContain("\n\n\n");
    expect(c.data.next).toMatchObject({ slot: "s1", section: { title: "Week 1", note: null } });

    expect(c.data.inspection).toBeUndefined();
    const inspected = await tool(alice, "get_program", { id: "plan", inspect_slot: "s2" });
    const { published, effective } = inspected.data.inspection;
    expect(published.blocks[1].items[0].targets[0].kg).toBe(16);
    expect(effective.blocks[1].items[0].targets[0].kg).toBe(18);
    expect(effective.blocks[1].items[1]).toEqual(published.blocks[1].items[1]);
    expect(inspected.data.slots[1].changes).toEqual(c.data.slots[1].changes);

    const badSection = await tool(alice, "create_program", { program: { name: "Bad", slots: ["upper-a"], sections: [{ at: 3, title: "W" }] } });
    expect(badSection.isError).toBe(true);
    expect(badSection.text).toContain("sections failed");
    const structural = await tool(alice, "edit_program", {
      id: "plan",
      expected_version: 1,
      ops: [{ op: "updateSlot", slotId: "s1", overrides: [{ op: "updateBlock", blockId: "b2", for: "sets", patch: { mode: "drop" } }] }],
    });
    expect(structural.isError).toBe(true);
    expect(structural.text).toContain("edit the workout instead");

    // A guard that does not match is saved anyway; the warning lists only what this write added.
    const wrong = { op: "setPrescription", itemId: "i5", for: "push-up", prescription: { targets: [{ reps: 10 }] } };
    const e = await tool(alice, "edit_program", { id: "plan", expected_version: 1, ops: [{ op: "updateSlot", slotId: "s1", overrides: [wrong] }] });
    expect(e.isError).toBeFalsy();
    expect(e.data).toMatchObject({
      version: 2,
      warnings: [{ slot: "s1", place: "Week 1 · #1", change: 0, status: "stale: written for Push-up, but that item is trx face pull" }],
    });
    expect(e.data.warnings_note).toContain("get_workout");
    // A later write that does not touch it: no warning, though get_program still shows it stale.
    const later = await tool(alice, "edit_program", { id: "plan", expected_version: 2, ops: [{ op: "setMeta", rhythm: "Mon, Thu" }] });
    expect(later.data.warnings).toBeUndefined();
    expect(later.data.slots[0].changes[0].status).toContain("stale:");

    // Round trip: get_program's overrides go back through updateSlot as they are (minus one).
    const read = await tool(alice, "get_program", { id: "plan" });
    const back = await tool(alice, "edit_program", {
      id: "plan",
      expected_version: 3,
      ops: [{ op: "updateSlot", slotId: "s2", overrides: [...read.data.slots[1].overrides, wrong].slice(0, 1) }],
    });
    expect(back.isError).toBeFalsy();
    expect(back.data.slots[1].overrides).toEqual([heavier]);

    // A workout edit that breaks the good override warns in edit_workout (draft) and publish_workout.
    const ew = await tool(alice, "edit_workout", { id: "upper-a", expected_version: 2, ops: [{ op: "removeItem", itemId: "i4" }] });
    expect(ew.data.override_warnings).toEqual([
      {
        program: "plan",
        program_name: "Plan",
        slot: "s2",
        place: "Week 2 · #1",
        change: 0,
        describe: "DB floor press: would set 8 reps @ 18kg",
        reason: "DB floor press was removed from this workout",
      },
    ]);
    const pw = await tool(alice, "publish_workout", { id: "upper-a", expected_version: 3 });
    expect(pw.data.override_warnings).toMatchObject([{ program: "plan", slot: "s2", reason: "DB floor press was removed from this workout" }]);
    expect(pw.data.override_warnings_note).toContain("Now that this version is published");
    const g = await tool(alice, "get_program", { id: "plan" });
    expect(g.data.slots[1].changes[0].status).toBe("stale: DB floor press was removed from this workout");
    expect(g.data.markdown).toContain("(stale: DB floor press was removed from this workout)");
    // Hostile stored values: get_program still answers, in words.
    const hostile = [
      { op: "setPrescription", itemId: "i5", for: "trx-face-pull", prescription: { sets: { toString: 1, valueOf: 1 }, targets: [null, { reps: -5 }] } },
      { op: "updateBlock", blockId: "b1", for: "timed", patch: { workSeconds: -1 } },
    ];
    // (The round trip above changed nothing, so the version is still 3.)
    const h = await tool(alice, "edit_program", { id: "plan", expected_version: 3, ops: [{ op: "updateSlot", slotId: "s1", overrides: hostile }] });
    expect(h.isError).toBeFalsy();
    const hg = await tool(alice, "get_program", { id: "plan" });
    expect(hg.data.slots[0].overrides).toEqual(hostile);
    expect(hg.data.slots[0].changes.map((c: { status: string }) => c.status)).toEqual([
      "stale: trx face pull (Sets): sets must be a number; target 1 is not valid; reps must be at least 1",
      "stale: Block 1 (Intervals): work time must be at least 5",
    ]);
    expect(hg.data.markdown).toContain("would set work -1s");
    // A repoint clears the slot's overrides, and the result says so.
    await tool(alice, "create_workout", { workout: { name: "Upper B", blocks: [{ kind: "emom", items: ["pull-up"] }] } });
    const rp = await tool(alice, "edit_program", { id: "plan", expected_version: 4, ops: [{ op: "updateSlot", slotId: "s1", workout: "upper-b" }] });
    expect(rp.data.cleared_overrides).toEqual([{ slot: "s1", place: "Week 1 · #1", was_workout: "upper-a", workout: "upper-b", dropped: 2 }]);
    expect(rp.data.slots[0].overrides).toBeUndefined();

    // Archived: every override reports the archive, as the app does.
    await tool(alice, "archive_workout", { id: "upper-a", expected_version: 4 });
    expect((await tool(alice, "get_program", { id: "plan" })).data.slots[1].changes[0].status).toBe("stale: the workout is archived");
  });

  it("create_workout names the failing block", async () => {
    const token = await connect("alice");
    const r = await tool(token, "create_workout", {
      workout: {
        name: "Typo",
        blocks: [
          { kind: "emom", items: ["pull-up"] },
          { kind: "emom", items: ["pul-up"] },
        ],
      },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("block 1 failed");
  });
});
