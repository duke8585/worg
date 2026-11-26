/** Sessions: insert-once by client id, read by anyone in the household. */
import type { Session, SessionInput } from "../shared/session";

/**
 * Idempotent: INSERT ... ON CONFLICT(id) DO NOTHING. Replaying the same outbox entry returns
 * { stored: "duplicate" }, which the outbox treats as success.
 * `person` comes from the authenticated login, never from the body.
 * Rejects (422) a revisionId that does not belong to workoutId: a corrupt queue entry must surface,
 * not be stored. The outbox keeps 4xx entries visible in the UI instead of retrying forever.
 */
export async function recordSession(db: D1Database, person: string, input: SessionInput, now: string): Promise<{ stored: "new" | "duplicate" } | { error: "revision_mismatch" }> {
  throw new Error("not implemented");
}

export async function listSessions(db: D1Database, filter: { person?: string; workoutId?: string; since?: string; limit: number }): Promise<Session[]> {
  throw new Error("not implemented");
}
