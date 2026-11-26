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
 * Example of a future step (not real): v1 -> v2 adds `tempo` to sets items.
 *   2: (doc) => mapBlocks(doc, "sets", (b) => ({ ...b, items: b.items.map((i) => ({ ...i, tempo: null })) }))
 */
import { CURRENT_SCHEMA_VERSION, type WorkoutDoc, WorkoutDocSchema } from "./doc";

type Json = Record<string, unknown>;

/** Step to version N, keyed by N. Contiguous from 2 to CURRENT_SCHEMA_VERSION (asserted by a unit test). */
const STEPS: Record<number, (doc: Json) => Json> = {};

export class StoredDocError extends Error {
  constructor(
    message: string,
    readonly schemaVersion: unknown,
  ) {
    super(message);
  }
}

/**
 * Upcast then validate. Throws StoredDocError for a version newer than this build knows (an old
 * cached SPA reading a doc written by a newer Worker: the SPA should prompt to reload) or for a doc
 * that fails validation after upcasting (a bug; never silently dropped).
 */
export function readDoc(json: unknown): WorkoutDoc {
  // TODO: v = json.schemaVersion; if v > CURRENT -> StoredDocError("newer"); for n in v+1..CURRENT: json = STEPS[n](json)
  //       return WorkoutDocSchema.parse(json)  (wrap ZodError into StoredDocError)
  void STEPS;
  void CURRENT_SCHEMA_VERSION;
  void WorkoutDocSchema;
  throw new Error("not implemented");
}

/** Helper for steps: apply `f` to every block of one kind, as plain JSON. */
export function mapBlocks(doc: Json, kind: string, f: (block: Json) => Json): Json {
  throw new Error("not implemented");
}
