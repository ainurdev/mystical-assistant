/**
 * The part of CSS a small drawing needs: which rules fit an element, and lengths and colours out of
 * their values. What isn't understood is left out, never guessed. Nothing here can name an address:
 * a value with `url(` gives no colour and no length.
 *
 * A page is somebody else's text, so everything has an end: rules, looks per page, the length a
 * `var()` may grow to and how deep one may go.
 */
import type { El } from "./html.ts";

export interface Screen { width: number; height: number; dark: boolean }
interface Part { tag: string; id: string; classes: string[]; attrs: [string, string | null][]; place: ("first" | "last" | "root")[]; /** How the part before it stands to it. */ child: boolean }
interface Rule { parts: Part[]; weight: number; order: number; decls: [string, string][] }
export type Decls = Map<string, string>;
const MAX_RULES = 6000, MAX_VALUE = 1000;
/** Everything done with a page's rules is paid from this: a look at one is 1, using a value 10 and more with its length, a `var()` 50. */
export const MAX_LOOKS = 3_000_000;

export interface Sheet { by: Map<string, Rule[]>; looks: number; /** Some rules weren't read, or the looks ran out. */ short: boolean }

export function declsOf(text: string): [string, string][] {
  const out: [string, string][] = [];
  let from = 0, deep = 0, quote = "";
  const take = (to: number) => {
    const d = text.slice(from, to), colon = d.indexOf(":");
    if (colon > 0 && out.length < 200) {
      const raw = d.slice(0, colon).trim(), k = raw.startsWith("--") ? raw : raw.toLowerCase(), v = d.slice(colon + 1).replace(/\s+/g, " ").trim();
      if (v && v.length <= MAX_VALUE) out.push([k, v]);
    }
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c; else if (c === "(") deep++; else if (c === ")") deep--; else if (c === ";" && deep <= 0) { take(i); from = i + 1; }
  }
  take(text.length);
  return out;
}

const SIMPLE = /\*|([a-zA-Z][\w-]*)|\.((?:[\w-]|[^\x00-\x7f]|\\.)+)|#((?:[\w-]|[^\x00-\x7f]|\\.)+)|\[\s*([\w-]+)\s*(?:=\s*["']?([^"'\]]*)["']?\s*)?\]|:(root|first-child|last-child)(?![\w-])/y;
/** Null: something in it this doesn't know, so the rule is left out rather than put on too much. */
function selectorOf(s: string): { parts: Part[]; weight: number } | null {
  const parts: Part[] = [];
  let weight = 0, i = 0, child = false;
  const t = s.trim(), clean = (x: string) => x.replace(/\\(.)/g, "$1");
  while (i < t.length && parts.length < 12) {
    const part: Part = { tag: "", id: "", classes: [], attrs: [], place: [], child };
    const start = i;
    for (;;) {
      SIMPLE.lastIndex = i;
      const m = SIMPLE.exec(t);
      if (!m) break;
      i = SIMPLE.lastIndex;
      if (m[1]) { part.tag = m[1].toLowerCase(); weight += 1; } else if (m[2]) { part.classes.push(clean(m[2])); weight += 1000; } else if (m[3]) { part.id = clean(m[3]); weight += 1_000_000; }
      else if (m[4]) { part.attrs.push([m[4].toLowerCase(), m[5] ?? null]); weight += 1000; } else if (m[6]) { part.place.push(m[6] === "root" ? "root" : m[6] === "first-child" ? "first" : "last"); weight += 1000; }
    }
    if (i === start) return null;
    parts.push(part);
    const gap = /\s*(>?)\s*/y;
    gap.lastIndex = i;
    const g = gap.exec(t)!;
    if (!g[0] && i < t.length) return null;
    child = g[1] === ">";
    i = gap.lastIndex;
  }
  return parts.length && i >= t.length && !child ? { parts, weight } : null;
}

function mediaFits(q: string, screen: Screen): boolean {
  if (q.length > 500) return false;
  return q.split(",").some((one) => {
    const s = one.trim().toLowerCase().replace(/^only\s+/, "");
    if (!s || s === "all" || s === "screen") return true;
    return s.split(/\s+and\s+/).every((p) => {
      if (p === "screen" || p === "all") return true;
      const m = /^\(\s*([a-z-]+)\s*:\s*([^)]+?)\s*\)$/.exec(p);
      if (!m) return false;
      if (m[1] === "prefers-color-scheme") return m[2] === (screen.dark ? "dark" : "light");
      if (m[1] === "prefers-reduced-motion") return m[2] === "reduce";
      const px = length(m[2]!, { font: 16, screen });
      return typeof px === "number" && (m[1] === "min-width" ? screen.width >= px : m[1] === "max-width" ? screen.width <= px : false);
    });
  });
}

