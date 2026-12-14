/**
 * The program store: the one module that writes `programs` (test/boundaries.test.ts). REST (worker/app.ts) and MCP
 * (worker/mcp.ts) both call this; the edit semantics are shared/program/ops.ts.
 *
 * Lighter than workoutStore on purpose (decisions.md "Programs"): no draft, publish or revisions, and every write is ONE
 * statement guarded on the version the caller read:
 *   UPDATE programs SET doc = ?, version = version + 1, ... WHERE id = ?1 AND version = ?expected
 * `changes = 0` means someone else wrote first: { ok:false, reason:"conflict", current }. With a single statement there
 * are no companion statements for a loser to run, so no write_token.
 */
import { buildProgramDoc, applyProgramOps, type ProgramOp, type ProgramOpError } from "../shared/program/ops";
import { type ProgramDoc, type ProgramDocInput, readProgramDoc, type SlotId } from "../shared/program/doc";
import { slotsUsing } from "../shared/program/progress";
import { StoredDocError } from "../shared/workout/upcast";
import { freeSlug, slugify } from "./exercises";
import type { Actor } from "./workouts";

export type ProgramView = {
  id: string;
  /** Concurrency token: every write bumps it; a write with another version changes nothing. */
  version: number;
  doc: ProgramDoc;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  archivedAt: string | null;
};

export type ProgramWrite =
  | { ok: true; view: ProgramView; /** slot ids the batch allocated */ created?: SlotId[]; /** slot ids the batch removed */ removed?: SlotId[] }
  | { ok: false; reason: "conflict"; current: ProgramView }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid_op"; error: ProgramOpError };

/** A program that has a slot pointing at a given workout, and which slots. */
export type ProgramUse = { id: string; name: string; slots: { id: SlotId; label: string | null }[] };

export type ProgramStore = {
  get(id: string): Promise<ProgramView | null>;
  /** Live programs by name; archived ones too with includeArchived. */
  list(filter?: { includeArchived?: boolean }): Promise<ProgramView[]>;
  /** Live programs with a slot pointing at `workoutId` (in memory: programs are few and tiny). */
  usedBy(workoutId: string): Promise<ProgramUse[]>;
  /** Live at once: there is no draft layer. Id = free slug of the name, like workouts. */
  create(input: ProgramDocInput): Promise<ProgramWrite>;
  /** Applies ops to the doc. A batch that changes nothing writes nothing and keeps the version. */
  edit(id: string, expectedVersion: number, ops: readonly ProgramOp[]): Promise<ProgramWrite>;
  /** Soft delete and its undo. Idempotent: the target state already holding returns ok before the version is compared. */
  archive(id: string, expectedVersion: number): Promise<ProgramWrite>;
  unarchive(id: string, expectedVersion: number): Promise<ProgramWrite>;
};

type Row = { id: string; doc: string; version: number; created_by: string; created_at: string; updated_by: string; updated_at: string; archived_at: string | null };

/** The only path from programs.doc to a ProgramDoc: JSON.parse, then readProgramDoc (upcast + validate). */
function stored(json: string): ProgramDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new StoredDocError("stored program is not JSON", undefined);
  }
  return readProgramDoc(raw);
}

const toView = (r: Row): ProgramView => ({
  id: r.id,
  version: r.version,
  doc: stored(r.doc),
  createdAt: r.created_at,
  createdBy: r.created_by,
  updatedAt: r.updated_at,
  updatedBy: r.updated_by,
  archivedAt: r.archived_at,
});

/** Every workout id that exists (published, draft-only or archived): what program ops may point a slot at. */
export async function knownWorkoutIds(db: D1Database): Promise<ReadonlySet<string>> {
  const { results } = await db.prepare("SELECT id FROM workouts").all<{ id: string }>();
  return new Set(results.map((r) => r.id));
}

