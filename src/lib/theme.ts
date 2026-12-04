import { signal } from "./signal";

/** Two independent choices: the color scheme, and light/dark (which follows the system unless the user picks one). */
export const modes = ["system", "light", "dark"] as const;
export type Mode = (typeof modes)[number];
export const schemes = ["teal", "slate", "sunset", "violet"] as const;
export type Scheme = (typeof schemes)[number];
export type Appearance = { mode: Mode; scheme: Scheme; resolved: "light" | "dark" };

const modeKey = "worg-theme";
const schemeKey = "worg-scheme";
const system = window.matchMedia("(prefers-color-scheme: dark)");

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    // Storage can be unavailable in private browsing.
    return null;
  }
};
const write = (key: string, value: string | undefined): void => {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
};

const savedMode = read(modeKey);
const savedScheme = read(schemeKey);
const resolve = (mode: Mode) => (mode === "system" ? (system.matches ? "dark" : "light") : mode);
const initialMode: Mode = savedMode === "light" || savedMode === "dark" ? savedMode : "system";
export const appearance = signal<Appearance>({
  mode: initialMode,
  scheme: schemes.find((s) => s === savedScheme) ?? "teal",
  resolved: resolve(initialMode),
});

const apply = ({ mode, scheme }: Omit<Appearance, "resolved">): void => {
  const root = document.documentElement;
  const resolved = resolve(mode);
  root.dataset.theme = resolved;
  root.dataset.scheme = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
  appearance.set({ mode, scheme, resolved });
};
apply(appearance.get());
system.addEventListener("change", () => apply(appearance.get()));

export function setMode(mode: Mode): void {
  write(modeKey, mode === "system" ? undefined : mode);
  apply({ ...appearance.get(), mode });
}

export function setScheme(scheme: Scheme): void {
  write(schemeKey, scheme);
  apply({ ...appearance.get(), scheme });
}
