/**
 * The program store: the one module that writes `programs` (test/boundaries.test.ts). REST (worker/app.ts) and MCP
 * (worker/mcp.ts) both call this; the edit semantics are shared/program/ops.ts.
 *
 * Lighter than workoutStore on purpose (decisions.md "Programs"): no draft, publish or revisions, and every write is ONE
 * statement guarded on the version the caller read:
 *   UPDATE programs SET doc = ?, version = version + 1, ... WHERE id = ?1 AND version = ?expected
 * No row back means someone else wrote first: { ok:false, reason:"conflict", current }. With a single statement there
 * are no companion statements for a loser to run, so no write_token. Writes answer with the row the statement itself
 * wrote (RETURNING *), never a later read: a read after the write could return a concurrent writer's version as this
 * caller's ack, and its next op would then pass the guard against a doc it never saw.
 */
import { buildProgramDoc, applyProgramOps, type ProgramOp, type ProgramOpError } from "../shared/program/ops";
import { type ProgramDoc, type ProgramDocInput, readProgramDoc, type SlotId } from "../shared/program/doc";
import { type Availability, availabilityOf, byProgramName, type ProgramUse, programsUsing } from "../shared/program/progress";
import { parseStored } from "../shared/storedDoc";
import { insertWithFreeSlug, slugify } from "./slug";
import type { Actor, WorkoutStore, WorkoutView } from "./workouts";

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

export type ProgramStore = {
  get(id: string): Promise<ProgramView | null>;
  /** Live programs by name; archived ones too with includeArchived. */
  list(filter?: { includeArchived?: boolean }): Promise<ProgramView[]>;
  /** Live programs with a slot pointing at `workoutId`, filtered in SQL (one query; other programs are not parsed). */
  using(workoutId: string): Promise<ProgramView[]>;
  /** The same as uses: which programs and slots. */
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
const stored = (json: string): ProgramDoc => parseStored(json, readProgramDoc, "program");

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

/**
 * SQL condition: program `program` has allocated slot id `slot` at some point (`s<n>` with n <= slotSeq; ids are never
 * reused, so a removed slot still counts). Lives here because it reads the doc shape this module writes; the sessions
 * INSERT guard (worker/sessions.ts) embeds it. `program` and `slot` are SQL parameter names like "?8".
 */
export const slotAllocated = (program: string, slot: string): string =>
  `EXISTS (SELECT 1 FROM programs WHERE id = ${program} AND CAST(substr(${slot}, 2) AS INTEGER) <= json_extract(doc, '$.slotSeq'))`;

/**
 * Runnable or why not (progress.ts availabilityOf) for every workout in `views` and every workout a slot of `programs`
 * points at. Slot workouts `views` does not hold (archived ones: the live lists leave them out) are read in ONE query
 * however many slots there are: a Worker has a per-invocation query budget. The one worker source of availability: the
 * snapshot and MCP both call it.
 */
export async function slotAvailability(store: WorkoutStore, programs: readonly { doc: ProgramDoc }[], views: readonly WorkoutView[] = []): Promise<Map<string, Availability>> {
  const byId = new Map(views.map((v) => [v.id, v]));
  const missing = [...new Set(programs.flatMap((p) => p.doc.slots.map((s) => s.workout)))].filter((id) => !byId.has(id));
  for (const v of await store.getMany(missing)) byId.set(v.id, v);
  return new Map([...byId].map(([id, v]) => [id, availabilityOf(v)]));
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
    return results.map(toView).sort(byProgramName);
  };

  const using = async (workoutId: string): Promise<ProgramView[]> => {
    const { results } = await db
      .prepare("SELECT * FROM programs WHERE archived_at IS NULL AND EXISTS (SELECT 1 FROM json_each(doc, '$.slots') WHERE json_extract(value, '$.workout') = ?1)")
      .bind(workoutId)
      .all<Row>();
    return results.map(toView).sort(byProgramName);
  };

  /** One guarded UPDATE answering with the row it wrote; on a lost race, a conflict carrying the current row. */
  async function write(id: string, expectedVersion: number, set: string, binds: unknown[]): Promise<ProgramWrite & ({ ok: true } | { reason: "conflict" | "not_found" })> {
    const written = await db
      .prepare(`UPDATE programs SET ${set}, version = version + 1, updated_by = ?3, updated_at = ?4 WHERE id = ?1 AND version = ?2 RETURNING *`)
      .bind(id, expectedVersion, actor.user, now(), ...binds)
      .first<Row>();
    if (written) return { ok: true, view: toView(written) };
    const current = await get(id);
    return current ? { ok: false, reason: "conflict", current } : { ok: false, reason: "not_found" };
  }

  /** Archive and unarchive: idempotent, then the version check. */
  async function setArchived(id: string, expectedVersion: number, archived: boolean): Promise<ProgramWrite> {
    const r = await row(id);
    if (!r) return { ok: false, reason: "not_found" };
    if ((r.archived_at !== null) === archived) return { ok: true, view: toView(r) };
    if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
    return write(id, expectedVersion, "archived_at = ?5", [archived ? now() : null]);
  }

  return {
    get,
    list,

    using,

    async usedBy(workoutId) {
      return programsUsing(await using(workoutId), workoutId);
    },

    async create(input) {
      const res = buildProgramDoc(input, await knownWorkouts());
      if (!res.ok) return { ok: false, reason: "invalid_op", error: res.error };
      const { result } = await insertWithFreeSlug(db, "programs", slugify(res.doc.name) || "program", async (id) => {
        const r = await db
          .prepare("INSERT INTO programs (id, doc, version, created_by, created_at, updated_by, updated_at) VALUES (?1, ?2, 1, ?3, ?4, ?3, ?4) RETURNING *")
          .bind(id, JSON.stringify(res.doc), actor.user, now())
          .first<Row>();
        if (!r) throw new Error("INSERT ... RETURNING gave no row");
        return r;
      });
      return { ok: true, view: toView(result), created: res.created };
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
      return w.ok ? { ...w, created: res.created, removed: res.removed } : w;
    },

    archive: (id, expectedVersion) => setArchived(id, expectedVersion, true),
    unarchive: (id, expectedVersion) => setArchived(id, expectedVersion, false),
  };
}
