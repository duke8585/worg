import { api } from "../lib/api";
import { signal } from "../lib/signal";

export type AuthProvider = "google" | "github" | "dev";

export type Me = {
  user: string;
  provider: AuthProvider | null;
  repoUrl: string | null;
};

const PROVIDER_LABEL: Record<AuthProvider, string> = {
  google: "Google",
  github: "GitHub",
  dev: "Dev",
};

export const me = signal<Me | null>(null);

let inFlight: Promise<Me | null> | null = null;
let loaded = false;

export function loginTitle(user: string | undefined, provider: AuthProvider | null): string | undefined {
  if (!user) return undefined;
  return provider ? `Logged in as ${user} via ${PROVIDER_LABEL[provider]}` : `Logged in as ${user}`;
}

/**
 * Resolve top-bar identity: prefer the snapshot's user once loaded, and only apply `/me`'s provider
 * when `/me` belongs to that same user so a stale `/me` response can never override refreshed identity.
 */
export function resolveIdentity(
  snapshotUser: string | undefined,
  meData: Me | null,
): { user: string | undefined; provider: AuthProvider | null; repoUrl: string | null } {
  const user = snapshotUser ?? meData?.user;
  const provider = snapshotUser !== undefined ? (meData && meData.user === snapshotUser ? meData.provider : null) : (meData?.provider ?? null);
  return { user, provider, repoUrl: meData?.repoUrl ?? null };
}

/** Load `/api/me` for top-bar identity (provider tooltip) and optional GitHub source link. */
export function loadMe(): Promise<Me | null> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const { body } = await api<Me>("/me");
      loaded = true;
      me.set(body);
      return body;
    } catch {
      loaded = false;
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Re-fetch `/api/me` if it has not succeeded yet or if the snapshot switched to a different user. */
export function syncMeForUser(snapshotUser: string | undefined): Promise<Me | null> | null {
  const current = me.get();
  if (!loaded || !current || (snapshotUser !== undefined && current.user !== snapshotUser)) {
    return loadMe();
  }
  return null;
}
