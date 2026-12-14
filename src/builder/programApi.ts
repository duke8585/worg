/**
 * The program endpoints (worker/app.ts). Every doc that arrives goes through readProgramDoc (snapshot.ts readProgram);
 * errors keep their HTTP shape so the editor can tell a conflict (409, with `current`) from a rejected op (422).
 */
import type { ProgramDocInput } from "../../shared/program/doc";
import type { ProgramOp } from "../../shared/program/ops";
import { ApiError, api } from "../lib/api";
import { type ProgramEntry, readProgram, type WireProgram } from "../store/snapshot";

export type ProgramOutcome =
  | { ok: true; program: ProgramEntry; removed: string[] }
  | { ok: false; reason: "conflict"; current: ProgramEntry }
  | { ok: false; reason: "invalid_op"; opIndex: number; message: string }
  | { ok: false; reason: "failed"; message: string };

async function write(path: string, json: unknown): Promise<ProgramOutcome> {
  try {
    const { body } = await api<{ program: WireProgram; removed?: string[] }>(path, { method: "POST", json });
    return { ok: true, program: readProgram(body.program), removed: body.removed ?? [] };
  } catch (e) {
    if (e instanceof ApiError) {
      const b = (e.body ?? {}) as { error?: string; current?: WireProgram; opIndex?: number; message?: string };
      if (e.status === 409 && b.error === "conflict" && b.current) return { ok: false, reason: "conflict", current: readProgram(b.current) };
      if (e.status === 422 && b.error === "invalid_op") return { ok: false, reason: "invalid_op", opIndex: b.opIndex ?? 0, message: b.message ?? "invalid edit" };
    }
    return { ok: false, reason: "failed", message: e instanceof Error ? e.message : String(e) };
  }
}

const at = (id: string) => `/programs/${encodeURIComponent(id)}`;

export const programApi = {
  get: async (id: string): Promise<ProgramEntry> => readProgram((await api<WireProgram>(at(id))).body),
  archived: async (): Promise<ProgramEntry[]> => (await api<WireProgram[]>("/programs?include_archived=true")).body.map(readProgram).filter((p) => p.archivedAt !== null),
  create: (program: ProgramDocInput) => write("/programs", { program }),
  ops: (id: string, expectedVersion: number, ops: readonly ProgramOp[]) => write(`${at(id)}/ops`, { expectedVersion, ops }),
  archive: (id: string, expectedVersion: number) => write(`${at(id)}/archive`, { expectedVersion }),
  unarchive: (id: string, expectedVersion: number) => write(`${at(id)}/unarchive`, { expectedVersion }),
};
