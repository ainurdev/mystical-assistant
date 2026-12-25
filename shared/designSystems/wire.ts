/**
 * What a desktop found of a project's design system, read field by field.
 *
 * From bridge/design_system.py at 89bc66d1 (`discover`). All of it was written by a project's files or
 * by whoever linked something, so it is data: cut to size, one line each, drawn as text and never opened.
 * What was cut or couldn't be read is counted, so a list never looks whole when it isn't.
 */
import type { Level } from "../node/index.ts";

export type SystemKind = "doc" | "tailwind" | "shadcn" | "tokens" | "storybook" | "skill" | "imported" | "claude" | "other";
export interface SystemRow { kind: SystemKind; name: string; /** Relative to the main checkout. "" for one with no file. */ path: string }
export interface LinkRow {
  /** sha256(main checkout + source), 16 digits: it names one link of one checkout, wherever it is sent. */
  readonly id: string;
  readonly name: string;
  /** Where it is, to read: an address loses its sign-in, query and fragment, since those can hold a key. */
  readonly source: string;
  /** `source` isn't all of it. */
  readonly partly: boolean;
  /** Read from an address: the desktop keeps a copy. So is any the desktop doesn't plainly call a folder. */
  readonly web: boolean;
  /** Everything the desktop said of it, as it came. Compared before a write, never shown. */
  readonly print: string;
}
export interface Color { name: string; value: string }
export interface Found {
  systems: SystemRow[]; links: LinkRow[]; css: { path: string; vars: number; lines: number }[]; components: { name: string; path: string }[]; colors: Color[];
  totals: { css: number; components: number; tokens: number };
  /** The desktop's guess from the names in the CSS. */
  guess: { accent?: string; ground?: string; ink?: string; radius?: number; font?: string };
  /** DESIGN.md's own words. */
  feel: string[]; avoid: string[];
  /** Design systems and links that came and aren't above: too many, or not readable. */
  left: number;
}

export const MAX = { systems: 80, links: 40, css: 60, components: 300, colors: 24, words: 8 } as const;

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** One line of somebody else's text: no control characters, nothing invisible, nothing that turns the reading direction around. */
export const line = (x: unknown, most = 200): string =>
  (typeof x === "string" ? x.slice(0, most * 4).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
export const isChatId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const count = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x > 0 ? x : 0);
const hex = (x: unknown): string | undefined => (typeof x === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(x) ? x.toLowerCase() : undefined);
const KINDS: ReadonlySet<unknown> = new Set<SystemKind>(["doc", "tailwind", "shadcn", "tokens", "storybook", "skill", "imported", "claude"]);

/** An address without what may be secret in it; a folder as it is. */
export function sourceOf(raw: string): { source: string; partly: boolean } {
  const url = /^(https?:\/\/)(?:[^/?#]*@)?([^/?#]*)([^?#]*)(.*)$/is.exec(raw), plain = url ? `${url[1]}${url[2]}${url[3]}` : raw, source = line(plain, 300);
  return { source, partly: source !== raw };
}

/** At most `most` rows, and how many of them weren't taken. */
function rows<T>(x: unknown, most: number, take: (r: Record<string, unknown>) => T | null): { list: T[]; left: number } | null {
  if (!Array.isArray(x)) return null;
  const list = x.slice(0, most).flatMap((r) => { const t = isObject(r) ? take(r) : null; return t === null ? [] : [t]; });
  return { list, left: x.length - list.length };
}
const words = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.slice(0, MAX.words).map((w) => line(w, 40)).filter(Boolean))] : []);

/** Null: not the answer of `chat/design-system`. */
export function readFound(b: unknown): Found | null {
  if (!isObject(b)) return null;
  const systems = rows(b.systems, MAX.systems, (r): SystemRow | null => {
    const name = line(r.name, 120), path = line(r.path, 300);
    return name || path ? { kind: KINDS.has(r.kind) ? (r.kind as SystemKind) : "other", name: name || path, path } : null;
  });
  const links = rows(b.links, MAX.links, (r): LinkRow | null => {
    if (typeof r.id !== "string" || !/^[0-9a-f]{16}$/.test(r.id) || typeof r.source !== "string" || !r.source) return null;
    const at = sourceOf(r.source);
    return { id: r.id, name: line(r.name, 80) || "No name", ...at, web: r.url !== false || /^\s*https?:/i.test(r.source), print: JSON.stringify([r.id, r.name, r.source, r.url, r.at]) };
  });
  const css = rows(b.css, MAX.css, (r) => { const path = line(r.path, 300); return path ? { path, vars: count(r.vars), lines: count(r.lines) } : null; });
  const components = rows(b.components, MAX.components, (r) => { const name = line(r.name, 120); return name ? { name, path: line(r.path, 300) } : null; });
  const colors = rows(b.colors, MAX.colors, (r): Color | null => { const value = hex(r.value); return value ? { name: line(r.name, 80), value } : null; });
  if (!systems || !links || !css || !components || !colors) return null;
  // Two rows with one id are one link there, so neither can be picked apart: only a broken answer has them.
  if (new Set(links.list.map((l) => l.id)).size !== links.list.length) return null;
  const g = isObject(b.guess) ? b.guess : {}, accent = hex(g.accent), ground = hex(g.ground), ink = hex(g.ink), font = line(g.font, 120), radius = count(g.radius);
  return {
    systems: systems.list, links: links.list, css: css.list, components: components.list, colors: colors.list, left: systems.left + links.left,
    totals: { css: Math.max(count(b.css_total), css.list.length + css.left), components: Math.max(count(b.components_total), components.list.length + components.left), tokens: count(b.tokens_total) },
    guess: { ...(accent ? { accent } : {}), ...(ground ? { ground } : {}), ...(ink ? { ink } : {}), ...(font ? { font } : {}), ...(radius && radius <= 999 ? { radius } : {}) },
    feel: words(b.feel), avoid: words(b.avoid),
  };
}

/** Which written rules `design_context` hands an agent: the first of these three (design_audit.context). */
export const handedDoc = (f: Pick<Found, "systems">): string | null => ["DESIGN.md", "design.md", "docs/DESIGN.md"].find((p) => f.systems.some((s) => s.kind === "doc" && s.path === p)) ?? null;

/**
 * Whether taking it off can only do what a person was shown. A folder's link is one row: its name and time may be
 * newer when the request arrives, and nothing else goes. With an address the desktop also deletes the copy it saved,
 * which may be another one by then, and which nobody can bring back. And a source that isn't shown whole can't be agreed to.
 */
export const mayUnlink = (l: Pick<LinkRow, "web" | "partly">): boolean => !l.web && !l.partly;

/** Reading too: the node port lets no lower level near these routes (node_peer.py ALLOW). */
export const mayReview = (level: Level | null): boolean => level === "admin";

/** Every route this slice asks, for the mock and the parity map. All reads but the last. */
export const DESIGN_SYSTEM_ROUTES = [
  { method: "POST", path: "chat/design-system", level: "admin" },
  { method: "POST", path: "chat/design-system-unlink", level: "admin" },
] as const;
