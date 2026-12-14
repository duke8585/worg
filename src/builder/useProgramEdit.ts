/**
 * Editing a program: every change is a batch of shared program ops (shared/program/ops.ts), applied locally at once and
 * sent in order, each at the version the previous one returned. Programs have no draft, so a confirmed batch is live.
 *
 * Much smaller than the workout draft machine (draftMachine.ts): one batch per gesture, no merging of batches, no lock.
 * A conflict (someone else wrote first) or a rejected batch drops every unsent change and shows the server's program.
 */
import { useCallback, useRef, useState } from "react";
import type { ProgramDoc } from "../../shared/program/doc";
import { applyProgramOps, type ProgramOp } from "../../shared/program/ops";
import { type ProgramEntry, setProgram } from "../store/snapshot";
import { programApi } from "./programApi";

export type EditNotice = { kind: "conflict"; by: string } | { kind: "rejected" | "failed"; message: string };
export type EditState = { program: ProgramEntry; doc: ProgramDoc; pending: number; notice: EditNotice | null };

/** `known`: workout ids a slot may be pointed at (the run list); slots already pointing elsewhere stay valid. */
export function useProgramEdit(initial: ProgramEntry, known: ReadonlySet<string>) {
  const [state, setState] = useState<EditState>({ program: initial, doc: initial.doc, pending: 0, notice: null });
  const confirmed = useRef(initial);
  const docRef = useRef(initial.doc);
  /** Batches applied locally and not yet confirmed. At 0 the server's doc is the doc. */
  const pending = useRef(0);
  // Batches queued before a failure belong to a dropped generation and are not sent.
  const generation = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const adopt = useCallback((program: ProgramEntry, notice: EditNotice | null): void => {
    generation.current++;
    pending.current = 0;
    confirmed.current = program;
    docRef.current = program.doc;
    setProgram(program);
    setState({ program, doc: program.doc, pending: 0, notice });
  }, []);

  const dispatch = useCallback(
    (ops: ProgramOp[]): void => {
      const local = applyProgramOps(docRef.current, ops, known);
      if (!local.ok) {
        setState((s) => ({ ...s, notice: { kind: "rejected", message: local.error.message } }));
        return;
      }
      docRef.current = local.doc;
      pending.current++;
      setState((s) => ({ ...s, doc: local.doc, pending: pending.current, notice: null }));
      const gen = generation.current;
      queue.current = queue.current.then(async () => {
        if (gen !== generation.current) return;
        const r = await programApi.ops(confirmed.current.id, confirmed.current.version, ops);
        if (gen !== generation.current) return;
        if (r.ok) {
          confirmed.current = r.program;
          setProgram(r.program);
          pending.current--;
          if (pending.current === 0) docRef.current = r.program.doc;
          setState((s) => ({ ...s, program: r.program, pending: pending.current, doc: docRef.current }));
          return;
        }
        if (r.reason === "conflict") return adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
        adopt(confirmed.current, { kind: r.reason === "invalid_op" ? "rejected" : "failed", message: r.message });
      });
    },
    [known, adopt],
  );

  /** Archive or restore: waits for queued edits, then writes at the confirmed version. */
  const setArchived = useCallback(
    async (archived: boolean): Promise<void> => {
      await queue.current;
      const p = confirmed.current;
      const r = archived ? await programApi.archive(p.id, p.version) : await programApi.unarchive(p.id, p.version);
      if (r.ok) adopt(r.program, null);
      else if (r.reason === "conflict") adopt(r.current, { kind: "conflict", by: r.current.updatedBy });
      else setState((s) => ({ ...s, notice: { kind: "failed", message: r.message } }));
    },
    [adopt],
  );

  const dismiss = useCallback(() => setState((s) => ({ ...s, notice: null })), []);
  return { state, dispatch, setArchived, dismiss };
}
