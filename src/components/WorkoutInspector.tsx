import { useLayoutEffect, useRef } from "react";
import type { ProgramDoc } from "../../shared/program/doc";
import { applyOverrides } from "../../shared/program/overrides";
import { placeLabel } from "../../shared/program/progress";
import type { Snapshot } from "../store/snapshot";
import { PlanChanges } from "./program";
import { jsonChanges, type DiffLine } from "../lib/jsonChanges";

function Lines({ lines }: { lines: DiffLine[] }) {
  return lines.map(line => (
    <div key={line.old ?? `+${line.next}`} className={`diff-line ${!line.old ? "diff-new" : !line.next ? "diff-old" : ""}`}>
      <span>{line.old}</span><span>{line.next}</span><span>{!line.old ? "+" : !line.next ? "−" : ""}</span>
      <code>{line.text}</code>
    </div>
  ));
}

export function WorkoutInspector({ data, program, id, close }: { data: Snapshot; program: ProgramDoc; id: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const y = window.scrollY;
    dialog.showModal();
    return () => {
      dialog.close();
      window.scrollTo(0, y);
    };
  }, []);
  const slot = program.slots.find(s => s.id === id);
  const run = data.workouts.find(w => w.id === slot?.workout);
  const applied = run && slot && applyOverrides(run.doc, slot.overrides ?? [], data.library);
  const diff = applied && jsonChanges(run?.doc, applied.doc);
  return (
    <dialog ref={ref} className="workout-inspector" aria-label="Workout JSON" onCancel={e => { e.preventDefault(); close(); }}>
      <header>
        <div><strong>{run?.doc.name ?? "Workout JSON"}</strong>
          <div className="small muted">{program.name} {slot && placeLabel(program, slot)}</div>
        </div>
        <button type="button" onClick={close}>× Close</button>
      </header>
      {diff && applied ? <>
        <PlanChanges results={applied.results} />
        <p className="small muted">{diff.changed ? "− Published   /   + In this program" : "No differences from the published workout."}</p>
        {diff.groups.map(group => {
          const key = group.lines[0]!.old ?? `+${group.lines[0]!.next}`;
          return group.folded ? <details key={key}>
            <summary>{group.lines.length} unchanged lines</summary>
            <Lines lines={group.lines} />
          </details> : <Lines key={key} lines={group.lines} />;
        })}
      </> : <p>This workout is no longer available.</p>}
    </dialog>
  );
}
