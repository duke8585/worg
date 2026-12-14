/**
 * Editing a program: every change is a batch of shared program ops (shared/program/ops.ts), applied locally at once and
 * sent in order, each at the version the previous one returned. Programs have no draft, so a confirmed batch is live.
 *
 * Much smaller than the workout draft machine (draftMachine.ts): one batch per gesture, no merging of batches.
 * A conflict (someone else wrote first) or a rejected batch drops every unsent change and shows the server's program.
 * Archive and restore lock editing while they run. With nothing pending, a newer version of the program arriving from
 * outside (a snapshot reload after someone else's edit) is adopted.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProgramDoc } from "../../shared/program/doc";
import { applyProgramOps, type ProgramOp } from "../../shared/program/ops";
import { loadSnapshot, type ProgramEntry, setProgram } from "../store/snapshot";
import type { Notice } from "./draftMachine";
import { programApi } from "./programApi";

export type Busy = "archive" | "restore" | null;
export type EditState = { program: ProgramEntry; doc: ProgramDoc; pending: number; notice: Notice | null; busy: Busy };

/**
 * The editor's truth, in one ref so async callbacks never read a stale render. `confirmed`: the server's latest answer;
 * `doc`: confirmed plus the pending batches; `generation`: bumped when unsent batches are dropped, so they are not sent.
 */
type Core = { confirmed: ProgramEntry; doc: ProgramDoc; pending: number; generation: number; busy: Busy };

const viewOf = (c: Core, notice: Notice | null): EditState => ({ program: c.confirmed, doc: c.doc, pending: c.pending, notice, busy: c.busy });

/**
 * `latest`: the program as the page currently knows it (snapshot or fetch). `known`: workout ids ops may point a slot at
 * (snapshot.ts knownWorkouts).
 */
export function useProgramEdit(latest: ProgramEntry, known: ReadonlySet<string>) {
  const core = useRef<Core>({ confirmed: latest, doc: latest.doc, pending: 0, generation: 0, busy: null });
  const [state, setState] = useState<EditState>(() => viewOf(core.current, null));
  /** Derive React state from the core in one setState. `notice` undefined keeps the current one. */
  const sync = useCallback((notice?: Notice | null): void => setState((s) => viewOf(core.current, notice === undefined ? s.notice : notice)), []);
  const queue = useRef<Promise<void>>(Promise.resolve());

  /** Take the server's program and drop everything unsent. */
  const adopt = useCallback(
    (program: ProgramEntry, notice: Notice | null): void => {
      const c = core.current;
      core.current = { ...c, confirmed: program, doc: program.doc, pending: 0, generation: c.generation + 1 };
      setProgram(program);
      sync(notice);
    },
    [sync],
  );

  // A newer version from outside, while this editor has nothing in flight: show it.
  useEffect(() => {
    const c = core.current;
    if (latest.id !== c.confirmed.id || latest.version <= c.confirmed.version || c.pending > 0 || c.busy !== null) return;
    core.current = { ...c, confirmed: latest, doc: latest.doc };
    sync();
  }, [latest, sync]);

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
          return sync();
        }
        if (r.reason === "conflict") return adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
        adopt(now.confirmed, { kind: r.reason === "invalid_op" ? "rejected" : "failed", message: r.message, lost: now.pending });
      });
    },
    [known, adopt, sync],
  );

  /**
   * Archive or restore: locks editing, waits for queued edits, then writes at the confirmed version. A restore reloads
   * the snapshot: runs and slot availability of archived programs are not in it.
   */
  const setArchived = useCallback(
    async (archived: boolean): Promise<void> => {
      if (core.current.busy !== null) return;
      core.current = { ...core.current, busy: archived ? "archive" : "restore" };
      sync();
      await queue.current;
      const p = core.current.confirmed;
      const r = archived ? await programApi.archive(p.id, p.version) : await programApi.unarchive(p.id, p.version);
      core.current = { ...core.current, busy: null };
      if (r.ok) {
        adopt(r.program, null);
        if (!archived) void loadSnapshot();
      } else if (r.reason === "conflict") adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
      else sync({ kind: "failed", message: r.message, lost: 0 });
    },
    [adopt, sync],
  );

  const dismiss = useCallback(() => setState((s) => ({ ...s, notice: null })), []);
  return { state, dispatch, setArchived, dismiss };
}
