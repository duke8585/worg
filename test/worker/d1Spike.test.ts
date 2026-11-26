/**
 * Spike for rationale.md open question 7: the guarded-batch concurrency scheme in worker/workouts.ts relies on
 * (a) a D1 batch being atomic and (b) a lost race writing nothing. Runs against Miniflare's D1 (workerd's own
 * SQLite-backed implementation), not a fake, with migrations/0001_init.sql applied.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let mf: Miniflare;
let db: D1Database;

const migrationStatements = (): string[] =>
  readFileSync(resolve(import.meta.dirname, "../../migrations/0001_init.sql"), "utf8")
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: "export default { fetch: () => new Response('') }", d1Databases: ["DB"], compatibilityDate: "2026-10-01" }),
  );
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await db.batch(migrationStatements().map((s) => db.prepare(s)));
});
afterAll(async () => {
  await mf.dispose();
});

const NOW = "2026-11-26T12:00:00.000Z";

beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM workout_exercises"), db.prepare("DELETE FROM workouts")]);
  await db
    .prepare(
      "INSERT INTO workouts (id, draft_doc, version, write_token, created_by, created_at) VALUES ('w1', '{\"v\":0}', 1, 'seed', 'alice', ?)",
    )
    .bind(NOW)
    .run();
  await db
    .prepare(
      "INSERT INTO workout_exercises (workout_id, layer, block_id, item_id, block_position, block_kind, variant, exercise_id) VALUES ('w1', 'draft', 'b1', 'i1', 0, 'sets', 'straight', 'seed-exercise')",
    )
    .run();
});

const count = async (sql: string): Promise<number> => (await db.prepare(sql).first<{ n: number }>())!.n;

describe("(a) a D1 batch is atomic", () => {
  it("rolls back earlier statements when a later one fails", async () => {
    const attempt = db.batch([
      db.prepare("UPDATE workouts SET draft_doc = '{\"v\":1}', version = version + 1 WHERE id = 'w1'"),
      db.prepare(
        "INSERT INTO workout_exercises (workout_id, layer, block_id, item_id, block_position, block_kind, exercise_id) VALUES ('w1', 'draft', 'b1', 'i2', 0, 'sets', 'x')",
      ),
      // Violates CHECK (published_revision_id IS NOT NULL OR draft_doc IS NOT NULL).
      db.prepare("UPDATE workouts SET draft_doc = NULL WHERE id = 'w1'"),
    ]);
    await expect(attempt).rejects.toThrow(/CHECK constraint failed/);
    const row = await db.prepare("SELECT draft_doc, version FROM workouts WHERE id = 'w1'").first();
    expect(row).toEqual({ draft_doc: '{"v":0}', version: 1 });
    expect(await count("SELECT count(*) AS n FROM workout_exercises")).toBe(1);
  });
});

/** The edit batch exactly as worker/workouts.ts's header describes it: version-guarded UPDATE, then token-guarded companions. */
const editBatch = (writer: string, expectedVersion: number, token: string) => {
  const guard = "EXISTS (SELECT 1 FROM workouts WHERE id = ?1 AND write_token = ?2)";
  const rows = JSON.stringify([{ blockId: "b1", itemId: `i-${writer}`, blockPosition: 0, blockKind: "sets", variant: "drop", exerciseId: `ex-${writer}` }]);
  return db.batch([
    db
      .prepare("UPDATE workouts SET draft_doc = ?3, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?4")
      .bind("w1", token, JSON.stringify({ writer }), expectedVersion),
    db.prepare(`DELETE FROM workout_exercises WHERE workout_id = ?1 AND layer = 'draft' AND ${guard}`).bind("w1", token),
    db
      .prepare(
        `INSERT INTO workout_exercises (workout_id, layer, block_id, item_id, block_position, block_kind, variant, exercise_id)
         SELECT ?1, 'draft', json_extract(value, '$.blockId'), json_extract(value, '$.itemId'), json_extract(value, '$.blockPosition'),
                json_extract(value, '$.blockKind'), json_extract(value, '$.variant'), json_extract(value, '$.exerciseId')
         FROM json_each(?3) WHERE ${guard}`,
      )
      .bind("w1", token, rows),
  ]);
};

describe("(b) two writers against the same expected version", () => {
  it("exactly one wins; the loser's guarded companion statements change nothing", async () => {
    for (let round = 0; round < 25; round++) {
      const version = (await db.prepare("SELECT version FROM workouts WHERE id = 'w1'").first<{ version: number }>())!.version;
      const [a, b] = await Promise.all([editBatch("a", version, crypto.randomUUID()), editBatch("b", version, crypto.randomUUID())]);
      const changes = (r: D1Result[]) => r.map((s) => s.meta.changes);
      const winners = [a, b].filter((r) => r[0]!.meta.changes === 1);
      expect(winners, `round ${round}: ${JSON.stringify([changes(a), changes(b)])}`).toHaveLength(1);
      const loser = winners[0] === a ? b : a;
      const winner = winners[0] === a ? "a" : "b";
      expect(changes(loser), `round ${round}`).toEqual([0, 0, 0]);
      const doc = (await db.prepare("SELECT draft_doc, version FROM workouts WHERE id = 'w1'").first<{ draft_doc: string; version: number }>())!;
      expect(doc).toEqual({ draft_doc: JSON.stringify({ writer: winner }), version: version + 1 });
      const index = await db.prepare("SELECT item_id, exercise_id FROM workout_exercises WHERE workout_id = 'w1'").all();
      expect(index.results).toEqual([{ item_id: `i-${winner}`, exercise_id: `ex-${winner}` }]);
    }
  });
});
