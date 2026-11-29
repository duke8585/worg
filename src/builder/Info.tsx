/**
 * A small circled "i" that explains a term from the shared glossary (shared/glossary.ts). One popover is open at a
 * time across the page (opening another closes this one); it closes on its x, a tap outside, or Escape. Nothing is
 * remembered. The popover is portalled to <body> and placed under the button inside the viewport, so a field near
 * the screen edge still shows it whole.
 */
import { type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GLOSSARY, type GlossaryKey } from "../../shared/glossary";
import { signal, useSignal } from "../lib/signal";

const openInfo = signal<string | null>(null);
const GUTTER = 16;

export function Info({ term }: { term: GlossaryKey }) {
  const id = useId();
  const open = useSignal(openInfo) === id;
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const entry = GLOSSARY[term];

  useLayoutEffect(() => {
    if (!open || !button.current || !pop.current) return;
    const b = button.current.getBoundingClientRect();
    const w = pop.current.offsetWidth;
    const left = Math.min(Math.max(GUTTER, b.left + b.width / 2 - w / 2), document.documentElement.clientWidth - GUTTER - w);
    setPlace({ top: b.bottom + window.scrollY + 4, left: left + window.scrollX });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent): void => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !pop.current?.contains(t)) openInfo.set(null);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      openInfo.set(null);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // Unmounting the field (mode switch hides it) closes its popover.
  useEffect(() => () => openInfo.update((v) => (v === id ? null : v)), [id]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="info-btn"
        aria-expanded={open}
        aria-controls={open ? `${id}-pop` : undefined}
        aria-label={`About ${entry.term.toLowerCase()}`}
        onClick={() => {
          setPlace({ visibility: "hidden" });
          openInfo.set(open ? null : id);
        }}
      >
        <span aria-hidden="true">i</span>
      </button>
      {open &&
        createPortal(
          <div ref={pop} id={`${id}-pop`} className="info-pop" role="note" style={place}>
            <p>
              <strong>{entry.term}.</strong> {entry.text}
            </p>
            <button type="button" className="info-x" aria-label="Close" onClick={() => openInfo.set(null)}>
              ×
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
