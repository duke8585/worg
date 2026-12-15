/** Sessions: insert-once by client id, read by anyone in the household. */
import type { ProgramRun } from "../shared/program/progress";
import type { Session, SessionInput } from "../shared/session";
import { normalizeInstant } from "../shared/time";
import { slotAllocated } from "./programs";

type SessionRow = {
  id: string;
  person: string;
  workout_id: string;
  revision_id: number;
  finished_at: string;
  comment: string | null;
  recorded_at: string;
  program_id: string | null;
  program_slot_id: string | null;
};

const toSession = (r: SessionRow): Session => ({
  id: r.id as Session["id"],
  person: r.person,
  workoutId: r.workout_id,
  revisionId: r.revision_id,
  finishedAt: r.finished_at,
  ...(r.comment === null ? {} : { comment: r.comment }),
  ...(r.program_id === null || r.program_slot_id === null ? {} : { program: { programId: r.program_id, slotId: r.program_slot_id } }),
  recordedAt: r.recorded_at,
});

export type RecordError = "revision_mismatch" | "unknown_program";

/**
 * Idempotent: INSERT ... ON CONFLICT(id) DO NOTHING. Replaying the same outbox entry returns
 * { stored: "duplicate" }, which the outbox treats as success.
 * `person` comes from the authenticated login, never from the body.
 * Rejects (422) a revisionId that does not belong to workoutId: a corrupt queue entry must surface,
 * not be stored. The outbox keeps 4xx entries visible in the UI instead of retrying forever.
 *
 * A program tag must name an existing program (programs are never deleted) and a slot id that program has allocated at
 * some point (number <= slotSeq), else `unknown_program`. The slot need NOT still be in the doc, nor point at this
 * workout: it may have been removed or repointed while the phone was offline, and the session must still be stored.
 * progress.ts ignores runs of removed slots.
 */
export async function recordSession(db: D1Database, person: string, input: SessionInput, now: string): Promise<{ stored: "new" | "duplicate" } | { error: RecordError }> {
  const tag = input.program ?? null;
  // Both checks sit in the INSERT's WHERE, so check and insert are one statement.
  const res = await db
    .prepare(
      `INSERT INTO sessions (id, person, workout_id, revision_id, finished_at, comment, recorded_at, program_id, program_slot_id)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
       WHERE EXISTS (SELECT 1 FROM workout_revisions WHERE id = ?4 AND workout_id = ?3)
         AND (?8 IS NULL OR ${slotAllocated("?8", "?9")})
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(input.id, person, input.workoutId, input.revisionId, input.finishedAt, input.comment ?? null, now, tag?.programId ?? null, tag?.slotId ?? null)
    .run();
  if (res.meta.changes === 1) return { stored: "new" };
  const exists = await db.prepare("SELECT 1 FROM sessions WHERE id = ?1").bind(input.id).first();
  if (exists) return { stored: "duplicate" };
  const revision = await db.prepare("SELECT 1 FROM workout_revisions WHERE id = ?1 AND workout_id = ?2").bind(input.revisionId, input.workoutId).first();
  return { error: revision ? "unknown_program" : "revision_mismatch" };
}

/**
 * Newest first. `since` is an ISO date or datetime (the caller has checked it parses); it goes through the same
 * normalizeInstant as finished_at on the way in, so the string comparison is an instant comparison.
 */
export async function listSessions(db: D1Database, filter: { person?: string; workoutId?: string; programId?: string; since?: string; limit: number }): Promise<Session[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM sessions WHERE (?1 IS NULL OR person = ?1) AND (?2 IS NULL OR workout_id = ?2) AND (?3 IS NULL OR finished_at >= ?3)
         AND (?5 IS NULL OR program_id = ?5)
       ORDER BY finished_at DESC, id DESC LIMIT ?4`,
    )
    .bind(filter.person ?? null, filter.workoutId ?? null, filter.since === undefined ? null : normalizeInstant(filter.since), filter.limit, filter.programId ?? null)
    .all<SessionRow>();
  return results.map(toSession);
}

/**
 * One person's newest run per (program, slot), in the total order progress.ts uses (finished_at, then session id).
 * Bounded by the number of slots ever tagged; callers filter it to the current slots (progress.ts currentRuns).
 */
export async function latestRuns(db: D1Database, person: string): Promise<ProgramRun[]> {
  const { results } = await db
    .prepare(
      `SELECT id, program_id, program_slot_id, finished_at FROM (
         SELECT id, program_id, program_slot_id, finished_at,
                ROW_NUMBER() OVER (PARTITION BY program_id, program_slot_id ORDER BY finished_at DESC, id DESC) AS n
         FROM sessions WHERE person = ?1 AND program_id IS NOT NULL
       ) WHERE n = 1`,
    )
    .bind(person)
    .all<{ id: string; program_id: string; program_slot_id: string; finished_at: string }>();
  return results.map((r) => ({ sessionId: r.id, programId: r.program_id, slotId: r.program_slot_id, finishedAt: r.finished_at }));
}
