/**
 * The workout store: the one module that writes workouts, revisions and the derived index.
 * REST routes (worker/app.ts) and MCP tools (worker/mcp.ts) both call this and nothing below it,
 * so draft/publish rules, concurrency and index maintenance exist once.
 *
 * Call chain for any edit: mcp.ts | app.ts -> workouts.ts -> shared/workout/ops.ts. Three files.
 *
 * Concurrency: every write is a single D1 batch (one transaction) whose first statement is
 *   UPDATE workouts SET ..., version = version + 1, write_token = ?token WHERE id = ?1 AND version = ?expected
 * where `token` is a fresh random nonce minted for this write. Every later statement in the batch is guarded with
 *   WHERE EXISTS (SELECT 1 FROM workouts WHERE id = ?1 AND write_token = ?token)
 * so on a lost race the whole batch is a no-op; the caller sees `changes = 0` and gets
 * { ok:false, reason:"conflict", current }. No locks, no merge (decisions.md).
 * Why a token and not `version = expected + 1` (graft from candidate 3): the winning writer of the same
 * expected version also lands on expected + 1, so a version guard would let the loser's index statements run
 * against the winner's doc. The token is unique per write, so only the writer whose UPDATE matched passes.
 * Publish is the one batch whose first statement is not the UPDATE: its revision INSERT runs first, guarded on
 * the version, because the UPDATE needs the new revision id.
 * Relies on a D1 batch running as one serialized transaction (fridge-door's writeContent relies on
 * the same). Verified on Miniflare's D1 by test/worker/d1Spike.test.ts (rollback, and one winner over 25 races); not yet
 * run against production D1.
 */
import type { Library } from "../shared/exercise";
import { type FillRequest, fillOp } from "../shared/fillers";
import type { BlockId } from "../shared/kinds/kind";
import { checkPublishable, type DocProblem, type WorkoutDoc, type WorkoutDocInput } from "../shared/workout/doc";
import { type IndexLayer, type IndexRow, indexRows } from "../shared/workout/derive";
import { applyOps, buildDoc, type EditOp, type OpError } from "../shared/workout/ops";
import { readDoc, StoredDocError } from "../shared/workout/upcast";
import { freeSlug, slugify } from "./exercises";

export type Actor = { user: string; via: "app" | "mcp" | "seed" };

/** What every read returns and every conflict carries. Docs are already upcast (readDoc). */
export type WorkoutView = {
  id: string;
  version: number;
  /** When the workout was first created (as a draft). */
  createdAt: string;
  archivedAt: string | null;
  published: { revisionId: number; doc: WorkoutDoc; publishedAt: string; publishedBy: string | null } | null;
  draft: { doc: WorkoutDoc; updatedAt: string; updatedBy: string } | null;
};

export type WriteResult =
  | { ok: true; view: WorkoutView; /** ids an op batch allocated (ops.ts `created`) */ created?: string[] }
  | { ok: false; reason: "conflict"; current: WorkoutView }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid_op"; error: OpError }
  | { ok: false; reason: "not_publishable"; problems: DocProblem[] };

export type WorkoutFilter = {
  layer: "published" | "draft";
  exercise?: string;
  kind?: string;
  variant?: string;
  query?: string;
  /** Also list archived workouts, so they can be found and restored. Default: live only. */
  includeArchived?: boolean;
};

export type WorkoutStore = {
  get(id: string): Promise<WorkoutView | null>;
  /**
   * Run list (published, not archived) or drafts list. Filters use the derived index:
   * `exercise` -> workouts using it, `kind`/`variant` -> "with a drop set".
   */
  list(filter: WorkoutFilter): Promise<WorkoutView[]>;
  /** New workout = draft only (decisions.md). Same validation as edit: runs ops.buildDoc. */
  create(input: WorkoutDocInput): Promise<WriteResult>;
  /** Apply ops to draft ?? published; writes the draft. A no-op batch (doc unchanged) writes nothing and keeps the version. */
  edit(id: string, expectedVersion: number, ops: readonly EditOp[]): Promise<WriteResult>;
  /** Resolve a filler then edit with the resulting addItems. One round trip for MCP fill_block. */
  fill(id: string, expectedVersion: number, blockId: BlockId, req: FillRequest): Promise<WriteResult>;
  /**
   * Draft -> new revision, pointer moves, draft cleared. Requires checkPublishable.
   * Idempotent: no draft -> ok with the current view, nothing written (a retried publish is harmless).
   */
  publish(id: string, expectedVersion: number): Promise<WriteResult>;
  /**
   * Clear the draft. On a never-published workout there is nothing to fall back to, so discard
   * archives it instead (the CHECK forbids a row without content). Idempotent like publish.
   */
  discardDraft(id: string, expectedVersion: number): Promise<WriteResult>;
  /** Soft delete. Idempotent: archiving an archived workout writes nothing. */
  archive(id: string, expectedVersion: number): Promise<WriteResult>;
  /** Undo archive (and a discard of a never-published workout). Idempotent: unarchiving a live workout writes nothing. */
  unarchive(id: string, expectedVersion: number): Promise<WriteResult>;
  /** Rebuild workout_exercises from all docs. Admin/maintenance after an index-shape change. */
  rebuildIndex(): Promise<{ rows: number }>;
};

