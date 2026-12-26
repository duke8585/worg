/**
 * Worker tests run the worker code in node against Miniflare's D1 and KV (workerd's own implementations, reached
 * through Miniflare's proxies), with every file in migrations/ applied in order. Same approach as d1Spike.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import type { Library } from "../../shared/exercise";
import { type AuthProvider, signSession, type User } from "../../worker/session";

const MIGRATIONS = resolve(import.meta.dirname, "../../migrations");

export const migrationStatements = (): string[] =>
  readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(resolve(MIGRATIONS, f), "utf8"))
    .join(";\n")
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

export type Local = { mf: Miniflare; db: D1Database; kv: KVNamespace };

export async function startLocal(): Promise<Local> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default { fetch: () => new Response('') }",
      d1Databases: ["DB"],
      kvNamespaces: ["OAUTH_KV"],
      compatibilityDate: "2026-10-01",
    }),
  );
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const kv = (await mf.getKVNamespace("OAUTH_KV")) as unknown as KVNamespace;
  await db.batch(migrationStatements().map((s) => db.prepare(s)));
  return { mf, db, kv };
}

/** Empty every table. workouts and workout_revisions reference each other, so the FK check waits for the commit. */
export async function resetDb(db: D1Database): Promise<void> {
  await db.batch(
    [
      "PRAGMA defer_foreign_keys = ON",
      "DELETE FROM sessions",
      "DELETE FROM programs",
      "DELETE FROM workout_exercises",
      "DELETE FROM workout_revisions",
      "DELETE FROM workouts",
      "DELETE FROM exercises",
    ].map((s) => db.prepare(s)),
  );
}

/** Store a test library as rows, ids and timestamps as given. */
export async function seedLibrary(db: D1Database, lib: Library): Promise<void> {
  await db.batch(
    [...lib.values()].map((e) =>
      db
        .prepare(
          `INSERT INTO exercises (id, name, groups_json, tags_json, equipment_json, intensity, side_mode, links_json, created_at, updated_at, archived_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10)`,
        )
        .bind(
          e.id,
          e.name,
          JSON.stringify(e.groups),
          JSON.stringify(e.tags),
          JSON.stringify(e.equipment),
          e.intensity,
          e.sideMode,
          JSON.stringify(e.links),
          e.updatedAt,
          e.archivedAt,
        ),
    ),
  );
}

export const TEST_SECRET = "test-session-secret";
export const TEST_LOGINS = { alice: { google: "alice@example.com", github: "4242" }, bob: {} };
export const TEST_ORIGIN = "https://worg.example";

/** `as`: the session user to send (default alice), or null for no session cookie. */
export type AuthedInit = RequestInit & { as?: User | null; provider?: AuthProvider };

export async function authedRequest(url: string, { as = "alice", provider, ...init }: AuthedInit = {}): Promise<Request> {
  const req = new Request(url, init);
  if (as) req.headers.append("cookie", `worg_session=${await signSession(TEST_SECRET, as, Date.now(), provider)}`);
  return req;
}
