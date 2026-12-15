/**
 * Prints the seed as SQL for a remote D1 (staging, production): runs worker/seed.ts against a fresh in-memory
 * Miniflare D1 and dumps the resulting rows as INSERT statements. Loading SQL with `wrangler d1 execute --remote --file`
 * needs no seed route on the deployed Worker. Used by scripts/seed-remote.sh, which refuses a database with workouts.
 * Usage: node scripts/seed-sql.mjs <user> > seed.sql
 */
import { readdirSync, readFileSync } from "node:fs";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { runnerImport } from "vite";

const user = process.argv[2];
if (!user) throw new Error("usage: node scripts/seed-sql.mjs <user>");
const literal = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);

const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default { fetch: () => new Response('') }", d1Databases: ["DB"], compatibilityDate: "2026-10-01" }));
try {
  const db = await mf.getD1Database("DB");
  // Every migration, as the remote database has them all applied before it is seeded.
  const dir = new URL("../migrations/", import.meta.url);
  const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(f, dir), "utf8"));
  const migration = sql.join(";\n").replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
  await db.batch(migration.map((s) => db.prepare(s)));
  // Run seed.ts through Vite (TypeScript, extensionless imports); Miniflare stays a plain node import.
  const { module } = await runnerImport("./worker/seed.ts", { configFile: false });
  const report = await module.seed(db, user);
  if (report.workouts.failed.length > 0) throw new Error(`seed failed: ${JSON.stringify(report.workouts.failed)}`);
  if (report.programs.failed.length > 0) throw new Error(`seed failed: ${JSON.stringify(report.programs.failed)}`);
  // workouts and workout_revisions reference each other, and a remote file import checks FKs per statement. So each
  // workout goes in first as a draft holding its published doc, then the revisions, then the workout is set to its
  // real published state. Every statement leaves the CHECKs in 0001_init.sql satisfied.
  const out = [];
  const insert = (table, row) => {
    const cols = Object.keys(row);
    out.push(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((c) => literal(row[c])).join(", ")});`);
  };
  const rows = async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results;
  for (const row of await rows("exercises")) insert("exercises", row);
  const workouts = await rows("workouts");
  for (const w of workouts) insert("workouts", { ...w, published_revision_id: null, published_doc: null, draft_doc: w.draft_doc ?? w.published_doc });
  for (const row of await rows("workout_revisions")) insert("workout_revisions", row);
  for (const w of workouts) {
    out.push(`UPDATE workouts SET published_revision_id = ${literal(w.published_revision_id)}, published_doc = ${literal(w.published_doc)}, draft_doc = ${literal(w.draft_doc)} WHERE id = ${literal(w.id)};`);
  }
  for (const row of await rows("workout_exercises")) insert("workout_exercises", row);
  for (const row of await rows("programs")) insert("programs", row);
  process.stdout.write(`${out.join("\n")}\n`);
} finally {
  await mf.dispose();
}
