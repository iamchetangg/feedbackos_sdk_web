import { describe, expect, it } from "vitest";
import { contrast, derivePrimaryPalette, parseColor, primaryCss } from "../src/widget/theme";

const rgb = (hex: string) => parseColor(hex)!;
const mixOver = (bg: string, fg: string, a: number) =>
  rgb(bg).map((x, i) => Math.round(x + (rgb(fg)[i]! - x) * a)) as [number, number, number];

describe("parseColor", () => {
  it("reads hex and rgb() forms", () => {
    expect(parseColor("#0ea5e9")).toEqual([14, 165, 233]);
    expect(parseColor("#0AF")).toEqual([0, 170, 255]);
    expect(parseColor("#0ea5e980")).toEqual([14, 165, 233]);
    expect(parseColor("rgb(14, 165, 233)")).toEqual([14, 165, 233]);
    expect(parseColor("rgba(14 165 233 / 0.5)")).toEqual([14, 165, 233]);
    expect(parseColor("rgb(100%, 0%, 50%)")).toEqual([255, 0, 128]);
  });

  it("rejects garbage", () => {
    expect(parseColor("not-a-colour")).toBeNull();
    expect(parseColor("#12")).toBeNull();
  });
});

describe("derivePrimaryPalette", () => {
  // A dark brand, a mid brand and a very light brand.
  const brands = ["#1e3a8a", "#0ea5e9", "#facc15", "#3ecf8e", "#ff0000"];

  it("keeps the exact brand colour for light-mode fills", () => {
    for (const b of brands) expect(derivePrimaryPalette(b)!.light.primary).toBe(b);
  });

  it("picks readable text on the fill", () => {
    expect(derivePrimaryPalette("#1e3a8a")!.light.onPrimary).toBe("#ffffff");
    expect(derivePrimaryPalette("#facc15")!.light.onPrimary).toBe("#08090a");
    for (const b of brands) {
      for (const t of Object.values(derivePrimaryPalette(b)!)) {
        expect(contrast(rgb(t.onPrimary), rgb(t.primary))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("makes accent text readable on the tint in both themes", () => {
    for (const b of brands) {
      const p = derivePrimaryPalette(b)!;
      expect(contrast(rgb(p.light.primaryText), mixOver("#ffffff", p.light.primary, 0.1))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(p.dark.primaryText), mixOver("#0f1011", p.dark.primary, 0.14))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("lightens a dark brand on the dark panel and leaves bright ones alone", () => {
    const navy = derivePrimaryPalette("#1e3a8a")!.dark.primary;
    expect(navy).not.toBe("#1e3a8a");
    expect(contrast(rgb(navy), rgb("#0f1011"))).toBeGreaterThanOrEqual(3);
    expect(derivePrimaryPalette("#3ecf8e")!.dark.primary).toBe("#3ecf8e");
  });

  it("darkens light-mode accent text for a light brand", () => {
    const p = derivePrimaryPalette("#facc15")!;
    expect(p.light.primaryText).not.toBe("#facc15");
    expect(p.light.primaryLight).toBe("rgba(250, 204, 21, 0.1)");
  });

  it("returns null for an unreadable colour", () => {
    expect(derivePrimaryPalette("nope")).toBeNull();
  });

  it("emits overrides for light, dark and auto", () => {
    const css = primaryCss(derivePrimaryPalette("#0ea5e9")!);
    expect(css).toContain(":host { --fos-primary: #0ea5e9;");
    expect(css).toContain(':host([data-theme="dark"])');
    expect(css).toContain('@media (prefers-color-scheme: dark) { :host([data-theme="auto"])');
    expect(css).toContain("--fos-primary-text:");
  });
});