type Row = {
  id: string;
  version: number;
  created_at: string;
  archived_at: string | null;
  published_revision_id: number | null;
  published_doc: string | null;
  draft_doc: string | null;
  draft_updated_by: string | null;
  draft_updated_at: string | null;
  published_at: string | null;
  published_by: string | null;
};

// publishedAt/publishedBy live on the revision; the join is by primary key, the doc itself comes from the row.
const SELECT_VIEW = `SELECT w.id, w.version, w.created_at, w.archived_at, w.published_revision_id, w.published_doc, w.draft_doc, w.draft_updated_by, w.draft_updated_at,
  r.created_at AS published_at, r.author AS published_by
  FROM workouts w LEFT JOIN workout_revisions r ON r.id = w.published_revision_id`;

/** The only path from a stored doc column to a WorkoutDoc: JSON.parse, then readDoc (upcast + validate). */
function stored(json: string): WorkoutDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new StoredDocError("stored workout is not JSON", undefined);
  }
  return readDoc(raw);
}

function toView(r: Row): WorkoutView {
  return {
    id: r.id,
    version: r.version,
    createdAt: r.created_at,
    archivedAt: r.archived_at,
    published:
      r.published_doc === null
        ? null
        : { revisionId: r.published_revision_id!, doc: stored(r.published_doc), publishedAt: r.published_at!, publishedBy: r.published_by },
    draft: r.draft_doc === null ? null : { doc: stored(r.draft_doc), updatedAt: r.draft_updated_at!, updatedBy: r.draft_updated_by ?? "" },
  };
}

/** Statements after the first in a batch run only while the row still carries this write's token. */
const GUARD = "EXISTS (SELECT 1 FROM workouts WHERE id = ?1 AND write_token = ?2)";

/** Drop the index rows of one layer (or both, layer null) of a workout. */
const deleteIndex = (db: D1Database, id: string, token: string, layer: IndexLayer | null): D1PreparedStatement =>
  db.prepare(`DELETE FROM workout_exercises WHERE workout_id = ?1 AND (?3 IS NULL OR layer = ?3) AND ${GUARD}`).bind(id, token, layer);

/** Insert index rows from one JSON parameter, so a whole doc's rows are one statement. */
const insertIndex = (db: D1Database, id: string, token: string, rows: readonly IndexRow[]): D1PreparedStatement[] =>
  rows.length === 0
    ? []
    : [
        db
          .prepare(
            `INSERT INTO workout_exercises (workout_id, layer, block_id, item_id, block_position, block_kind, variant, exercise_id)
             SELECT ?1, json_extract(value, '$.layer'), json_extract(value, '$.blockId'), json_extract(value, '$.itemId'),
                    json_extract(value, '$.blockPosition'), json_extract(value, '$.blockKind'), json_extract(value, '$.variant'),
                    json_extract(value, '$.exerciseId')
             FROM json_each(?3) WHERE ${GUARD}`,
          )
          .bind(id, token, JSON.stringify(rows)),
      ];

const sameDoc = (a: WorkoutDoc, b: WorkoutDoc): boolean => JSON.stringify(a) === JSON.stringify(b);

