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

export function loginTitle(user: string | undefined, provider: AuthProvider | null): string | undefined {
  if (!user) return undefined;
  return provider ? `Logged in as ${user} via ${PROVIDER_LABEL[provider]}` : `Logged in as ${user}`;
}

/** Load `/api/me` for top-bar identity (provider tooltip) and optional GitHub source link. */
export async function loadMe(): Promise<Me | null> {
  try {
    const { body } = await api<Me>("/me");
    me.set(body);
    return body;
  } catch {
    return null;
  }
}
