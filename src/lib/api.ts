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
