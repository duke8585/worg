import { useEffect, useId, useRef, useState } from "react";

const DOUBLE_CLICK_GUARD_MS = 300;

/**
 * Two-tap destructive confirmation. Reserves both labels' space so the second tap hits the same button,
 * auto-disarms after 5000ms or on Escape/outside-click/focus-out, ignores key repeat and accidental double-clicks,
 * and surfaces the consequence text (`prompt`) visually and to assistive tech while armed.
 */
export function ConfirmAction({
  label,
  confirmLabel = "Confirm",
  prompt,
  icon = false,
  iconGlyph = "×",
  promptAlign = "start",
  disabled = false,
  onConfirm,
}: {
  label: string;
  confirmLabel?: string;
  prompt?: string;
  icon?: boolean;
  iconGlyph?: string;
  promptAlign?: "start" | "end";
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const armedAt = useRef(0);
  const noteId = useId();
  useEffect(() => {
    if (!armed) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setArmed(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArmed(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", onEscape);
    const timer = window.setTimeout(() => setArmed(false), 5000);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onEscape);
      window.clearTimeout(timer);
    };
  }, [armed]);
  return (
    <span className="confirm-wrap">
      <button
        ref={ref}
        type="button"
        disabled={disabled || busy}
        className={`confirm-chip ${armed ? "danger" : "danger-ghost"}${icon ? " remove-icon" : ""}`}
        aria-label={armed ? `Confirm: ${label}` : label}
        aria-describedby={armed && prompt ? noteId : undefined}
        title={prompt}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
        onClick={async () => {
          if (!armed) {
            armedAt.current = Date.now();
            setArmed(true);
            return;
          }
          if (Date.now() - armedAt.current < DOUBLE_CLICK_GUARD_MS) return;
          setArmed(false);
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
          }
        }}
      >
        <span aria-hidden="true" style={{ visibility: armed ? "hidden" : "visible" }}>
          {icon ? iconGlyph : label}
        </span>
        <span aria-hidden="true" style={{ visibility: armed ? "visible" : "hidden" }}>
          {confirmLabel}
        </span>
      </button>
      {prompt && (
        <span id={noteId} className={`confirm-prompt${promptAlign === "end" ? " end" : ""}`} role="status" hidden={!armed}>
          {armed ? prompt : ""}
        </span>
      )}
    </span>
  );
}
