/**
 * A finished session: one "Done" at the end of a run. No per-set data (decisions.md).
 * The id is minted on the device when Done is tapped, so the offline outbox can replay the same
 * insert any number of times and the server stores it once (INSERT ... ON CONFLICT DO NOTHING).
 */
import { z } from "zod";
import { ProgramIdSchema, SlotIdSchema } from "./program/doc";
import { normalizeInstant } from "./program/progress";

export const SessionIdSchema = z.uuid().brand<"SessionId">();

/** What the SPA sends (and queues offline). `person` is NOT here: the server takes it from the login. */
export const SessionInputSchema = z.object({
  id: SessionIdSchema,
  workoutId: z.string().min(1),
  /** The published revision that was played. Required: drafts can't be run. */
  revisionId: z.number().int().positive(),
  /** Device time of Done, normalized to ms precision here at the boundary, so finished_at compares correctly as text in SQL. */
  finishedAt: z.iso.datetime().transform(normalizeInstant),
  comment: z.string().max(2000).optional(),
  /**
   * "This run filled that slot of that program" (shared/program/progress.ts). Stamped on the device at Done, so it rides
   * along with the insert-once session. Both ids or no tag; the sessions table CHECKs the same.
   */
  program: z.object({ programId: ProgramIdSchema, slotId: SlotIdSchema }).strict().optional(),
});
export type SessionInput = z.infer<typeof SessionInputSchema>;

export type Session = SessionInput & { person: string; recordedAt: string };
