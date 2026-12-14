/**
 * Schema evolution of stored docs. The ONLY entry point for JSON that came out of storage
 * (D1 draft_doc, workout_revisions.doc, IndexedDB cache). Never parse a stored doc with
 * WorkoutDocSchema directly.
 *
 * Rules:
 * - A change to any block kind's stored shape bumps CURRENT_SCHEMA_VERSION (one doc-wide version,
 *   not one per kind: per-kind versions make a version matrix that every reader must reason about).
 * - Each step is (vN json) -> (vN+1 json) over plain JSON. A step never imports current types:
 *   it freezes the old shape it reads as a local type, so later changes can't silently alter history.
 * - A kind-local change is a step that maps only that kind's blocks (mapBlocks below), so in practice
 *   the per-kind change is still written next to the kind's knowledge in the step's body.
 * - Adding a kind also bumps the version (identity step), so an old cached SPA meeting the new kind
 *   reports "newer, reload" instead of "invalid".
 * - Stored revisions are never rewritten. Drafts are rewritten at the current version on their next save.
 *
 * Steps so far: 2 = the sets ladder model (setsV1toV2 below). A step sets `schemaVersion` itself.
 */
import { type Json, StoredDocError, type Steps, upcast } from "../storedDoc";
import { CURRENT_SCHEMA_VERSION, type WorkoutDoc, WorkoutDocSchema } from "./doc";

/** Step to version N, keyed by N. Contiguous from 2 to CURRENT_SCHEMA_VERSION (asserted by a unit test). */
export const STEPS: Steps = {
  2: (doc) => ({ ...mapBlocks(doc, "sets", setsV1toV2), schemaVersion: 2 }),
};

/** v1 `sets` as stored (frozen here, never the current type). restSeconds was the rest after each round of the group. */
type SetsV1 = Json & { mode: "straight" | "pyramid" | "drop"; restSeconds: number; items: (Json & { sets: number; targets: Json[] })[] };

/**
 * v1 -> v2: the ladder model (rationale.md item 55). Blocks gain `rounds` and `roundRestSeconds` (v2 default 90s).
 *   straight  unchanged.
 *   pyramid   targets per set kept as the chain, no ladder, rounds 1; restSeconds keeps its meaning (between sets).
 *   drop      each old set becomes a round: rounds = the largest old `sets`, the old rest becomes the rest between
 *             rounds, no rest between drops, every item one set. Items with fewer old sets now run every round
 *             (v2 rounds are block-level).
 */
function setsV1toV2(json: Json): Json {
  const b = json as SetsV1;
  if (b.mode !== "drop") return { ...b, rounds: 1, roundRestSeconds: 90 };
  const rounds = Math.max(1, ...b.items.map((i) => i.sets));
  return { ...b, restSeconds: 0, rounds, roundRestSeconds: b.restSeconds, items: b.items.map((i) => ({ ...i, sets: 1 })) };
}

/**
 * Upcast (shared/storedDoc.ts) then validate. Throws StoredDocError for a version newer than this build knows (an old
 * cached SPA reading a doc written by a newer Worker: the SPA should prompt to reload) or for a doc
 * that fails validation after upcasting (a bug; never silently dropped).
 */
export function readDoc(json: unknown): WorkoutDoc {
  const parsed = WorkoutDocSchema.safeParse(upcast(json, STEPS, CURRENT_SCHEMA_VERSION, "workout"));
  if (!parsed.success) throw new StoredDocError(`stored workout is invalid: ${parsed.error.message}`, (json as Json).schemaVersion);
  return parsed.data;
}

/** Helper for steps: apply `f` to every block of one kind, as plain JSON. */
export function mapBlocks(doc: Json, kind: string, f: (block: Json) => Json): Json {
  return { ...doc, blocks: (doc.blocks as Json[]).map((b) => (b.kind === kind ? f(b) : b)) };
}
