import { describe, expect, it } from "vitest";
import { compareWorkouts, DEFAULT_SORT, nextSort, type Sort } from "../../src/lib/workoutSort";

const w = (name: string, createdAt: string, publishedAt: string) => ({ doc: { name }, createdAt, publishedAt });
const LIST = [
  w("Push A", "2026-11-03T00:00:00.000Z", "2026-11-05T00:00:00.000Z"),
  w("legs", "2026-11-01T00:00:00.000Z", "2026-11-20T00:00:00.000Z"),
  w("Core", "2026-11-10T00:00:00.000Z", "2026-11-10T00:00:00.000Z"),
  // A seeded pair: same timestamps, so the name decides.
  w("Seed B", "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"),
  w("Seed A", "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"),
];
const names = (sort: Sort) => [...LIST].sort(compareWorkouts(sort)).map((x) => x.doc.name);

describe("compareWorkouts", () => {
  it("defaults to last publish, newest first, ties by name", () => {
    expect(names(DEFAULT_SORT)).toEqual(["legs", "Core", "Push A", "Seed A", "Seed B"]);
  });
  it("sorts by creation either way, ties still A first", () => {
    expect(names({ id: "created", dir: "desc" })).toEqual(["Core", "Push A", "legs", "Seed A", "Seed B"]);
    expect(names({ id: "created", dir: "asc" })).toEqual(["Seed A", "Seed B", "legs", "Push A", "Core"]);
  });
  it("sorts by name ignoring case", () => {
    expect(names({ id: "az", dir: "asc" })).toEqual(["Core", "legs", "Push A", "Seed A", "Seed B"]);
    expect(names({ id: "az", dir: "desc" })).toEqual(["Seed B", "Seed A", "Push A", "legs", "Core"]);
  });
});

describe("nextSort", () => {
  it("flips the active sort and starts another in its own direction", () => {
    expect(nextSort(DEFAULT_SORT, "modified")).toEqual({ id: "modified", dir: "asc" });
    expect(nextSort({ id: "modified", dir: "asc" }, "az")).toEqual({ id: "az", dir: "asc" });
    expect(nextSort({ id: "az", dir: "asc" }, "created")).toEqual({ id: "created", dir: "desc" });
  });
});
