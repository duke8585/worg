/**
 * Boundaries lint cannot express (module-map.md, "Enforced boundaries"). The import rules live in biome.json.
 * Each table set has one writer module: worker/workouts.ts for the workout tables (so the write_token protocol has one
 * home), worker/programs.ts for programs (so the version guard has one home).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const OWNERS: Record<string, string> = {
  workouts: join("worker", "workouts.ts"),
  workout_revisions: join("worker", "workouts.ts"),
  workout_exercises: join("worker", "workouts.ts"),
  programs: join("worker", "programs.ts"),
};
const writes = (tables: readonly string[]) => new RegExp(String.raw`\b(insert\s+(or\s+\w+\s+)?into|update|delete\s+from)\s+["\x60]?(${tables.join("|")})\b`, "i");
const WRITE = writes(Object.keys(OWNERS));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("boundaries", () => {
  it("the pattern catches the write forms it is meant to catch", () => {
    for (const sql of ["INSERT INTO workouts (id)", "insert or ignore into workout_exercises", "UPDATE workouts SET", "DELETE FROM workout_revisions", "UPDATE programs SET"]) {
      expect(WRITE.test(sql), sql).toBe(true);
    }
    expect(WRITE.test("SELECT * FROM workouts")).toBe(false);
    expect(WRITE.test("INSERT INTO sessions")).toBe(false);
    expect(WRITE.test("SELECT 1 FROM programs WHERE id = ?8")).toBe(false);
  });

  it("each table set is written only by its owner", () => {
    const files = ["worker", "src", "shared"].flatMap((d) => sourceFiles(join(root, d))).map((p) => relative(root, p));
    const offenders = Object.entries(OWNERS).flatMap(([table, owner]) =>
      files.filter((p) => p !== owner && writes([table]).test(readFileSync(join(root, p), "utf8"))).map((p) => `${p} writes ${table}`),
    );
    expect(offenders).toEqual([]);
  });
});
