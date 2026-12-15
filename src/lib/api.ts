import { NewerDocError } from "../../shared/storedDoc";

/** Plain fetch to the Worker's /api (U4a). Offline caching and the session outbox come later (U4b). */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

/** Where a "log in" link sends the user, returning to the current page. */
export const loginHref = (): string => `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  const res = await fetch(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  const body: unknown = await res.json().catch(() => null);
  if (res.status === 401) {
    location.assign(loginHref());
    throw new ApiError(401, "Please log in");
  }
  if (!res.ok) {
    const b = body as { error?: string; message?: string } | null;
    throw new ApiError(res.status, b?.message ?? b?.error ?? `HTTP ${res.status}`, body);
  }
  return { status: res.status, body: body as T };
}

/**
 * A doc from a newer build than this page: the Worker's 503 newer_doc, or a NewerDocError from reading an answer here.
 * The fix is a reload, never a retry.
 */
export const isNewerDoc = (e: unknown): boolean =>
  e instanceof NewerDocError || (e instanceof ApiError && (e.body as { error?: string } | null | undefined)?.error === "newer_doc");

/**
 * How a versioned write can fail (worker/app.ts `written` and `programWritten`): 409 conflict, 422 invalid_op, anything
 * else. `newer` on failed: see isNewerDoc.
 */
export type WriteFailure<C> =
  | { ok: false; reason: "conflict"; current: C }
  | { ok: false; reason: "invalid_op"; opIndex: number; message: string }
  | { ok: false; reason: "failed"; message: string; newer: boolean };

type ErrorBody = { error?: string; current?: unknown; opIndex?: number; message?: string } & Record<string, unknown>;

/**
 * POST a versioned write and sort the answer: `ok` reads a 2xx body, `current` reads a 409's current row, `other` may
 * claim further error shapes (workouts: 422 not_publishable). Docs in either go through the caller's readers. Never
 * throws: a reader that throws (a doc too new for this build) becomes a failed outcome, so a caller's queue always settles.
 */
export async function postWrite<S, C, X = never>(
  path: string,
  json: unknown,
  read: { ok: (body: unknown) => S; current: (wire: unknown) => C; other?: (status: number, body: ErrorBody) => X | null },
): Promise<S | WriteFailure<C> | X> {
  try {
    const { body } = await api<unknown>(path, { method: "POST", json });
    return read.ok(body);
  } catch (e) {
    try {
      if (e instanceof ApiError) {
        const b = (e.body ?? {}) as ErrorBody;
        if (e.status === 409 && b.error === "conflict" && b.current) return { ok: false, reason: "conflict", current: read.current(b.current) };
        if (e.status === 422 && b.error === "invalid_op") return { ok: false, reason: "invalid_op", opIndex: b.opIndex ?? 0, message: b.message ?? "invalid edit" };
        const other = read.other?.(e.status, b);
        if (other) return other;
      }
      return failed(e);
    } catch (inner) {
      return failed(inner);
    }
  }
}

const failed = (e: unknown): { ok: false; reason: "failed"; message: string; newer: boolean } => ({
  ok: false,
  reason: "failed",
  message: e instanceof Error ? e.message : String(e),
  newer: isNewerDoc(e),
});
