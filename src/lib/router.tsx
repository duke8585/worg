import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { signal, useSignal } from "./signal";

/** ~30-line history router, copied from fridge-door: enough for a handful of routes, no dependency. */
const path = signal(location.pathname + location.search);
window.addEventListener("popstate", () => path.set(location.pathname + location.search));

export function navigate(to: string, opts: { replace?: boolean; overlay?: boolean } = {}): void {
  if (opts.replace) history.replaceState(null, "", to);
  else history.pushState(opts.overlay ? { overlay: true } : null, "", to);
  path.set(to);
  if (!opts.overlay) window.scrollTo(0, 0);
}

export function usePath(): string {
  return useSignal(path);
}

export type Route =
  | { name: "workouts" }
  | { name: "workout"; id: string }
  /** `program`/`slot`: started from a program, so the run fills that slot. */
  | { name: "run"; id: string; program: string | null; slot: string | null }
  | { name: "programs" }
  | { name: "program"; id: string }
  | { name: "edit"; id: string }
  | { name: "drafts" }
  | { name: "exercises"; query: string }
  | { name: "exercise"; id: string }
  | { name: "help" }
  | { name: "demo"; id: string }
  | { name: "notFound" };

export function matchRoute(full: string): Route {
  const [pathPart, query = ""] = full.split("#")[0]!.split("?");
  const p = pathPart!.replace(/\/+$/, "") || "/";
  if (p === "/") return { name: "workouts" };
  if (p === "/drafts") return { name: "drafts" };
  if (p === "/programs") return { name: "programs" };
  if (p === "/help") return { name: "help" };
  if (p === "/exercises") return { name: "exercises", query: new URLSearchParams(query).get("q") ?? "" };
  let m = p.match(/^\/workouts\/([^/]+)\/run$/);
  if (m) {
    const q = new URLSearchParams(query);
    return { name: "run", id: decodeURIComponent(m[1]!), program: q.get("program"), slot: q.get("slot") };
  }
  m = p.match(/^\/programs\/([^/]+)$/);
  if (m) return { name: "program", id: decodeURIComponent(m[1]!) };
  m = p.match(/^\/workouts\/([^/]+)\/edit$/);
  if (m) return { name: "edit", id: decodeURIComponent(m[1]!) };
  m = p.match(/^\/workouts\/([^/]+)$/);
  if (m) return { name: "workout", id: decodeURIComponent(m[1]!) };
  m = p.match(/^\/help\/try\/([^/]+)$/);
  if (m) return { name: "demo", id: decodeURIComponent(m[1]!) };
  m = p.match(/^\/exercises\/([^/]+)$/);
  if (m) return { name: "exercise", id: decodeURIComponent(m[1]!) };
  return { name: "notFound" };
}

export function Link(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>): void => {
    props.onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || props.target) return;
    e.preventDefault();
    navigate(props.href);
  };
  return <a {...props} href={props.href} onClick={onClick} />;
}
