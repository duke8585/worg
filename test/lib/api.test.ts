/** src/lib/api.ts postWrite: every answer becomes an outcome; nothing throws, so a caller's queue always settles. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { postWrite } from "../../src/lib/api";
import { NewerDocError } from "../../shared/storedDoc";

afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
const tooNew = () => {
  throw new NewerDocError("stored program is schemaVersion 9, newer than this app (1); reload to update", 9);
};

describe("postWrite", () => {
  it("a conflict whose current row is too new for this build is a failed outcome with newer, not a throw", async () => {
    answer(409, { error: "conflict", current: { doc: { schemaVersion: 9 } } });
    expect(await postWrite("/x", {}, { ok: () => ({ ok: true as const }), current: tooNew })).toMatchObject({ ok: false, reason: "failed", newer: true });
  });

  it("an ok answer too new to read, and the Worker's 503 newer_doc, are failed with newer", async () => {
    answer(200, { program: {} });
    expect(await postWrite("/x", {}, { ok: tooNew, current: (w) => w })).toMatchObject({ ok: false, reason: "failed", newer: true });
    answer(503, { error: "newer_doc", message: "reload to update" });
    expect(await postWrite("/x", {}, { ok: () => ({ ok: true as const }), current: (w) => w })).toMatchObject({ ok: false, reason: "failed", newer: true, message: "reload to update" });
    answer(500, { error: "boom" });
    expect(await postWrite("/x", {}, { ok: () => ({ ok: true as const }), current: (w) => w })).toMatchObject({ ok: false, reason: "failed", newer: false });
  });
});
