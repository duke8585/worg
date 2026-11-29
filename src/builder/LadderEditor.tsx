/**
 * A pyramid or drop item in the builder: the highlighted Top and the Step generate the chain (shared/ladder.ts, the same
 * function setPrescription runs), shown as bars. Tapping a bar edits that one step; a step that differs from the
 * calculated value is striped. Every change is a setPrescription op:
 *   top / step   {ladder}            -> the shared op path recalculates targets (hand edits are overwritten)
 *   one step     {targets, ladder}   -> stored as given, the ladder stays as the generator
 */
import { useState } from "react";
import { chainSummary, chainTop, inferStep, type Ladder, type LadderMode, ladderChain, ladderProblem, maxTarget } from "../../shared/ladder";
import { amountOf, isTimed, type Target, withAmount } from "../../shared/target";
import { ChainBars } from "../components/ChainBars";
import { LabelRow, NumberField, TargetEditor } from "./fields";

type Props = {
  mode: LadderMode;
  item: { targets: Target[]; ladder?: Ladder };
  rounds: number;
  onPrescription: (p: { ladder?: Ladder; targets?: Target[] }) => void;
};

const stepName = (mode: LadderMode, k: number): string => (mode === "pyramid" ? `Set ${k + 1}` : k === 0 ? "Top" : `Drop ${k}`);

export function LadderEditor({ mode, item, rounds, onPrescription }: Props) {
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  // A chain without a ladder (hand-set over MCP, or from schema v1) shows a ladder guessed from it; nothing is striped.
  const ladder = item.ladder ?? { top: maxTarget(item.targets), step: inferStep(mode, item.targets) };
  const calc = item.ladder ? ladderChain(mode, item.ladder, item.targets) : null;
  const differs = item.targets.map((t, k) => calc !== null && (calc[k] === undefined || amountOf(calc[k]!) !== amountOf(t) || isTimed(calc[k]!) !== isTimed(t)));

  const setLadder = (next: Ladder): void => {
    const p = ladderProblem(mode, next);
    setProblem(p);
    if (p) return;
    setEditing(null);
    onPrescription({ ladder: next });
  };
  const setStep = (k: number, t: Target): void => {
    const targets = item.targets.map((x, n) => (n === k ? t : x));
    onPrescription(item.ladder ? { targets, ladder: item.ladder } : { targets });
  };
  const open = editing !== null && editing < item.targets.length ? editing : null;
  const current = open === null ? null : item.targets[open]!;

  return (
    <div className="ladder">
      <div className="ladder-fields">
        <div className="top-field">
          <LabelRow info="top">
            <span className="num-label">Top</span>
          </LabelRow>
          <TargetEditor label="Top" target={ladder.top} onChange={(t) => setLadder({ ...ladder, top: t })} />
        </div>
        <NumberField label="Step" info="step" value={ladder.step} min={1} max={isTimed(ladder.top) ? 3600 : 500} stepper onCommit={(n) => n !== undefined && setLadder({ ...ladder, step: n })} className="step-field" />
      </div>
      {problem && (
        <p className="small warn ladder-problem" role="status">
          Not changed: {problem}.
        </p>
      )}
      <ChainBars
        targets={item.targets}
        top={chainTop(mode, item.targets, item.ladder !== undefined)}
        label={mode === "pyramid" ? "Pyramid steps" : "Drop steps"}
        differs={differs}
        selected={open}
        onSelect={(k) => setEditing(open === k ? null : k)}
        stepName={(k) => stepName(mode, k)}
      />
      {open !== null && current && (
        <div className="bar-edit">
          <span className="step-label">{stepName(mode, open)}</span>
          <NumberField
            label={`${stepName(mode, open)} ${isTimed(current) ? "seconds" : "reps"}`}
            hideLabel
            value={amountOf(current)}
            min={1}
            max={isTimed(current) ? 3600 : 500}
            unit={isTimed(current) ? "s" : "reps"}
            onCommit={(n) => n !== undefined && setStep(open, withAmount(current, n, current.kg))}
            className="amount"
          />
          <span className="at" aria-hidden="true">
            @
          </span>
          <NumberField
            label={`${stepName(mode, open)} kg`}
            hideLabel
            value={current.kg}
            optional
            min={0.5}
            max={500}
            step={0.5}
            unit="kg"
            unitAlways
            placeholder="-"
            onCommit={(kg) => setStep(open, withAmount(current, amountOf(current), kg))}
            className="kg"
          />
          <button type="button" className="ghost icon small-icon" aria-label="Close step editor" onClick={() => setEditing(null)}>
            ×
          </button>
        </div>
      )}
      <p className="small muted ladder-sum">
        {chainSummary(mode, item.targets)}
        {rounds > 1 ? `, ${rounds} rounds` : ""}
      </p>
    </div>
  );
}
