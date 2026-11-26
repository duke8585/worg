/** Sessions: insert-once by client id, read by anyone in the household. */
import type { Session, SessionInput } from "../shared/session";

type SessionRow = { id: string; person: string; workout_id: string; revision_id: number; finished_at: string; comment: string | null; recorded_at: string };

const toSession = (r: SessionRow): Session => ({
  id: r.id as Session["id"],
  person: r.person,
  workoutId: r.workout_id,
  revisionId: r.revision_id,
  finishedAt: r.finished_at,
  ...(r.comment === null ? {} : { comment: r.comment }),
  recordedAt: r.recorded_at,
});

/**
 * Idempotent: INSERT ... ON CONFLICT(id) DO NOTHING. Replaying the same outbox entry returns
 * { stored: "duplicate" }, which the outbox treats as success.
 * `person` comes from the authenticated login, never from the body.
 * Rejects (422) a revisionId that does not belong to workoutId: a corrupt queue entry must surface,
 * not be stored. The outbox keeps 4xx entries visible in the UI instead of retrying forever.
 */
export async function recordSession(db: D1Database, person: string, input: SessionInput, now: string): Promise<{ stored: "new" | "duplicate" } | { error: "revision_mismatch" }> {
  // The revision check sits in the INSERT's WHERE, so check and insert are one statement.
  const res = await db
    .prepare(
      `INSERT INTO sessions (id, person, workout_id, revision_id, finished_at, comment, recorded_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM workout_revisions WHERE id = ?4 AND workout_id = ?3)
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(input.id, person, input.workoutId, input.revisionId, input.finishedAt, input.comment ?? null, now)
    .run();
  if (res.meta.changes === 1) return { stored: "new" };
  const exists = await db.prepare("SELECT 1 FROM sessions WHERE id = ?1").bind(input.id).first();
  return exists ? { stored: "duplicate" } : { error: "revision_mismatch" };
}

/** Newest first. `since` is an ISO date or datetime compared against finished_at. */
export async function listSessions(db: D1Database, filter: { person?: string; workoutId?: string; since?: string; limit: number }): Promise<Session[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM sessions WHERE (?1 IS NULL OR person = ?1) AND (?2 IS NULL OR workout_id = ?2) AND (?3 IS NULL OR finished_at >= ?3)
       ORDER BY finished_at DESC LIMIT ?4`,
    )
    .bind(filter.person ?? null, filter.workoutId ?? null, filter.since ?? null, filter.limit)
    .all<SessionRow>();
  return results.map(toSession);
}
