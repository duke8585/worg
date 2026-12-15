/**
 * Editing a program: every change is a batch of shared program ops (shared/program/ops.ts), applied locally at once and
 * sent in order, each at the version the previous one returned. Programs have no draft, so a confirmed batch is live.
 *
 * Much smaller than the workout draft machine (draftMachine.ts): one batch per gesture, no merging of batches.
 * A conflict (someone else wrote first) or a rejected batch drops every unsent change and shows the server's program.
 * Archive and restore lock editing while they run. With nothing pending, a newer version of the program arriving from
 * outside (a snapshot reload after someone else's edit) is adopted. Versions only move forward: an ack or a reload never
 * replaces a newer program the editor or the snapshot already has (snapshot.ts setProgram holds the same rule).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProgramDoc } from "../../shared/program/doc";
import { applyProgramOps, type ProgramOp } from "../../shared/program/ops";
import { type ProgramRow, setProgram } from "../store/snapshot";
import type { Notice } from "../components/SaveStatus";
import { programApi } from "./programApi";

export type Busy = "archive" | "restore" | null;
export type EditState = { program: ProgramRow; doc: ProgramDoc; pending: number; notice: Notice | null; busy: Busy };

/**
 * The editor's truth, in one ref so async callbacks never read a stale render. `confirmed`: the server's latest answer;
 * `doc`: confirmed plus the pending batches; `generation`: bumped when unsent batches are dropped, so they are not sent.
 */
type Core = { confirmed: ProgramRow; doc: ProgramDoc; pending: number; generation: number; busy: Busy };

/** Of two versions of one program, the later. */
const newest = (a: ProgramRow, b: ProgramRow): ProgramRow => (b.id === a.id && b.version > a.version ? b : a);

const viewOf = (c: Core, notice: Notice | null): EditState => ({ program: c.confirmed, doc: c.doc, pending: c.pending, notice, busy: c.busy });

/**
 * `latest`: the program as the page currently knows it (snapshot or fetch). `known`: workout ids ops may point a slot at
 * (snapshot.ts knownWorkouts).
 */
export function useProgramEdit(latest: ProgramRow, known: ReadonlySet<string>) {
  const core = useRef<Core>({ confirmed: latest, doc: latest.doc, pending: 0, generation: 0, busy: null });
  const [state, setState] = useState<EditState>(() => viewOf(core.current, null));
  /** Derive React state from the core in one setState. `notice` undefined keeps the current one. */
  const sync = useCallback((notice?: Notice | null): void => setState((s) => viewOf(core.current, notice === undefined ? s.notice : notice)), []);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const outside = useRef(latest);
  outside.current = latest;

  /** Take the server's program (or the newer one from outside) and drop everything unsent. */
  const adopt = useCallback(
    (program: ProgramRow, notice: Notice | null): void => {
      const c = core.current;
      const p = newest(program, outside.current);
      core.current = { ...c, confirmed: p, doc: p.doc, pending: 0, generation: c.generation + 1 };
      setProgram(p);
      sync(notice);
    },
    [sync],
  );

  /** With nothing in flight, show a newer version from outside. Runs when one arrives and when the editor goes idle. */
  const catchUp = useCallback((): boolean => {
    const c = core.current;
    const o = outside.current;
    if (o.id !== c.confirmed.id || o.version <= c.confirmed.version || c.pending > 0 || c.busy !== null) return false;
    core.current = { ...c, confirmed: o, doc: o.doc };
    sync();
    return true;
  }, [sync]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `latest` is read through `outside`; its change is the trigger.
  useEffect(() => {
    catchUp();
  }, [latest, catchUp]);

  const dispatch = useCallback(
    (ops: ProgramOp[]): void => {
      const c = core.current;
      if (c.busy !== null) return;
      const local = applyProgramOps(c.doc, ops, known);
      if (!local.ok) {
        sync({ kind: "rejected", message: local.error.message, lost: 0 });
        return;
      }
      core.current = { ...c, doc: local.doc, pending: c.pending + 1 };
      sync(null);
      const gen = c.generation;
      // The chain must always settle (archive waits on it): anything thrown becomes a failed notice.
      queue.current = queue.current.then(async () => {
        if (gen !== core.current.generation) return;
        const { confirmed } = core.current;
        const r = await programApi.ops(confirmed.id, confirmed.version, ops);
        const now = core.current;
        if (gen !== now.generation) return;
        if (r.ok) {
          const pending = now.pending - 1;
          core.current = { ...now, confirmed: r.program, pending, doc: pending === 0 ? r.program.doc : now.doc };
          setProgram(r.program);
          if (!catchUp()) sync();
          return;
        }
        if (r.reason === "conflict") return adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
        if (r.reason === "invalid_op") return adopt(now.confirmed, { kind: "rejected", message: r.message, lost: now.pending });
        adopt(now.confirmed, { kind: "failed", message: r.message, lost: now.pending, newer: r.newer });
      }).catch((e: unknown) => adopt(core.current.confirmed, { kind: "failed", message: e instanceof Error ? e.message : String(e), lost: core.current.pending }));
    },
    [known, adopt, catchUp, sync],
  );

  /**
   * Archive or restore: locks editing, waits for queued edits, then writes at the confirmed version. Runs only if every
   * edit flushed meanwhile succeeded as ours (the draft machine's Lock.outcome rule): after a conflict or a failure the
   * program is not what the user saw, so nothing is archived and that notice stays. No reload needed after a restore:
   * the snapshot already has the runs and slot availability of archived programs.
   */
  const setArchived = useCallback(
    async (archived: boolean): Promise<void> => {
      if (core.current.busy !== null) return;
      const gen = core.current.generation;
      core.current = { ...core.current, busy: archived ? "archive" : "restore" };
      sync();
      await queue.current;
      if (core.current.generation !== gen) {
        // A queued edit conflicted or failed (adopt bumped the generation): keep its notice, write nothing.
        core.current = { ...core.current, busy: null };
        sync();
        return;
      }
      const p = core.current.confirmed;
      const r = archived ? await programApi.archive(p.id, p.version) : await programApi.unarchive(p.id, p.version);
      core.current = { ...core.current, busy: null };
      if (r.ok) adopt(r.program, null);
      else if (r.reason === "conflict") adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
      else if (r.reason === "failed") sync({ kind: "failed", message: r.message, lost: 0, newer: r.newer });
      else sync({ kind: "rejected", message: r.message, lost: 0 });
    },
    [adopt, sync],
  );

  const dismiss = useCallback(() => setState((s) => ({ ...s, notice: null })), []);
  return { state, dispatch, setArchived, dismiss };
}
