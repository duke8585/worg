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
 * Relies on a D1 batch running as one serialized transaction (fridge-door's writeContent relies on
 * the same). Verified on Miniflare's D1 by test/worker/d1Spike.test.ts (rollback, and one winner over 25 races); not yet
 * run against production D1.
 */
import type { Library } from "../shared/exercise";
import type { BlockId } from "../shared/kinds/kind";
import type { FillRequest } from "../shared/fillers";
import type { DocProblem, WorkoutDoc, WorkoutDocInput } from "../shared/workout/doc";
import type { EditOp, OpError } from "../shared/workout/ops";

export type Actor = { user: string; via: "app" | "mcp" };

/** What every read returns and every conflict carries. Docs are already upcast (readDoc). */
export type WorkoutView = {
  id: string;
  version: number;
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

export type WorkoutStore = {
  get(id: string): Promise<WorkoutView | null>;
  /**
   * Run list (published, not archived) or drafts list. Filters use the derived index:
   * `exercise` -> workouts using it, `kind`/`variant` -> "with a drop set".
   */
  list(filter: { layer: "published" | "draft"; exercise?: string; kind?: string; variant?: string; query?: string }): Promise<WorkoutView[]>;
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
  archive(id: string, expectedVersion: number): Promise<WriteResult>;
  /** Rebuild workout_exercises from all docs. Admin/maintenance after an index-shape change. */
  rebuildIndex(): Promise<{ rows: number }>;
};

export function workoutStore(db: D1Database, actor: Actor, loadLibrary: () => Promise<Library>): WorkoutStore {
  // TODO edit(id, v, ops):
  //   row = SELECT * FROM workouts WHERE id = ?   (published_doc lives on the row, no join)
  //   if !row -> not_found; if row.version !== v -> conflict(view(row))   (cheap early exit; the batch guard is the real check)
  //   base = row.draft_doc ? readDoc(row.draft_doc) : readDoc(row.published_doc)
  //   res = applyOps(base, ops, lib); if !res.ok -> invalid_op
  //   if deepEqual(res.doc, base) -> ok(view(row))  (no version bump: a no-op stays a no-op)
  //   token = crypto.randomUUID()
  //   batch:
  //     UPDATE workouts SET draft_doc=?, draft_updated_by=?, draft_updated_at=?, version=version+1, write_token=?token
  //       WHERE id=? AND version=?v
  //     DELETE FROM workout_exercises WHERE workout_id=? AND layer='draft' AND <guard: write_token = ?token>
  //     INSERT INTO workout_exercises SELECT ... FROM json_each(?rows) WHERE <guard>   (rows = indexRows(doc,'draft'))
  //   changes(first) === 0 -> conflict(await get(id))
  //
  // TODO publish(id, v):
  //   no draft -> ok(view)   ;   version mismatch -> conflict
  //   check = checkPublishable(draft, lib); !ok -> not_publishable
  //   token = crypto.randomUUID()
  //   batch (D1 batches can't pass values between statements, hence the subqueries):
  //     INSERT INTO workout_revisions (workout_id, doc, author, source, created_at)
  //       SELECT id, draft_doc, ?, ?, ? FROM workouts WHERE id=?1 AND version=?v AND draft_doc IS NOT NULL
  //       (the draft never round-trips through the Worker between check and write; graft from candidate 3)
  //     UPDATE workouts SET published_revision_id = (SELECT MAX(id) FROM workout_revisions WHERE workout_id=?1),
  //            published_doc = draft_doc, draft_doc=NULL, draft_updated_*=NULL,
  //            version=version+1, write_token=?token WHERE id=?1 AND version=?v
  //     DELETE index rows for both layers; INSERT published-layer rows   (both guarded on write_token = ?token)
  //   Ordering note: the revision INSERT runs before the UPDATE, so its guard is `version = v`; statements after
  //   the UPDATE guard on the token. Same transaction, so a lost race inserts nothing.
  //   Risk: checkPublishable ran on the draft read earlier; the INSERT copies the draft at write time. Both are
  //   pinned to version v, so they are the same doc.
  void db;
  void actor;
  void loadLibrary;
  throw new Error("not implemented");
}
