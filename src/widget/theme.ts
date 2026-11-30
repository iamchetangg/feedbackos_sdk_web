// Derives the widget's accent colours from one primary colour.
//
//   primary       fills: buttons, launcher, your chat bubbles, badges, stepper
//   onPrimary     text and icons on a primary fill
//   primaryLight  translucent tint: selected states and focus halos
//   primaryText   the accent used as text (links, selected votes, tags), readable on the tint
//
// The brand colour is used as given for fills. It is only lightened in dark mode
// when it would be hard to see on the dark panel. The other colours are chosen
// for WCAG contrast: 4.5:1 for text, 3:1 for fills against the panel.

type Rgb = [number, number, number];

export interface PrimaryTokens {
  primary: string;
  onPrimary: string;
  primaryLight: string;
  primaryText: string;
}

export interface PrimaryPalette {
  light: PrimaryTokens;
  dark: PrimaryTokens;
}

// Panel backgrounds and on-primary candidates, kept in sync with styles.ts.
const LIGHT_BG: Rgb = [0xff, 0xff, 0xff];
const DARK_BG: Rgb = [0x0f, 0x10, 0x11];
const WHITE: Rgb = [0xff, 0xff, 0xff];
const INK: Rgb = [0x08, 0x09, 0x0a];
const LIGHT_TINT = 0.1;
const DARK_TINT = 0.14;

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`, and (in browsers) any CSS colour a canvas understands. Alpha is ignored. */
export function parseColor(input: string): Rgb | null {
  const v = input.trim().toLowerCase();
  let m = v.match(/^#([0-9a-f]{3,4})$/);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1]![i]! + m![1]![i]!, 16)) as Rgb;
  m = v.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1]!.slice(i, i + 2), 16)) as Rgb;
  m = v.match(/^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/);
  if (m) {
    const ch = (s: string) => Math.round(Math.min(255, Math.max(0, s.endsWith("%") ? (parseFloat(s) / 100) * 255 : parseFloat(s))));
    return [ch(m[1]!), ch(m[2]!), ch(m[3]!)];
  }
  // Named colours, hsl(), etc.: let the browser normalise them.
  if (typeof document === "undefined") return null;
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#010203"; // sentinel: unchanged means the value was rejected
    ctx.fillStyle = v;
    const out = String(ctx.fillStyle);
    if (out === "#010203" && v !== "#010203") return null;
    return out.startsWith("#") || out.startsWith("rgb") ? parseColor(out) : null;
  } catch {
    return null;
  }
}

const hex = (c: Rgb) => `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
const rgba = (c: Rgb, a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((x, i) => Math.round(x + (b[i]! - x) * t)) as Rgb;

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((x) => {
    const s = x / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Moves `c` toward `target` in 5% steps until it reaches `ratio` against `bg`. */
function until(c: Rgb, target: Rgb, bg: Rgb, ratio: number): Rgb {
  for (let t = 0; t <= 1; t += 0.05) {
    const next = mix(c, target, t);
    if (contrast(next, bg) >= ratio) return next;
  }
  return target;
}

function tokens(base: Rgb, bg: Rgb, towards: Rgb, tint: number, keepFill: boolean): PrimaryTokens {
  const fill = keepFill ? base : until(base, towards, bg, 3);
  const onPrimary = contrast(WHITE, fill) >= contrast(INK, fill) ? WHITE : INK;
  const tinted = mix(bg, fill, tint); // the tint over the panel: the worst case for accent text
  return {
    primary: hex(fill),
    onPrimary: hex(onPrimary),
    primaryLight: rgba(fill, tint),
    primaryText: hex(until(fill, towards, tinted, 4.5)),
  };
}

/** The accent colours for both themes, or null when `color` can't be parsed. */
export function derivePrimaryPalette(color: string): PrimaryPalette | null {
  const base = parseColor(color);
  if (!base) return null;
  return {
    // On white, fills keep the exact brand colour; only accent text is deepened when needed.
    light: tokens(base, LIGHT_BG, INK, LIGHT_TINT, true),
    // On the dark panel, a dark brand colour is lightened until it stands out (3:1).
    dark: tokens(base, DARK_BG, WHITE, DARK_TINT, false),
  };
}

const decls = (t: PrimaryTokens) =>
  `--fos-primary: ${t.primary}; --fos-on-primary: ${t.onPrimary}; --fos-primary-light: ${t.primaryLight}; --fos-primary-text: ${t.primaryText};`;

/** CSS that overrides the accent tokens for every theme mode. Appended after the base styles. */
export function primaryCss(p: PrimaryPalette): string {
  return `:host { ${decls(p.light)} }
:host([data-theme="dark"]) { ${decls(p.dark)} }
@media (prefers-color-scheme: dark) { :host([data-theme="auto"]) { ${decls(p.dark)} } }`;
}
