/**
 * Offline session queue (same idea as fridge-door src/store/outbox.ts, narrowed to the one write
 * worg allows offline). The runner never talks to the network: "Done" always goes through here.
 *
 *   tap Done -> enqueue({ id: crypto.randomUUID(), workoutId, revisionId, finishedAt, comment }, user)
 *            -> entry is in IndexedDB before the UI says "saved"
 *            -> flush() now if online, else on `online` event / app start / SW background sync
 *
 * Replay safety: the id is minted once, at enqueue, so a flush that dies after the server stored
 * the row but before the response arrived simply re-sends; the server answers "duplicate" and the
 * entry is removed. Nothing here needs a lock: entries are per-device and the server dedupes.
 */
import type { SessionInput } from "../../shared/session";

export type OutboxEntry = {
  session: SessionInput;
  /** Login that ran it. Flushed only while the same login is active (a shared phone must not file A's session as B). */
  queuedBy: string;
  attempts: number;
  /** Set on a 4xx: kept and shown ("couldn't save session"), not retried. */
  rejected?: { status: number; message: string };
};

export async function enqueueSession(session: SessionInput, user: string): Promise<void> {
  throw new Error("not implemented");
}

/**
 * Send pending entries one by one, oldest first. 2xx (new or duplicate) -> delete; 4xx -> mark rejected;
 * network error / 5xx -> stop, keep, retry later (backoff by `attempts`). Safe to call concurrently
 * from two tabs: worst case both send the same entry and the server dedupes.
 */
export async function flushOutbox(currentUser: string): Promise<{ sent: number; pending: number; rejected: number }> {
  throw new Error("not implemented");
}

/** For the "1 session waiting to sync" badge and the history page (merged with server sessions by id). */
export async function pendingSessions(): Promise<OutboxEntry[]> {
  throw new Error("not implemented");
}