export function sheetOf(css: readonly string[], screen: Screen): Sheet {
  const sheet: Sheet = { by: new Map(), looks: 0, short: false };
  let order = 0;
  const read = (text: string, depth: number) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) return;
      // An @import or @charset ends before the next rule starts.
      const head = text.slice(i, open), semi = head.lastIndexOf(";"), sel = head.slice(semi + 1).trim();
      let deep = 1, j = open + 1;
      while (j < text.length && deep) { const c = text.charCodeAt(j++); if (c === 123) deep++; else if (c === 125) deep--; }
      const inner = text.slice(open + 1, deep ? j : j - 1);
      i = j;
      if (sel.startsWith("@")) {
        const m = /^@(media|supports|layer)\b\s*(.*)$/s.exec(sel);
        if (m && depth < 4 && (m[1] !== "media" || mediaFits(m[2]!, screen))) read(inner, depth + 1);
        continue;
      }
      const decls = declsOf(inner.includes("{") ? inner.slice(0, Math.max(0, inner.lastIndexOf(";", inner.indexOf("{")) + 1)) : inner);
      if (!decls.length) continue;
      if (sel.length > 4000) { sheet.short = true; continue; }
      for (const one of sel.split(",")) {
        const s = selectorOf(one);
        if (!s) continue;
        if (++order > MAX_RULES) { sheet.short = true; return; }
        const last = s.parts.at(-1)!, key = last.id ? `#${last.id}` : last.classes[0] ? `.${last.classes[0]}` : last.tag || "*";
        const rule: Rule = { ...s, order, decls }, l = sheet.by.get(key);
        if (l) l.push(rule); else sheet.by.set(key, [rule]);
      }
    }
  };
  for (const c of css) read(uncommented(c), 0);
  return sheet;
}
function uncommented(s: string): string {
  let out = "", i = 0;
  for (;;) {
    const a = s.indexOf("/*", i);
    if (a < 0) return out + s.slice(i);
    out += `${s.slice(i, a)} `;
    const b = s.indexOf("*/", a + 2);
    if (b < 0) return out;
    i = b + 2;
  }
}

function fits(e: El, p: Part, sheet: Sheet): boolean {
  if (p.tag && p.tag !== e.tag) return false;
  if (p.id && p.id !== e.id) return false;
  if (!p.classes.every((c) => e.classes.includes(c))) return false;
  if (!p.attrs.every(([k, v]) => Object.hasOwn(e.attrs, k) && (v === null || e.attrs[k] === v))) return false;
  return p.place.every((w) => {
    if (w === "root") return !e.up;
    sheet.looks += e.up?.kids.length ?? 0;
    const kids = e.up?.kids.filter((k) => typeof k !== "string") ?? [];
    return (w === "first" ? kids[0] : kids.at(-1)) === e;
  });
}
function matches(e: El, parts: readonly Part[], n: number, sheet: Sheet): boolean {
  sheet.looks++;
  if (!fits(e, parts[n]!, sheet)) return false;
  if (n === 0) return true;
  if (parts[n]!.child) return !!e.up && matches(e.up, parts, n - 1, sheet);
  for (let u = e.up; u; u = u.up) { if (sheet.looks > MAX_LOOKS) return false; if (matches(u, parts, n - 1, sheet)) return true; }
  return false;
}

/** What the page says of this element, the strongest last. Shorthands come as they were written. */
export function rulesFor(e: El, sheet: Sheet): [string, string][] {
  const found: Rule[] = [];
  if (sheet.looks > MAX_LOOKS) sheet.short = true;
  else for (const key of [...(e.id ? [`#${e.id}`] : []), ...new Set(e.classes.map((c) => `.${c}`)), e.tag, "*"]) for (const r of sheet.by.get(key) ?? []) if (matches(e, r.parts, r.parts.length - 1, sheet)) found.push(r);
  found.sort((a, b) => a.weight - b.weight || a.order - b.order);
  const all: [string, string][] = [], strong = /\s?!\s?important$/i;
  for (const decls of [...found.map((r) => r.decls), ...(e.attrs.style ? [declsOf(e.attrs.style)] : [])]) for (const d of decls) {
    if ((sheet.looks += 10 + (d[1].length >> 2)) > MAX_LOOKS) { sheet.short = true; break; }
    all.push(d);
  }
  return [...all.filter(([, v]) => !strong.test(v)), ...all.filter(([, v]) => strong.test(v)).map(([k, v]): [string, string] => [k, v.replace(strong, "")])];
}

