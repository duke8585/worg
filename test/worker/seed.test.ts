/** U3 seed: every EB exercise imports, every EB preset builds, publishes and compiles; reseeding changes nothing. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type ExerciseId, libraryOf } from "../../shared/exercise";
import { applyOverrides } from "../../shared/program/overrides";
import { compileTimeline, DEFAULT_READY_SECONDS } from "../../shared/runner/compile";
import { buildDoc } from "../../shared/workout/ops";
import { loadLibrary } from "../../worker/exercises";
import worker from "../../worker/index";
import { knownWorkoutIds, programStore } from "../../worker/programs";
import { EB_EQUIPMENT_TAGS, EB_GROUP_OVERRIDES, EB_TIMER, ebExercise, ebPresetDoc, ebPrograms, SEED_RHYTHM, seed } from "../../worker/seed";
import { EB_EXERCISES, EB_PRESETS } from "../../worker/seedData";
import { workoutStore } from "../../worker/workouts";
import { authedRequest, type Local, resetDb, startLocal, TEST_LOGINS, TEST_SECRET } from "./miniflare";

let local: Local;
beforeAll(async () => {
  local = await startLocal();
});
afterAll(async () => {
  await local.mf.dispose();
});
beforeEach(async () => {
  await resetDb(local.db);
});

const ebLib = libraryOf(EB_EXERCISES.map((e) => ({ ...ebExercise(e).input, id: ebExercise(e).id, archivedAt: null, updatedAt: "2026-11-27T00:00:00.000Z" })));

describe("EB exercise mapping (pure)", () => {
  it("every EB exercise parses, keeps its id, and moves equipment tags to equipment", () => {
    expect(EB_EXERCISES.length).toBeGreaterThan(100);
    for (const e of EB_EXERCISES) {
      const { id, input } = ebExercise(e);
      expect(id).toBe(e.id);
      expect(input.name).toBe(e.name);
      expect(input.sideMode).toBe(e.sideMode ?? "single");
      expect(input.intensity).toBe(e.intensity ?? "work");
      expect(input.tags.some((t) => EB_EQUIPMENT_TAGS.has(t))).toBe(false);
      expect(new Set(input.equipment)).toEqual(new Set(e.tags.filter((t) => EB_EQUIPMENT_TAGS.has(t))));
    }
    expect(new Set(EB_EXERCISES.map((e) => e.id)).size).toBe(EB_EXERCISES.length);
  });

  it("gives the overridden EB exercises worg's finer muscle groups", () => {
    for (const id of Object.keys(EB_GROUP_OVERRIDES)) expect(EB_EXERCISES.some((e) => e.id === id)).toBe(true);
    expect(ebLib.get("db-hammer-curl" as ExerciseId)?.groups).toEqual(["biceps", "forearms"]);
    expect(ebLib.get("toe-yoga-splits" as ExerciseId)?.groups).toEqual(["feet"]);
    expect(ebLib.get("db-floor-press" as ExerciseId)?.groups).toEqual(EB_EXERCISES.find((e) => e.id === "db-floor-press")?.groups);
  });

  it("db-floor-press carries dumbbell equipment", () => {
    expect(ebLib.get("db-floor-press" as ExerciseId)?.equipment).toContain("dumbbell");
  });
});

describe("EB preset mapping (pure)", () => {
  it.each(EB_PRESETS.map((p) => [p.id, p] as const))("%s builds and compiles to one work segment per exercise", (_id, preset) => {
    const { input, missing } = ebPresetDoc(preset, ebLib);
    expect(missing).toEqual([]);
    const built = buildDoc(input, ebLib);
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    expect(built.doc.blocks).toHaveLength(1);
    const timeline = compileTimeline(built.doc, ebLib, 0);
    const work = timeline.segments.filter((s) => s.role === "work");
    expect(work).toHaveLength(preset.exerciseIds.length);
    for (const s of work) {
      expect(s.clock).toEqual({ type: "countdown", seconds: EB_TIMER.workSeconds });
      const leftRight = ebLib.get(s.lines[0]!.exercise)!.sideMode === "leftRight";
      expect(s.cues.some((c) => c.sound === "switch" && c.at === EB_TIMER.workSeconds / 2)).toBe(leftRight);
    }
    // Rests between exercises, none after the last.
    expect(timeline.segments).toHaveLength(2 * preset.exerciseIds.length - 1);
    // EB play order: stable sort by intensity.
    const rank = { warmup: 0, work: 1, peak: 2 };
    const ranks = work.map((s) => rank[ebLib.get(s.lines[0]!.exercise)!.intensity]);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });
});

describe("EB programs (pure)", () => {
  it("pairs the A/B presets into four loop programs, A before B, each with a rhythm", () => {
    expect(ebPrograms(EB_PRESETS)).toEqual(
      ["Lower + Core", "Upper", "Mobility", "HIIT"].map((name) => ({
        name,
        rhythm: SEED_RHYTHM,
        mode: "loop",
        slots: [
          { workout: `${name === "Lower + Core" ? "lower-core" : name.toLowerCase()}-a`, label: "A" },
          { workout: `${name === "Lower + Core" ? "lower-core" : name.toLowerCase()}-b`, label: "B" },
        ],
      })),
    );
    expect(ebPrograms([{ id: "x", name: "Solo", focus: "", exerciseIds: [] }])).toEqual([]);
  });
});

describe("seed against D1", () => {
  it("imports every exercise and publishes every preset under its EB id, with revisions from 'seed'", async () => {
    const report = await seed(local.db, "alice");
    expect(report.exercises).toEqual({ inserted: EB_EXERCISES.length, existing: 0 });
    expect(report.workouts.failed).toEqual([]);
    expect(report.workouts.missingExercises).toEqual({});
    expect(report.workouts.published).toEqual([...EB_PRESETS.map((p) => p.id), "hinge-burpees"]);

    const lib = await loadLibrary(local.db);
    expect(lib.size).toBe(EB_EXERCISES.length);
    const store = workoutStore(local.db, { user: "alice", via: "app" }, async () => lib);
    const published = await store.list({ layer: "published" });
    expect(published.map((w) => w.id).sort()).toEqual([...EB_PRESETS.map((p) => p.id), "hinge-burpees"].sort());
    for (const w of published) {
      expect(w.draft).toBeNull();
      expect(compileTimeline(w.published!.doc, lib, DEFAULT_READY_SECONDS).segments.length).toBeGreaterThan(0);
    }
    const { results } = await local.db.prepare("SELECT DISTINCT source FROM workout_revisions").all<{ source: string }>();
    expect(results).toEqual([{ source: "seed" }]);

    expect(report.programs).toEqual({ created: ["lower-core", "upper", "mobility", "hiit", "3-week-plan"], existing: [], failed: [] });
    const programs = await programStore(local.db, { user: "alice", via: "app" }, () => knownWorkoutIds(local.db)).list();
    expect(programs.map((p) => [p.id, p.doc.slots.map((s) => s.workout)])).toContainEqual(["upper", ["upper-a", "upper-b"]]);

    // The plan demo: 3 weeks as sections; week 2's change applies, week 3 has one that applies and one that is stale.
    const plan = programs.find((p) => p.id === "3-week-plan")!.doc;
    expect(plan.sections?.map((s) => s.title)).toEqual(["Week 1", "Week 2", "Week 3"]);
    const hinge = published.find((w) => w.id === "hinge-burpees")!.published!.doc;
    const week2 = applyOverrides(hinge, plan.slots[3]!.overrides!, lib);
    expect(week2.results.map((r) => [r.ok, r.describe])).toEqual([[true, "Jefferson curl: 3 x 8 @ 8kg -> 3 x 8 @ 12kg"]]);
    expect(applyOverrides(hinge, plan.slots[6]!.overrides!, lib).results.map((r) => r.ok)).toEqual([true, false]);
  });

  it("is idempotent: a second run inserts and publishes nothing and keeps edits", async () => {
    await seed(local.db, "alice");
    await local.db.prepare("UPDATE exercises SET name = 'Cat-cow (edited)' WHERE id = 'cat-cow'").run();
    const again = await seed(local.db, "bob");
    expect(again.exercises).toEqual({ inserted: 0, existing: EB_EXERCISES.length });
    expect(again.workouts.published).toEqual([]);
    expect(again.workouts.existing).toEqual([...EB_PRESETS.map((p) => p.id), "hinge-burpees"]);
    expect(again.programs).toEqual({ created: [], existing: ["lower-core", "upper", "mobility", "hiit", "3-week-plan"], failed: [] });
    const { results } = await local.db.prepare("SELECT COUNT(*) AS n FROM workout_revisions").all<{ n: number }>();
    expect(results[0]!.n).toBe(EB_PRESETS.length + 1);
    expect((await loadLibrary(local.db)).get("cat-cow" as ExerciseId)?.name).toBe("Cat-cow (edited)");
  });

  it("leaves a user's draft at a preset id unpublished", async () => {
    const lib = await loadLibrary(local.db);
    const mine = await workoutStore(local.db, { user: "alice", via: "app" }, async () => lib).create({ name: "Lower + Core A", blocks: [] });
    expect(mine.ok && mine.view.id).toBe("lower-core-a");
    const report = await seed(local.db, "alice");
    expect(report.workouts.existing).toEqual(["lower-core-a"]);
    expect(report.workouts.published).not.toContain("lower-core-a");
    const after = await workoutStore(local.db, { user: "alice", via: "app" }, loadLibrary.bind(null, local.db)).get("lower-core-a");
    expect(after?.published).toBeNull();
    expect(after?.draft?.doc.blocks).toEqual([]);
  });

  it("the dev route seeds only with DEV_LOGIN on a loopback host", async () => {
    const env = { DB: local.db, OAUTH_KV: local.kv, ASSETS: {} as Fetcher, SESSION_SECRET: TEST_SECRET, LOGINS: TEST_LOGINS, MCP_RESOURCE: "http://localhost:8789/mcp" };
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
    const post = async (origin: string, devLogin: string | undefined) =>
      (await worker.fetch((await authedRequest(`${origin}/api/dev/seed`, { method: "POST" })) as never, { ...env, DEV_LOGIN: devLogin } as never, ctx)) as Response;
    expect((await post("https://worg.example", "true")).status).toBe(404);
    expect((await post("http://localhost:8789", undefined)).status).toBe(404);
    const ok = await post("http://localhost:8789", "true");
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { workouts: { published: string[] } }).workouts.published).toHaveLength(EB_PRESETS.length + 1);
  });
});
