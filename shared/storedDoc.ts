/**
 * What every stored JSON doc aggregate (workouts in shared/workout/upcast.ts, programs in shared/program/doc.ts) shares:
 * the step chain from the stored schemaVersion up to the current one, and the two errors a read can end in.
 * Each aggregate keeps its own steps and its own read function (readDoc, readProgramDoc).
 */
export type Json = Record<string, unknown>;
export type Steps = Readonly<Record<number, (doc: Json) => Json>>;

export class StoredDocError extends Error {
  constructor(
    message: string,
    readonly schemaVersion: unknown,
  ) {
    super(message);
  }
}

/** The doc was written by a newer build than this one: the SPA should prompt to reload, not report corruption. */
export class NewerDocError extends StoredDocError {}

/** The step chain alone, over plain JSON. `noun` names the aggregate in errors ("stored program is not an object"). */
export function upcast(json: unknown, steps: Steps, target: number, noun: string): Json {
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new StoredDocError(`stored ${noun} is not an object`, undefined);
  const v = (json as Json).schemaVersion;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) throw new StoredDocError(`stored ${noun} has no valid schemaVersion (${String(v)})`, v);
  if (v > target) throw new NewerDocError(`stored ${noun} is schemaVersion ${v}, newer than this app (${target}); reload to update`, v);
  let doc = json as Json;
  for (let n = v + 1; n <= target; n++) {
    const step = steps[n];
    if (!step) throw new StoredDocError(`no upcast step to schemaVersion ${n}`, v);
    doc = step(doc);
  }
  return doc;
}

/** A stored doc column (TEXT) to a doc: JSON.parse, then the aggregate's read function. Bad JSON is a StoredDocError. */
export function parseStored<T>(json: string, read: (raw: unknown) => T, noun: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new StoredDocError(`stored ${noun} is not JSON`, undefined);
  }
  return read(raw);
}
