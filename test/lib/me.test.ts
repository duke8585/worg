import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmAction } from "../../src/components/ConfirmAction";

type MeMod = typeof import("../../src/store/me");

let meMod: MeMod;
beforeEach(async () => {
  vi.resetModules();
  meMod = await import("../../src/store/me");
});
afterEach(() => vi.unstubAllGlobals());

function stubBrowserGlobals() {
  const dataset: Record<string, string> = {};
  vi.stubGlobal("location", { pathname: "/", search: "", assign: vi.fn() });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    matchMedia: vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
  });
  vi.stubGlobal("document", {
    documentElement: { dataset },
    querySelector: vi.fn(() => null),
  });
  vi.stubGlobal(
    "getComputedStyle",
    vi.fn(() => ({ getPropertyValue: () => "#ffffff" })),
  );
  vi.stubGlobal("localStorage", { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() });
}

describe("me store", () => {
  it("formats login titles with optional SSO provider", () => {
    expect(meMod.loginTitle(undefined, null)).toBeUndefined();
    expect(meMod.loginTitle("alice", null)).toBe("Logged in as alice");
    expect(meMod.loginTitle("alice", "github")).toBe("Logged in as alice via GitHub");
    expect(meMod.loginTitle("alice", "google")).toBe("Logged in as alice via Google");
    expect(meMod.loginTitle("alice", "dev")).toBe("Logged in as alice via Dev");
  });

  it("prefers snapshot user and applies /me provider only when users match", () => {
    const staleMe = { user: "alice", provider: "github" as const, repoUrl: "https://github.com/example/worg" };
    expect(meMod.resolveIdentity("bob", staleMe)).toEqual({
      user: "bob",
      provider: null,
      repoUrl: "https://github.com/example/worg",
    });
    expect(meMod.resolveIdentity("alice", staleMe)).toEqual({
      user: "alice",
      provider: "github",
      repoUrl: "https://github.com/example/worg",
    });
    expect(meMod.resolveIdentity(undefined, staleMe)).toEqual({
      user: "alice",
      provider: "github",
      repoUrl: "https://github.com/example/worg",
    });
  });

  it("retries /api/me after an initial failure and refetches when the snapshot user changes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(Response.json({ user: "alice", provider: "github", repoUrl: "https://github.com/example/worg" }))
      .mockResolvedValueOnce(Response.json({ user: "bob", provider: "google", repoUrl: "https://github.com/example/worg" }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await meMod.loadMe()).toBeNull();
    expect(meMod.me.get()).toBeNull();

    // Failed initial load retries when snapshot becomes ready.
    expect(await meMod.syncMeForUser("alice")).toEqual({ user: "alice", provider: "github", repoUrl: "https://github.com/example/worg" });
    expect(meMod.me.get()?.user).toBe("alice");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Same user does not trigger a redundant fetch.
    expect(meMod.syncMeForUser("alice")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Switching snapshot user triggers a fresh /api/me load.
    expect(await meMod.syncMeForUser("bob")).toEqual({ user: "bob", provider: "google", repoUrl: "https://github.com/example/worg" });
    expect(meMod.me.get()?.provider).toBe("google");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("top bar header", () => {
  it("orders [identity] [GitHub] [SettingsMenu] right-aligned with inline SVG GitHub link driven by me.repoUrl", async () => {
    stubBrowserGlobals();
    const { Header } = await import("../../src/App");
    const html = renderToStaticMarkup(
      createElement(Header, {
        user: "alice",
        me: { user: "alice", provider: "github", repoUrl: "https://github.com/example/worg" },
        section: "workouts",
      }),
    );
    expect(html).toContain('title="Logged in as alice via GitHub"');
    expect(html).toContain('href="https://github.com/example/worg"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain('aria-label="worg on GitHub"');
    expect(html).toMatch(/github-link[\s\S]*?<svg/);

    const whoIdx = html.indexOf('class="who small"');
    const ghIdx = html.indexOf('class="header-icon github-link"');
    const settingsIdx = html.indexOf('class="settings"');
    expect(whoIdx).toBeGreaterThan(-1);
    expect(ghIdx).toBeGreaterThan(whoIdx);
    expect(settingsIdx).toBeGreaterThan(ghIdx);
  });

  it("shows snapshot user without stale /me provider when users diverge", async () => {
    stubBrowserGlobals();
    const { Header } = await import("../../src/App");
    const html = renderToStaticMarkup(
      createElement(Header, {
        user: "bob",
        me: { user: "alice", provider: "github", repoUrl: "https://github.com/example/worg" },
        section: "workouts",
      }),
    );
    expect(html).toContain(">bob<");
    expect(html).not.toContain(">alice<");
    expect(html).toContain('title="Logged in as bob"');
    expect(html).not.toContain("via GitHub");
  });

  it("omits the GitHub link when repoUrl is null", async () => {
    stubBrowserGlobals();
    const { Header } = await import("../../src/App");
    const html = renderToStaticMarkup(
      createElement(Header, {
        user: "alice",
        me: { user: "alice", provider: null, repoUrl: null },
        section: "workouts",
      }),
    );
    expect(html).not.toContain("github-link");
    expect(html).not.toContain("worg on GitHub");
    expect(html).toContain('title="Logged in as alice"');
  });
});

describe("ConfirmAction markup", () => {
  it("reserves width for both idle and armed labels and includes accessible consequence text", () => {
    const html = renderToStaticMarkup(
      createElement(ConfirmAction, {
        icon: true,
        iconGlyph: "✕",
        label: "Close runner",
        confirmLabel: "Leave?",
        prompt: "Leave the workout? Progress is not kept.",
        onConfirm: () => {},
      }),
    );
    expect(html).toContain('aria-label="Close runner"');
    expect(html).toContain('title="Leave the workout? Progress is not kept."');
    expect(html).toContain(">✕<");
    expect(html).toContain(">Leave?<");
    expect(html).toContain('role="status"');
  });
});
