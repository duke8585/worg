/** src/store/snapshot.ts ordering: a snapshot response older than a confirmed local write never replaces it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Mod = typeof import("../../src/store/snapshot");

const program = (version: number, archivedAt: string | null = null) => ({
  id: "upper",
  version,
  doc: { schemaVersion: 1, name: "Upper", mode: "loop", slotSeq: 0, slots: [] },
  updatedAt: "2026-12-14T12:00:00.000Z",
  updatedBy: "alice",
  archivedAt,
});
const wire = (programs: unknown[]) => ({ user: "alice", exercises: [], workouts: [], programs, myRuns: [], availability: {} });

/** fetch that answers each call when the test says so. */
function deferredFetch() {
  const calls: ((body: unknown) => void)[] = [];
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        calls.push((body) => resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));
      }),
  );
  return { fetch, answer: (n: number, body: unknown) => calls[n]!(body) };
}

let mod: Mod;
beforeEach(async () => {
  vi.resetModules();
  mod = await import("../../src/store/snapshot");
});
afterEach(() => vi.unstubAllGlobals());

const programIds = () => {
  const s = mod.snapshot.get();
  return s.status === "ready" ? s.data.programs.map((p) => `${p.id}@${p.version}`) : s.status;
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("snapshot ordering", () => {
  it("a load that started before a local archive does not bring the program back; it fetches again", async () => {
    const f = deferredFetch();
    vi.stubGlobal("fetch", f.fetch);
    const first = mod.loadSnapshot();
    f.answer(0, wire([program(1)]));
    await first;
    expect(programIds()).toEqual(["upper@1"]);

    const reload = mod.loadSnapshot();
    // This device archives the program (confirmed by the server) while the reload is in flight.
    mod.setProgram(mod.readProgram(program(2, "2026-12-14T12:01:00.000Z")));
    expect(programIds()).toEqual([]);
    f.answer(1, wire([program(1)])); // read before the archive
    await flush();
    expect(programIds()).toEqual([]);
    expect(f.fetch).toHaveBeenCalledTimes(3);
    f.answer(2, wire([]));
    await reload;
    expect(programIds()).toEqual([]);
  });

  it("of two loads in flight only the later one applies; a failed refresh keeps the data", async () => {
    const f = deferredFetch();
    vi.stubGlobal("fetch", f.fetch);
    const a = mod.loadSnapshot();
    const b = mod.loadSnapshot();
    f.answer(1, wire([program(2)]));
    await b;
    f.answer(0, wire([program(1)]));
    await a;
    expect(programIds()).toEqual(["upper@2"]);
    expect(f.fetch).toHaveBeenCalledTimes(2);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await mod.loadSnapshot();
    expect(programIds()).toEqual(["upper@2"]);
    expect(mod.snapshot.get()).toMatchObject({ status: "ready", stale: { newer: false } });
    // A newer server says so, and the notice asks for a reload instead of a retry.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "newer_doc", message: "reload to update" }), { status: 503 })));
    await mod.loadSnapshot();
    expect(mod.snapshot.get()).toMatchObject({ status: "ready", stale: { newer: true } });
  });

  it("a delayed ack never moves a program back to an older version", async () => {
    const f = deferredFetch();
    vi.stubGlobal("fetch", f.fetch);
    const first = mod.loadSnapshot();
    f.answer(0, wire([program(3)]));
    await first;
    mod.setProgram(mod.readProgram(program(2)));
    expect(programIds()).toEqual(["upper@3"]);
    // Not even after it was archived at v4: a late v3 ack must not bring it back.
    mod.setProgram(mod.readProgram(program(4, "2026-12-14T12:01:00.000Z")));
    mod.setProgram(mod.readProgram(program(3)));
    expect(programIds()).toEqual([]);
  });
});
