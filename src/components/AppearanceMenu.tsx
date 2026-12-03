import { useEffect, useRef, useState } from "react";
import { useSignal } from "../lib/signal";
import { appearance, modes, schemes, setMode, setScheme } from "../lib/theme";

const modeLabel = { system: "System", light: "Light", dark: "Dark" } as const;
const schemeLabel = { teal: "Teal", slate: "Slate", sunset: "Sunset", violet: "Violet" } as const;

/** Header popover: light/dark and the color scheme. Each swatch carries its own scheme's tokens via data attributes. */
export function AppearanceMenu() {
  const { mode, scheme, resolved } = useSignal(appearance);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="appearance" ref={root}>
      <button
        type="button"
        className={`header-icon ghost${open ? " on" : ""}`}
        aria-label="Appearance"
        title="Appearance"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.4-.5-.8-.5-1.3 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" />
          <circle cx="7.5" cy="11.5" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="10.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="15.5" cy="8" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </button>
      {open && (
        <div className="appearance-menu">
          <span className="appearance-head">Mode</span>
          <div className="appearance-modes">
            {modes.map((m) => (
              <button key={m} type="button" className={m === mode ? "on" : undefined} aria-pressed={m === mode} onClick={() => setMode(m)}>
                {modeLabel[m]}
              </button>
            ))}
          </div>
          <span className="appearance-head">Colors</span>
          <div className="appearance-schemes">
            {schemes.map((s) => (
              <button key={s} type="button" className={s === scheme ? "on" : undefined} aria-pressed={s === scheme} onClick={() => setScheme(s)}>
                <span className="swatch" data-scheme={s} data-theme={resolved} aria-hidden="true">
                  <i className="work" />
                  <i className="rest" />
                </span>
                {schemeLabel[s]}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
