import { useEffect, useRef, useState } from "react";
import { useSignal } from "../lib/signal";
import { readyChoices, readySeconds, setReadySeconds } from "../lib/runPrefs";
import { appearance, modes, schemes, setMode, setScheme } from "../lib/theme";

const modeLabel = { system: "System", light: "Light", dark: "Dark" } as const;
const schemeLabel = { teal: "Teal", slate: "Slate", sunset: "Sunset", violet: "Violet" } as const;

/** Header settings popover. Today: light/dark and the color scheme; later settings get their own section. Each swatch carries its own scheme's tokens via data attributes. */
export function SettingsMenu() {
  const { mode, scheme, resolved } = useSignal(appearance);
  const ready = useSignal(readySeconds);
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
    <div className="settings" ref={root}>
      <button
        type="button"
        className={`header-icon ghost${open ? " on" : ""}`}
        aria-label="Settings"
        title="Settings"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      </button>
      {open && (
        <div className="settings-menu">
          <span className="settings-head">Mode</span>
          <div className="settings-modes">
            {modes.map((m) => (
              <button key={m} type="button" className={m === mode ? "on" : undefined} aria-pressed={m === mode} onClick={() => setMode(m)}>
                {modeLabel[m]}
              </button>
            ))}
          </div>
          <span className="settings-head">Colors</span>
          <div className="settings-schemes">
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
          <span className="settings-head">Get ready</span>
          <div className="settings-modes">
            {readyChoices.map((s) => (
              <button key={s} type="button" className={s === ready ? "on" : undefined} aria-pressed={s === ready} onClick={() => setReadySeconds(s)}>
                {s === 0 ? "Off" : `${s}s`}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