/** `var(--x, other)` filled in. Null: not set, goes round in a circle, or grows too long. */
export function filled(v: string, vars: Record<string, string>, sheet: Sheet, depth = 0): string | null {
  if (!v.includes("var(")) return v;
  // Names made of names double at each step, also when nothing comes of them: so each one is paid for.
  if (depth > 8 || (sheet.looks += 50) > MAX_LOOKS) return null;
  let out = "", i = 0;
  for (;;) {
    const a = v.indexOf("var(", i);
    if (a < 0) { out += v.slice(i); break; }
    out += v.slice(i, a);
    if ((sheet.looks += 50) > MAX_LOOKS) { sheet.short = true; return null; }
    const b = closing(v, a + 3);
    if (b < 0) return null;
    const inner = v.slice(a + 4, b), comma = inner.indexOf(","), name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const has = name.startsWith("--") ? vars[name] : undefined;
    const got = has !== undefined ? filled(has, vars, sheet, depth + 1) : comma < 0 ? null : filled(inner.slice(comma + 1).trim(), vars, sheet, depth + 1);
    if (got === null) return null;
    out += got;
    if (out.length > MAX_VALUE) return null;
    i = b + 1;
  }
  return out.length > MAX_VALUE ? null : out.trim();
}
function closing(v: string, open: number): number {
  let deep = 0;
  for (let i = open; i < v.length; i++) { if (v[i] === "(") deep++; else if (v[i] === ")" && --deep === 0) return i; }
  return -1;
}
/** Splits at spaces or commas, but not inside brackets. */
export function split(v: string, at: " " | ","): string[] {
  const out: string[] = [];
  let deep = 0, now = "";
  for (const c of v) {
    if (c === "(") deep++; else if (c === ")") deep--;
    if (deep <= 0 && (at === " " ? /\s/.test(c) : c === ",")) { if (now.trim()) out.push(now.trim()); now = ""; } else now += c;
  }
  if (now.trim()) out.push(now.trim());
  return out;
}

export type Length = number | `${number}%` | "auto";
export interface Measure { /** The element's own text size. */ font: number; screen: Screen }
const UNIT: Record<string, (m: Measure) => number> = { px: () => 1, pt: () => 4 / 3, rem: () => 16, em: (m) => m.font, ch: (m) => m.font * 0.5, vw: (m) => m.screen.width / 100, vh: (m) => m.screen.height / 100, dvh: (m) => m.screen.height / 100, svh: (m) => m.screen.height / 100 };
/** Lengths in px or %. No calc() with a percentage in it: only the layout knows that sum. */
export function length(v: string, m: Measure, depth = 0): Length | null {
  const s = v.trim().toLowerCase();
  if (s === "auto") return "auto";
  const n = /^([+-]?(?:\d+\.?\d*|\.\d+))([a-z]*|%)$/.exec(s);
  if (n) {
    const x = Number(n[1]);
    if (!Number.isFinite(x) || Math.abs(x) > 20_000) return null;
    if (n[2] === "%") return `${x}%`;
    if (!n[2]) return x === 0 ? 0 : null;
    return Object.hasOwn(UNIT, n[2]) ? x * UNIT[n[2]]!(m) : null;
  }
  const f = /^(clamp|min|max|calc)\((.*)\)$/s.exec(s);
  if (!f || depth > 4) return null;
  if (f[1] === "calc") {
    const c = /^(\S+)\s+([+-])\s+(\S+)$/.exec(f[2]!.trim());
    if (!c) return length(f[2]!, m, depth + 1);
    const a = length(c[1]!, m, depth + 1), b = length(c[3]!, m, depth + 1);
    return typeof a === "number" && typeof b === "number" ? (c[2] === "+" ? a + b : a - b) : null;
  }
  const xs = split(f[2]!, ",").map((x) => length(x, m, depth + 1)), ns = xs.filter((x): x is number => typeof x === "number");
  if (f[1] === "clamp") return ns.length === 3 ? Math.max(ns[0]!, Math.min(ns[1]!, ns[2]!)) : null;
  // A size in px beside a percentage is the limit on a wide screen, and the safest thing to draw.
  return ns.length ? (f[1] === "min" ? Math.min(...ns) : Math.max(...ns)) : null;
}

