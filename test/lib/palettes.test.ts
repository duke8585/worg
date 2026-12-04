import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "../../src/palettes.css"), "utf8");
const blocks = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({
  selector: selector!
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim()
    .split(",")
    .at(-1)!
    .trim(),
  tokens: Object.fromEntries([...body!.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()])),
}));

const channels = (hex: string) =>
  [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

function oklch(hex: string) {
  const [r, g, b] = channels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, a, b: bb, H: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

function contrast(x: string, y: string) {
  const lum = (hex: string) => {
    const [r, g, b] = channels(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const hueGap = (x: number, y: number) => Math.min(Math.abs(x - y), 360 - Math.abs(x - y));
const distance = (x: string, y: string) => {
  const [p, q] = [oklch(x), oklch(y)];
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
};

describe("palettes", () => {
  it("defines every scheme in light and dark, each block with the same tokens", () => {
    expect(blocks.map((b) => b.selector)).toEqual([
      '[data-scheme="teal"]',
      '[data-scheme="teal"][data-theme="dark"]',
      '[data-scheme="slate"]',
      '[data-scheme="slate"][data-theme="dark"]',
      '[data-scheme="sunset"]',
      '[data-scheme="sunset"][data-theme="dark"]',
      '[data-scheme="violet"]',
      '[data-scheme="violet"][data-theme="dark"]',
    ]);
    const names = Object.keys(blocks[0]!.tokens).sort();
    for (const b of blocks) expect(Object.keys(b.tokens).sort(), b.selector).toEqual(names);
  });

  describe.each(blocks)("$selector", ({ tokens: t }) => {
    const c = (name: string) => t[name]!;

    it("tells work from rest by lightness, so it survives grayscale and color blindness", () => {
      expect(Math.abs(oklch(c("--accent")).L - oklch(c("--rest")).L)).toBeGreaterThanOrEqual(0.1);
      expect(Math.abs(oklch(c("--accent-strong")).L - oklch(c("--rest")).L)).toBeGreaterThanOrEqual(0.1);
    });

    it("keeps work and rest at least 90 degrees apart in hue", () => {
      expect(hueGap(oklch(c("--accent")).H, oklch(c("--rest")).H)).toBeGreaterThanOrEqual(90);
    });

    it("keeps rest out of the red to orange band that means error and warning", () => {
      const h = oklch(c("--rest")).H;
      expect(h >= 90 && h <= 345, `rest hue ${h.toFixed(0)}`).toBe(true);
    });

    it("makes the work and rest screens differ by more than a tint", () => {
      expect(distance(c("--work-bg"), c("--rest-bg"))).toBeGreaterThanOrEqual(0.05);
    });

    it("keeps state text and button labels readable", () => {
      expect(contrast(c("--accent-strong"), c("--work-bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c("--rest"), c("--rest-bg"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c("--accent-ink"), c("--accent"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c("--accent-ink"), c("--rest"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c("--fg"), c("--bg"))).toBeGreaterThanOrEqual(7);
      expect(contrast(c("--muted"), c("--surface"))).toBeGreaterThanOrEqual(4.5);
    });
  });
});