export function workoutStore(db: D1Database, actor: Actor, loadLibrary: () => Promise<Library>): WorkoutStore {
  const now = (): string => new Date().toISOString();

  const row = (id: string): Promise<Row | null> => db.prepare(`${SELECT_VIEW} WHERE w.id = ?1`).bind(id).first<Row>();
  const get = async (id: string): Promise<WorkoutView | null> => {
    const r = await row(id);
    return r ? toView(r) : null;
  };
  /** After a write: the fresh view, or a conflict carrying it when the guard rejected the batch. */
  const settled = async (id: string, won: boolean, created?: string[]): Promise<WriteResult> => {
    const view = (await get(id))!;
    if (!won) return { ok: false, reason: "conflict", current: view };
    return created ? { ok: true, view, created } : { ok: true, view };
  };

  /** Shared by edit and fill: the row is already loaded and its version matched. */
  async function saveDraft(r: Row, base: WorkoutDoc, expectedVersion: number, ops: readonly EditOp[], lib: Library): Promise<WriteResult> {
    const res = applyOps(base, ops, lib);
    if (!res.ok) return { ok: false, reason: "invalid_op", error: res.error };
    if (sameDoc(res.doc, base)) return { ok: true, view: toView(r), created: res.created };
    const token = crypto.randomUUID();
    const [first] = await db.batch([
      db
        .prepare(
          "UPDATE workouts SET draft_doc = ?3, draft_updated_by = ?4, draft_updated_at = ?5, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?6",
        )
        .bind(r.id, token, JSON.stringify(res.doc), actor.user, now(), expectedVersion),
      deleteIndex(db, r.id, token, "draft"),
      ...insertIndex(db, r.id, token, indexRows(res.doc, "draft")),
    ]);
    return settled(r.id, first!.meta.changes === 1, res.created);
  }

  /** Loads the row for a versioned write: not_found, or a cheap early conflict (the batch guard is the real check). */
  async function current(id: string, expectedVersion: number): Promise<{ row: Row } | { result: WriteResult }> {
    const r = await row(id);
    if (!r) return { result: { ok: false, reason: "not_found" } };
    if (r.version !== expectedVersion) return { result: { ok: false, reason: "conflict", current: toView(r) } };
    return { row: r };
  }

  const editable = (r: Row): WorkoutDoc => stored((r.draft_doc ?? r.published_doc)!);

  return {
    get,

    async list(filter) {
      const where = [filter.layer === "published" ? "w.published_doc IS NOT NULL" : "w.draft_doc IS NOT NULL"];
      if (!filter.includeArchived) where.push("w.archived_at IS NULL");
      const params: unknown[] = [];
      if (filter.exercise !== undefined) {
        where.push("w.id IN (SELECT workout_id FROM workout_exercises WHERE layer = ? AND exercise_id = ?)");
        params.push(filter.layer, filter.exercise);
      }
      if (filter.kind !== undefined || filter.variant !== undefined) {
        // One subquery for both, so "sets + drop" means one block that is both.
        where.push("w.id IN (SELECT workout_id FROM workout_exercises WHERE layer = ? AND (? IS NULL OR block_kind = ?) AND (? IS NULL OR variant = ?))");
        params.push(filter.layer, filter.kind ?? null, filter.kind ?? null, filter.variant ?? null, filter.variant ?? null);
      }
      const { results } = await db
        .prepare(`${SELECT_VIEW} WHERE ${where.join(" AND ")} ORDER BY w.id`)
        .bind(...params)
        .all<Row>();
      const views = results.map(toView);
      const words = (filter.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length === 0) return views;
      return views.filter((v) => {
        const doc = filter.layer === "published" ? v.published!.doc : v.draft!.doc;
        const text = [doc.name, doc.focus ?? "", doc.notes ?? ""].join(" ").toLowerCase();
        return words.every((w) => text.includes(w));
      });
    },

    async create(input) {
      const res = buildDoc(input, await loadLibrary());
      if (!res.ok) return { ok: false, reason: "invalid_op", error: res.error };
      const base = slugify(res.doc.name) || "workout";
      for (let attempt = 0; ; attempt++) {
        const { results } = await db.prepare("SELECT id FROM workouts WHERE id = ?1 OR id LIKE ?1 || '-%'").bind(base).all<{ id: string }>();
        const id = freeSlug(base, new Set(results.map((r) => r.id)));
        const token = crypto.randomUUID();
        try {
          await db.batch([
            db
              .prepare(
                "INSERT INTO workouts (id, draft_doc, draft_updated_by, draft_updated_at, version, write_token, created_by, created_at) VALUES (?1, ?3, ?4, ?5, 1, ?2, ?4, ?5)",
              )
              .bind(id, token, JSON.stringify(res.doc), actor.user, now()),
            ...insertIndex(db, id, token, indexRows(res.doc, "draft")),
          ]);
        } catch (e) {
          // Two creates of the same name raced for one id: pick again.
          if (attempt < 2 && String(e).includes("UNIQUE constraint failed")) continue;
          throw e;
        }
        return settled(id, true, res.created);
      }
    },

    async edit(id, expectedVersion, ops) {
      const c = await current(id, expectedVersion);
      if ("result" in c) return c.result;
      return saveDraft(c.row, editable(c.row), expectedVersion, ops, await loadLibrary());
    },

    async fill(id, expectedVersion, blockId, req) {
      const c = await current(id, expectedVersion);
      if ("result" in c) return c.result;
      const base = editable(c.row);
      const lib = await loadLibrary();
      const op = fillOp(base, blockId, req, lib, Math.random);
      if ("error" in op) return { ok: false, reason: "invalid_op", error: { opIndex: 0, message: op.error } };
      return saveDraft(c.row, base, expectedVersion, [op], lib);
    },

    async publish(id, expectedVersion) {
      const r = await row(id);
      if (!r) return { ok: false, reason: "not_found" };
      if (r.draft_doc === null) return { ok: true, view: toView(r) };
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
      const check = checkPublishable(stored(r.draft_doc), await loadLibrary());
      if (!check.ok) return { ok: false, reason: "not_publishable", problems: check.problems };
      const token = crypto.randomUUID();
      const at = now();
      // The revision copies draft_doc inside SQL, so the draft never round-trips through the Worker. The check above
      // ran on the draft at expectedVersion, and the INSERT only copies it at that same version.
      const [, update] = await db.batch([
        db
          .prepare(
            `INSERT INTO workout_revisions (workout_id, doc, author, source, created_at)
             SELECT id, draft_doc, ?2, ?3, ?4 FROM workouts WHERE id = ?1 AND version = ?5 AND draft_doc IS NOT NULL`,
          )
          .bind(id, actor.user, actor.via, at, expectedVersion),
        db
          .prepare(
            `UPDATE workouts SET published_revision_id = (SELECT MAX(id) FROM workout_revisions WHERE workout_id = ?1), published_doc = draft_doc,
               draft_doc = NULL, draft_updated_by = NULL, draft_updated_at = NULL, version = version + 1, write_token = ?2
             WHERE id = ?1 AND version = ?3`,
          )
          .bind(id, token, expectedVersion),
        deleteIndex(db, id, token, null),
        ...insertIndex(db, id, token, indexRows(check.doc, "published")),
      ]);
      return settled(id, update!.meta.changes === 1);
    },

    async discardDraft(id, expectedVersion) {
      const r = await row(id);
      if (!r) return { ok: false, reason: "not_found" };
      const neverPublished = r.published_doc === null;
      // Nothing left to discard: no draft, or a never-published workout that a discard already archived.
      if (r.draft_doc === null || (neverPublished && r.archived_at !== null)) return { ok: true, view: toView(r) };
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
      const token = crypto.randomUUID();
      if (neverPublished) {
        // The CHECK forbids a row with neither draft nor published doc, so the draft stays and the workout is archived.
        const [first] = await db.batch([
          db.prepare("UPDATE workouts SET archived_at = ?3, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?4").bind(id, token, now(), expectedVersion),
        ]);
        return settled(id, first!.meta.changes === 1);
      }
      const [first] = await db.batch([
        db
          .prepare(
            "UPDATE workouts SET draft_doc = NULL, draft_updated_by = NULL, draft_updated_at = NULL, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?3",
          )
          .bind(id, token, expectedVersion),
        deleteIndex(db, id, token, "draft"),
      ]);
      return settled(id, first!.meta.changes === 1);
    },

    async archive(id, expectedVersion) {
      const r = await row(id);
      if (!r) return { ok: false, reason: "not_found" };
      if (r.archived_at !== null) return { ok: true, view: toView(r) };
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
      const token = crypto.randomUUID();
      const [first] = await db.batch([
        db.prepare("UPDATE workouts SET archived_at = ?3, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?4").bind(id, token, now(), expectedVersion),
      ]);
      return settled(id, first!.meta.changes === 1);
    },

    async unarchive(id, expectedVersion) {
      const r = await row(id);
      if (!r) return { ok: false, reason: "not_found" };
      if (r.archived_at === null) return { ok: true, view: toView(r) };
      if (r.version !== expectedVersion) return { ok: false, reason: "conflict", current: toView(r) };
      const token = crypto.randomUUID();
      const [first] = await db.batch([
        db.prepare("UPDATE workouts SET archived_at = NULL, version = version + 1, write_token = ?2 WHERE id = ?1 AND version = ?3").bind(id, token, expectedVersion),
      ]);
      return settled(id, first!.meta.changes === 1);
    },

    async rebuildIndex() {
      const { results } = await db.prepare("SELECT id, version, write_token, published_doc, draft_doc FROM workouts").all<{
        id: string;
        version: number;
        write_token: string;
        published_doc: string | null;
        draft_doc: string | null;
      }>();
      // No row update here, so the guard reuses each row's current token: a write that lands in between changes the
      // token, and that workout's statements below then do nothing (the write rebuilt its own rows).
      const statements: D1PreparedStatement[] = [];
      let rows = 0;
      for (const w of results) {
        const docRows = [
          ...(w.published_doc === null ? [] : indexRows(stored(w.published_doc), "published")),
          ...(w.draft_doc === null ? [] : indexRows(stored(w.draft_doc), "draft")),
        ];
        rows += docRows.length;
        statements.push(deleteIndex(db, w.id, w.write_token, null), ...insertIndex(db, w.id, w.write_token, docRows));
      }
      if (statements.length > 0) await db.batch(statements);
      return { rows };
    },
  };
}
