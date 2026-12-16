import { useEffect, useRef, useState } from "react";

/** Reserve both labels' space so the second tap hits the same button. */
export function ConfirmAction({ label, prompt, icon = false, disabled = false, onConfirm }: {
  label: string;
  prompt?: string;
  icon?: boolean;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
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
    <button ref={ref} type="button" disabled={disabled || busy}
      className={`confirm-chip ${armed ? "danger" : "danger-ghost"}${icon ? " remove-icon" : ""}`}
      aria-label={armed ? `Confirm: ${label}` : label} aria-description={prompt}
      onKeyDown={e => { if (e.repeat && e.key === "Enter") e.preventDefault(); }}
      onClick={async () => {
        if (!armed) return setArmed(true);
        setArmed(false);
        setBusy(true);
        try { await onConfirm(); } finally { setBusy(false); }
      }}>
      <span aria-hidden="true" style={{ visibility: armed ? "hidden" : "visible" }}>{icon ? "×" : label}</span>
      <span aria-hidden="true" style={{ visibility: armed ? "visible" : "hidden" }}>Confirm</span>
    </button>
  );
}
