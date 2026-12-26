import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

const DOUBLE_CLICK_GUARD_MS = 300;
export const PROMPT_GUTTER_PX = 8;

/** Compute horizontal pixel shift so a prompt rect stays within `[gutter, viewportWidth - gutter]`. */
export function clampPromptShift(rect: { left: number; right: number }, viewportWidth: number, gutter: number = PROMPT_GUTTER_PX): number {
  if (rect.right > viewportWidth - gutter) {
    return Math.max(viewportWidth - gutter - rect.right, gutter - rect.left);
  }
  if (rect.left < gutter) {
    return gutter - rect.left;
  }
  return 0;
}

export const isDoubleClickGuardActive = (armedAt: number, now: number): boolean => now - armedAt < DOUBLE_CLICK_GUARD_MS;

export const isRepeatActivation = (e: { repeat: boolean; key: string }): boolean => e.repeat && (e.key === "Enter" || e.key === " ");

/** Disarm on blur unless focus stays within the button or a pointer press is active on the button itself. */
export function shouldDisarmOnBlur(
  button: { contains(node: Node | null): boolean } | null,
  relatedTarget: EventTarget | null,
  pointerInside: boolean,
): boolean {
  if (pointerInside) return false;
  if (relatedTarget && button?.contains(relatedTarget as Node)) return false;
  return true;
}

type ListenerTarget = Pick<EventTarget, "addEventListener" | "removeEventListener">;
type WindowHost = ListenerTarget & { setTimeout: typeof window.setTimeout; clearTimeout: typeof window.clearTimeout };

/**
 * Attach disarm listeners while armed. Escape is handled on `window` in the capture phase and stops
 * propagation so disarming an armed action inside a popover menu does not close the menu on the first Escape press.
 */
export function attachArmedListeners(
  doc: ListenerTarget,
  win: WindowHost,
  contains: (target: EventTarget | null) => boolean,
  onDisarm: () => void,
): () => void {
  const outside = (e: Event) => {
    if (!contains(e.target)) onDisarm();
  };
  const onEscape = (e: Event) => {
    if ((e as KeyboardEvent).key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    onDisarm();
  };
  doc.addEventListener("pointerdown", outside);
  doc.addEventListener("focusin", outside);
  win.addEventListener("keydown", onEscape, { capture: true });
  const timer = win.setTimeout(onDisarm, 5000);
  return () => {
    doc.removeEventListener("pointerdown", outside);
    doc.removeEventListener("focusin", outside);
    win.removeEventListener("keydown", onEscape, { capture: true });
    win.clearTimeout(timer);
  };
}

/**
 * Two-tap destructive confirmation. Reserves both labels' space so the second tap hits the same button,
 * auto-disarms after 5000ms or on Escape/outside-click/blur, ignores key repeat and accidental double-clicks,
 * and surfaces the consequence text (`prompt`) visually (clamped inside the viewport) and to assistive tech while armed.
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
  const noteRef = useRef<HTMLSpanElement>(null);
  const armedAt = useRef(0);
  const pointerInside = useRef(false);
  const noteId = useId();

  useEffect(() => {
    if (!armed) return;
    const clearPointer = () => {
      pointerInside.current = false;
    };
    window.addEventListener("pointerup", clearPointer);
    window.addEventListener("pointercancel", clearPointer);
    const detach = attachArmedListeners(
      document,
      window,
      (target) => Boolean(target && ref.current?.contains(target as Node)),
      () => setArmed(false),
    );
    return () => {
      window.removeEventListener("pointerup", clearPointer);
      window.removeEventListener("pointercancel", clearPointer);
      clearPointer();
      detach();
    };
  }, [armed]);

  useLayoutEffect(() => {
    const note = noteRef.current;
    if (!note) return;
    if (!armed || !prompt) {
      note.style.left = "";
      note.style.right = "";
      return;
    }
    const clamp = () => {
      note.style.left = "";
      note.style.right = "";
      const dx = clampPromptShift(note.getBoundingClientRect(), window.innerWidth);
      if (dx) {
        const baseLeft = note.offsetLeft;
        note.style.right = "auto";
        note.style.left = `${baseLeft + dx}px`;
      }
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [armed, prompt]);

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
        onPointerDown={() => {
          pointerInside.current = true;
        }}
        onBlur={(e) => {
          if (armed && shouldDisarmOnBlur(ref.current, e.relatedTarget, pointerInside.current)) {
            setArmed(false);
          }
        }}
        onKeyDown={(e) => {
          if (isRepeatActivation(e)) e.preventDefault();
        }}
        onClick={async () => {
          pointerInside.current = false;
          if (!armed) {
            armedAt.current = Date.now();
            setArmed(true);
            return;
          }
          if (isDoubleClickGuardActive(armedAt.current, Date.now())) return;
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
        <span ref={noteRef} id={noteId} className={`confirm-prompt${promptAlign === "end" ? " end" : ""}`} role="status" hidden={!armed}>
          {armed ? prompt : ""}
        </span>
      )}
    </span>
  );
}
