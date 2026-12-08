/**
 * Small inputs for the builder. They keep their own text while typing and commit a parsed value on blur or Enter, so a
 * half-typed number never becomes an op; steppers commit at once and repeat while held. Out-of-range input is clamped before it is sent.
 */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { GlossaryKey } from "../../shared/glossary";
import { isTimed, type Target } from "../../shared/target";
import { Info } from "./Info";

type NumberProps = {
  label: string;
  value: number | undefined;
  onCommit: (value: number | undefined) => void;
  min: number;
  max: number;
  step?: number;
  /** Allow clearing the field (an optional value like kg). */
  optional?: boolean;
  unit?: string;
  /** Show the unit next to an empty field too (kg: "- kg"); otherwise it appears with a value. */
  unitAlways?: boolean;
  stepper?: boolean;
  /** Hide the label visually (it stays the accessible name). */
  hideLabel?: boolean;
  placeholder?: string;
  className?: string;
  /** Glossary term explained by an "i" next to the label. */
  info?: GlossaryKey;
};

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

export function NumberField({ label, value, onCommit, min, max, step = 1, optional, unit, unitAlways, stepper, hideLabel, placeholder, className, info }: NumberProps) {
  const id = useId();
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
  // Only typed input commits on blur: focusing and leaving an untouched field must not write (12.3 would round to 12.5).
  const typed = useRef(false);
  const commit = (raw: string): void => {
    const t = raw.trim().replace(",", ".");
    if (t === "") {
      if (optional) {
        if (value !== undefined) onCommit(undefined);
      } else setText(value === undefined ? "" : String(value));
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n)) {
      setText(value === undefined ? "" : String(value));
      return;
    }
    const rounded = step >= 1 ? Math.round(n) : Math.round(n / step) * step;
    const next = clamp(rounded, min, max);
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter") e.currentTarget.blur();
  };
  const bump = (d: number): void => commit(String((value ?? min) + d));
  return (
    <div className={`num${className ? ` ${className}` : ""}`}>
      <LabelRow info={info}>
        <label htmlFor={id} className={hideLabel ? "sr-only" : "num-label"}>
          {label}
        </label>
      </LabelRow>
      <div className="num-box">
        {stepper && (
          <StepButton label={`${label} minus ${step}`} onStep={() => bump(-step)} disabled={value !== undefined && value <= min}>
            −
          </StepButton>
        )}
        <input
          id={id}
          type="text"
          inputMode={step < 1 ? "decimal" : "numeric"}
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            typed.current = true;
            setText(e.target.value);
          }}
          onBlur={(e) => {
            if (!typed.current) return;
            typed.current = false;
            commit(e.target.value);
          }}
          onKeyDown={onKey}
        />
        {unit && (unitAlways || text !== "") && <span className="unit">{unit}</span>}
        {stepper && (
          <StepButton label={`${label} plus ${step}`} onStep={() => bump(step)} disabled={value !== undefined && value >= max}>
            +
          </StepButton>
        )}
      </div>
    </div>
  );
}

const HOLD_DELAY_MS = 400;
const HOLD_REPEAT_MS = 80;

/**
 * A stepper button that repeats while held. Pointer events cover mouse and touch alike (iOS too); the first step fires on
 * press, repeats start after HOLD_DELAY_MS. Keyboard activation (Enter/Space) arrives as a click with detail 0 and steps once.
 * Repeats stop on release, on leaving the button, and when the bound is hit (a disabled button gets no pointerup).
 */
function StepButton({ label, onStep, disabled, children }: { label: string; onStep: () => void; disabled: boolean; children: ReactNode }) {
  // Each repeat must see the value from the latest render, not the one captured at press time.
  const step = useRef(onStep);
  step.current = onStep;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback((): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);
  useEffect(() => stop, [stop]);
  const repeat = (): void => {
    step.current();
    timer.current = setTimeout(repeat, HOLD_REPEAT_MS);
  };
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>): void => {
    if (e.button !== 0) return;
    stop();
    step.current();
    timer.current = setTimeout(repeat, HOLD_DELAY_MS);
  };
  return (
    <button
      type="button"
      className="step"
      aria-label={label}
      disabled={disabled}
      onPointerDown={onPointerDown}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.detail === 0) step.current();
      }}
    >
      {children}
    </button>
  );
}

/** A field label with an optional "i" beside it. */
export function LabelRow({ info, children }: { info?: GlossaryKey | undefined; children: ReactNode }) {
  if (!info) return <>{children}</>;
  return (
    <div className="label-row">
      {children}
      <Info term={info} />
    </div>
  );
}

/** Text that commits on blur or Enter (titles, names). `required` reverts an empty value instead of committing it. */
export function TextField({
  label,
  value,
  onCommit,
  placeholder,
  required,
  maxLength,
  className,
  multiline,
  hideLabel,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  maxLength: number;
  className?: string;
  multiline?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const typed = useRef(false);
  const commit = (): void => {
    if (!typed.current) return;
    typed.current = false;
    const t = multiline ? text : text.trim();
    if (required && t.trim() === "") {
      setText(value);
      return;
    }
    if (t !== value) onCommit(t);
  };
  const onType = (t: string): void => {
    typed.current = true;
    setText(t);
  };
  const common = { id, value: text, placeholder, maxLength, onBlur: commit, className };
  return (
    <>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "field-label"}>
        {label}
      </label>
      {multiline ? (
        <textarea {...common} rows={3} onChange={(e) => onType(e.target.value)} />
      ) : (
        <input {...common} type="text" onChange={(e) => onType(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      )}
    </>
  );
}

/** One target: an amount in reps or seconds, optional kg. Switching the unit keeps the number. */
export function TargetEditor({ label, target, onChange }: { label: string; target: Target; onChange: (t: Target) => void }) {
  const timed = isTimed(target);
  const amount = timed ? target.seconds : target.reps;
  const kg = target.kg === undefined ? {} : { kg: target.kg };
  const withAmount = (n: number, asTimed: boolean): Target => (asTimed ? { seconds: clamp(n, 1, 3600), ...kg } : { reps: clamp(n, 1, 500), ...kg });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own border and legend layout into a one-line row
    <div className="target" role="group" aria-label={label}>
      <NumberField label={`${label} ${timed ? "seconds" : "reps"}`} hideLabel value={amount} min={1} max={timed ? 3600 : 500} onCommit={(n) => n !== undefined && onChange(withAmount(n, timed))} className="amount" />
      <button type="button" className="unit-toggle" aria-label={`${label}: ${timed ? "seconds, switch to reps" : "reps, switch to seconds"}`} onClick={() => onChange(withAmount(amount, !timed))}>
        {timed ? "sec" : "reps"}
      </button>
      <span className="at" aria-hidden="true">
        @
      </span>
      <NumberField
        label={`${label} kg`}
        hideLabel
        value={target.kg}
        optional
        min={0.5}
        max={500}
        step={0.5}
        unit="kg"
        unitAlways
        placeholder="-"
        onCommit={(n) => onChange(timed ? { seconds: amount, ...(n === undefined ? {} : { kg: n }) } : { reps: amount, ...(n === undefined ? {} : { kg: n }) })}
        className="kg"
      />
    </div>
  );
}
