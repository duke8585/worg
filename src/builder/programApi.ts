/**
 * The program endpoints (worker/app.ts). Every doc that arrives goes through readProgramDoc (snapshot.ts readProgram);
 * errors keep their HTTP shape so the editor can tell a conflict (409, with `current`) from a rejected op (422).
 */
import type { ProgramDocInput } from "../../shared/program/doc";
import type { ProgramOp } from "../../shared/program/ops";
import { api, postWrite, type WriteFailure } from "../lib/api";
import { type ProgramRow, readProgram, type WireProgram } from "../store/snapshot";

export type ProgramOutcome = { ok: true; program: ProgramRow } | WriteFailure<ProgramRow>;

const write = (path: string, json: unknown): Promise<ProgramOutcome> =>
  postWrite(path, json, { ok: (body) => ({ ok: true as const, program: readProgram((body as { program: WireProgram }).program) }), current: (wire) => readProgram(wire as WireProgram) });

const at = (id: string) => `/programs/${encodeURIComponent(id)}`;

export const programApi = {
  get: async (id: string): Promise<ProgramRow> => readProgram((await api<WireProgram>(at(id))).body),
  archived: async (): Promise<ProgramRow[]> => (await api<WireProgram[]>("/programs?include_archived=true")).body.map(readProgram).filter((p) => p.archivedAt !== null),
  create: (program: ProgramDocInput) => write("/programs", { program }),
  ops: (id: string, expectedVersion: number, ops: readonly ProgramOp[]) => write(`${at(id)}/ops`, { expectedVersion, ops }),
  archive: (id: string, expectedVersion: number) => write(`${at(id)}/archive`, { expectedVersion }),
  unarchive: (id: string, expectedVersion: number) => write(`${at(id)}/unarchive`, { expectedVersion }),
};