export function programStore(db: D1Database, actor: Actor, knownWorkouts: () => Promise<ReadonlySet<string>>): ProgramStore {
  const now = (): string => new Date().toISOString();
  const row = (id: string): Promise<Row | null> => db.prepare("SELECT * FROM programs WHERE id = ?1").bind(id).first<Row>();
  const get = async (id: string): Promise<ProgramView | null> => {
    const r = await row(id);
    return r ? toView(r) : null;
  };
  const list = async (filter: { includeArchived?: boolean } = {}): Promise<ProgramView[]> => {
    const { results } = await db.prepare(`SELECT * FROM programs ${filter.includeArchived ? "" : "WHERE archived_at IS NULL"}`).all<Row>();
    return results.map(toView).sort((a, b) => a.doc.name.localeCompare(b.doc.name) || a.id.localeCompare(b.id));
  };

  /** One guarded UPDATE; the fresh view, or a conflict carrying it. */
  async function write(id: string, expectedVersion: number, set: string, binds: unknown[]): Promise<{ won: boolean; view: ProgramView }> {
    const res = await db
      .prepare(`UPDATE programs SET ${set}, version = version + 1, updated_by = ?3, updated_at = ?4 WHERE id = ?1 AND version = ?2`)
      .bind(id, expectedVersion, actor.user, now(), ...binds)
      .run();
    return { won: res.meta.changes === 1, view: (await get(id))! };
  }

  /** Archive and unarchive: idempotent, then the version check. */
  async function setArchived(id: string, expectedVersion: number, archived: boolean): Promise<ProgramWrite> {
    const r = await row(id);
    if (!r) return { ok: false, reason: "not_found" };
    if ((r.archived_at !== null) === archived) return { ok: true, view: toView(r) };
    if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
    const w = await write(id, expectedVersion, "archived_at = ?5", [archived ? now() : null]);
    return w.won ? { ok: true, view: w.view } : { ok: false, reason: "conflict", current: w.view };
  }

  return {
    get,
    list,

    async usedBy(workoutId) {
      return (await list()).flatMap((p) => {
        const slots = slotsUsing(p.doc, workoutId);
        return slots.length === 0 ? [] : [{ id: p.id, name: p.doc.name, slots: slots.map((s) => ({ id: s.id, label: s.label ?? null })) }];
      });
    },

    async create(input) {
      const res = buildProgramDoc(input, await knownWorkouts());
      if (!res.ok) return { ok: false, reason: "invalid_op", error: res.error };
      const base = slugify(res.doc.name) || "program";
      for (let attempt = 0; ; attempt++) {
        const { results } = await db.prepare("SELECT id FROM programs WHERE id = ?1 OR id LIKE ?1 || '-%'").bind(base).all<{ id: string }>();
        const id = freeSlug(base, new Set(results.map((r) => r.id)));
        const at = now();
        try {
          await db
            .prepare("INSERT INTO programs (id, doc, version, created_by, created_at, updated_by, updated_at) VALUES (?1, ?2, 1, ?3, ?4, ?3, ?4)")
            .bind(id, JSON.stringify(res.doc), actor.user, at)
            .run();
        } catch (e) {
          // Two creates of the same name raced for one id: pick again.
          if (attempt < 2 && String(e).includes("UNIQUE constraint failed")) continue;
          throw e;
        }
        return { ok: true, view: (await get(id))!, created: res.created };
      }
    },

    async edit(id, expectedVersion, ops) {
      const r = await row(id);
      if (!r) return { ok: false, reason: "not_found" };
      const view = toView(r);
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: view };
      const res = applyProgramOps(view.doc, ops, await knownWorkouts());
      if (!res.ok) return { ok: false, reason: "invalid_op", error: res.error };
      if (JSON.stringify(res.doc) === JSON.stringify(view.doc)) return { ok: true, view, created: res.created, removed: res.removed };
      const w = await write(id, expectedVersion, "doc = ?5", [JSON.stringify(res.doc)]);
      return w.won ? { ok: true, view: w.view, created: res.created, removed: res.removed } : { ok: false, reason: "conflict", current: w.view };
    },

    archive: (id, expectedVersion) => setArchived(id, expectedVersion, true),
    unarchive: (id, expectedVersion) => setArchived(id, expectedVersion, false),
  };
}
