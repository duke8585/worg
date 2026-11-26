/**
 * Boundaries lint cannot express (module-map.md, "Enforced boundaries"). The import rules live in biome.json.
 * Writes to the workout tables exist only in worker/workouts.ts, so the write_token protocol has one home.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const WORKOUT_TABLES = ["workouts", "workout_revisions", "workout_exercises"];
const WRITE = new RegExp(String.raw`\b(insert\s+(or\s+\w+\s+)?into|update|delete\s+from)\s+["\x60]?(${WORKOUT_TABLES.join("|")})\b`, "i");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("boundaries", () => {
  it("the pattern catches the write forms it is meant to catch", () => {
    for (const sql of ["INSERT INTO workouts (id)", "insert or ignore into workout_exercises", "UPDATE workouts SET", "DELETE FROM workout_revisions"]) {
      expect(WRITE.test(sql), sql).toBe(true);
    }
    expect(WRITE.test("SELECT * FROM workouts")).toBe(false);
    expect(WRITE.test("INSERT INTO sessions")).toBe(false);
  });

  it("only worker/workouts.ts writes the workout tables", () => {
    const offenders = ["worker", "src", "shared"]
      .flatMap((d) => sourceFiles(join(root, d)))
      .map((p) => relative(root, p))
      .filter((p) => p !== join("worker", "workouts.ts"))
      .filter((p) => WRITE.test(readFileSync(join(root, p), "utf8")));
    expect(offenders).toEqual([]);
  });
});