const NAMES: Record<string, string> = { transparent: "#0000", black: "#000", white: "#fff", red: "#f00", green: "#008000", blue: "#00f", yellow: "#ff0", orange: "#ffa500", purple: "#800080", pink: "#ffc0cb", gray: "#808080", grey: "#808080", silver: "#c0c0c0", navy: "#000080", teal: "#008080", gold: "#ffd700", tomato: "#ff6347", coral: "#ff7f50", crimson: "#dc143c", beige: "#f5f5dc", ivory: "#fffff0", brown: "#a52a2a", lime: "#0f0", aqua: "#0ff", cyan: "#0ff", magenta: "#f0f", maroon: "#800000", olive: "#808000", indigo: "#4b0082", violet: "#ee82ee", salmon: "#fa8072", khaki: "#f0e68c", lightgray: "#d3d3d3", lightgrey: "#d3d3d3", darkgray: "#a9a9a9", dimgray: "#696969", whitesmoke: "#f5f5f5", rebeccapurple: "#663399" };
type Rgba = [number, number, number, number];
const part = (s: string, of: number): number | null => { const m = /^([+-]?\d*\.?\d+)(%|deg)?$/.exec(s); if (!m) return null; const n = Number(m[1]); return m[2] === "%" ? (n / 100) * of : n; };
function rgba(v: string, depth: number): Rgba | null {
  const s = v.trim().toLowerCase(), hex = /^#([0-9a-f]{3,8})$/.exec(Object.hasOwn(NAMES, s) ? NAMES[s]! : s)?.[1];
  if (hex) {
    if (hex.length === 5 || hex.length === 7) return null;
    const h = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex, at = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), h.length === 8 ? at(6) / 255 : 1];
  }
  const f = /^(rgba?|hsla?|color-mix)\((.*)\)$/s.exec(s);
  if (!f || depth > 4) return null;
  if (f[1] === "color-mix") {
    // Mixed in plain RGB, whatever space it asks for: close enough for a drawing.
    const [, one, two] = split(f[2]!, ","), read = (x: string | undefined) => { const w = split(x ?? "", " "), p = w.find((y) => /^[\d.]+%$/.test(y)); return { c: rgba(w.filter((y) => y !== p).join(" "), depth + 1), p: p ? Number(p.slice(0, -1)) / 100 : null }; };
    const a = read(one), b = read(two);
    if (!a.c || !b.c) return null;
    const w = Math.min(1, a.p ?? (b.p !== null ? 1 - b.p : 0.5)), alpha = a.c[3] * w + b.c[3] * (1 - w), mix = (i: 0 | 1 | 2) => (alpha ? (a.c![i] * a.c![3] * w + b.c![i] * b.c![3] * (1 - w)) / alpha : 0);
    return [mix(0), mix(1), mix(2), alpha];
  }
  const xs = f[2]!.replace(/[,/]/g, " ").split(/\s+/).filter(Boolean), alpha = xs[3] === undefined ? 1 : part(xs[3], 1);
  if (xs.length < 3 || alpha === null) return null;
  if (f[1]!.startsWith("rgb")) { const c = xs.slice(0, 3).map((x) => part(x, 255)); return c.some((x) => x === null) ? null : [c[0]!, c[1]!, c[2]!, alpha]; }
  const h = part(xs[0]!, 360), sat = part(xs[1]!, 1), l = part(xs[2]!, 1);
  if (h === null || sat === null || l === null || sat > 1 || l > 1) return null;
  const k = (n: number) => (n + (((h % 360) + 360) % 360) / 30) % 12, a = sat * Math.min(l, 1 - l), g = (n: number) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [g(0), g(8), g(4), alpha];
}
const byte = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
const said = (c: Rgba) => `rgba(${byte(c[0])},${byte(c[1])},${byte(c[2])},${Math.round(Math.max(0, Math.min(1, c[3])) * 1000) / 1000})`;
/** Always `rgba(r,g,b,a)`, so nothing of the page's own text reaches a style. */
export const colour = (v: string): string | null => { const c = rgba(v, 0); return c && c.every(Number.isFinite) ? said(c) : null; };
/** The colour of a `background`: its own, or the first of its gradient. */
export function backgroundColour(v: string): string | null {
  for (const layer of split(v, ",").reverse()) {
    for (const w of split(layer, " ")) {
      const c = colour(w);
      if (c) return c;
      const g = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/s.exec(w);
      for (const x of g ? split(g[1]!, ",") : []) { const first = colour(split(x, " ")[0] ?? ""); if (first && !first.endsWith(",0)")) return first; }
    }
  }
  return null;
}
