/**
 * A pyramid or drop chain as bars: height by value, the value in the bar, the top bar darker. One component for every
 * place a chain is shown: the builder (clickable, hand edits striped), the runner (current step marked) and the help
 * page (read-only). The caller passes `top` from ladder.chainTop, so the top bar is chosen the same way everywhere.
 */
import { amountOf, isTimed, type Target } from "../../shared/target";

type Props = {
  targets: readonly Target[];
  top: number;
  /** Accessible name of the whole chain, e.g. "Pyramid steps". */
  label: string;
  size?: "edit" | "mini";
  /** Runner: the step being played; earlier steps are dimmed. */
  at?: number;
  /** Builder: steps that differ from the calculated chain (striped). */
  differs?: readonly boolean[];
  /** Builder: the step whose editor is open. */
  selected?: number | null;
  /** Builder: makes every bar a button. `name` is the step's accessible name. */
  onSelect?: (k: number) => void;
  stepName?: (k: number) => string;
};

export function ChainBars({ targets, top, label, size = "edit", at, differs, selected, onSelect, stepName = (k) => `Step ${k + 1}` }: Props) {
  const max = Math.max(...targets.map(amountOf));
  const unit = targets.every(isTimed) ? "s" : "";
  return (
    <ol className={`chain-bars ${size}`} aria-label={label}>
      {targets.map((t, k) => {
        const cls = [
          "chain-bar",
          k === top ? "top" : "",
          differs?.[k] ? "differs" : "",
          selected === k ? "on" : "",
          at !== undefined && k < at ? "done" : "",
          at === k ? "now" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const style = { height: `${Math.max(12, (amountOf(t) / max) * 100)}%` };
        const text = `${amountOf(t)}${unit}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a step is its position in the chain
          <li key={k} aria-current={at === k ? "step" : undefined}>
            {onSelect ? (
              <button type="button" className={cls} style={style} aria-expanded={selected === k} aria-label={`${stepName(k)}: ${text}${differs?.[k] ? ", changed by hand" : ""}. Edit`} onClick={() => onSelect(k)}>
                {text}
              </button>
            ) : (
              <span className={cls} style={style}>
                {text}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
