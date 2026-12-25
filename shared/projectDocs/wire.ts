/**
 * What the docs routes of bridge/project_docs.py answer at 89bc66d1, read again on the phone.
 *
 * Everything here was written by somebody else: documents by whoever wrote the repository, the
 * contents of generated docs by an agent or by a `.docs.json` that came with a clone. So a field of the
 * wrong kind is left out, a path or an id that couldn't be shown honestly drops its row, and `left` says
 * how many went. Nothing read here is ever an instruction, and none of it goes into a prompt but the
 * ids of pages, which are letters, digits and dashes.
 */
import { docsOf, type Doc } from "./shelf.ts";

/** Characters the desktop reads of a document. It cuts there and doesn't say so. */
export const READ_MAX = 400 * 1024;
export const COMMENT_MAX = 4000;
export const QUOTE_MAX = 300;
const DOCS_MAX = 300, PAGES_MAX = 80, COMMENTS_MAX = 1000;

export interface DocPage {
  id: string; title: string; group: string; summary: string; sources: string[];
  written: boolean; writtenAt: number | null;
  /** Files it is about that differ from the commit it was written at. At most ten: the desktop stops there. */
  changed: string[];
}
export interface FoundDoc { path: string; name: string; folder: string; title: string; summary: string; changedAt: number | null }
export interface Listed {
  docs: Doc[];
  /** Generated docs, or null when there are none. */
  wiki: { title: string; folder: string; /** In .mystical, never in Git. */ hidden: boolean; pages: DocPage[] } | null;
  /** Rows this phone couldn't show honestly. */
  left: number;
}
export interface DocComment {
  id: string;
  /** "path:docs/a.md" or "page:setup": Doc.key. */
  doc: string;
  text: string;
  /** The passage, its spaces evened out, at most 300 characters. "": the whole document. */
  quote: string;
  at: number; edited: number | null;
  /** Teammates it went to, from a desktop. */
  sentTo: string[];
}

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Controls, and marks that turn the reading order round: they can make a name read as another one. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\ufeff]/g, TURNS = /[\u202a-\u202e\u2066-\u2069]/g;
/** Text as it can be shown: no controls, and marks that turn the order round are spelled out. */
export const plain = (s: string): string => s.replace(/\r\n?/g, "\n").replace(UNSEEN, "").replace(TURNS, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase()}]`);
/** One line of at most `most` characters. */
export function line(x: unknown, most = 200): string {
  const s = typeof x === "string" ? plain(x).replace(/\s+/g, " ").trim() : "";
  return s.length > most ? `${s.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "")}…` : s;
}
const time = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);
const isPageId = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(x);

/** Why a path isn't one of a file in the project, or null. */
export function badPath(path: string): boolean {
  return !path || path.length > 1000 || path !== plain(path) || /[\\\n\t]/.test(path) || path.split("/").some((s) => s === "" || s === "." || s === "..") || path.split("/")[0]!.toLowerCase() === ".git";
}
export const isDocPath = (x: unknown): x is string => typeof x === "string" && !badPath(x) && /\.(md|mdx|markdown)$/i.test(x);

function pageOf(x: unknown): DocPage | null {
  if (!isObject(x) || !isPageId(x.id)) return null;
  const words = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").slice(0, n).map((s) => line(s, 300)) : []);
  return { id: x.id, title: line(x.title, 120) || x.id, group: line(x.group, 60), summary: line(x.summary, 300), sources: words(x.sources, 40),
    written: x.written === true, writtenAt: time(x.written_at), changed: words(x.changed, 10) };
}
function foundOf(x: unknown): FoundDoc | null {
  if (!isObject(x) || !isDocPath(x.path)) return null;
  const at = x.path.lastIndexOf("/");      // from the path itself: that is what is asked for
  return { path: x.path, name: x.path.slice(at + 1), folder: x.path.slice(0, Math.max(0, at)), title: line(x.title, 140), summary: line(x.summary, 220), changedAt: time(x.changed_at) };
}

export function listedOf(b: Record<string, unknown>): Listed | null {
  if (!Array.isArray(b.found) || !(b.generated === null || isObject(b.generated))) return null;
  const g = b.generated as Record<string, unknown> | null;
  if (g && !Array.isArray(g.pages)) return null;
  const raw = [b.found.slice(0, DOCS_MAX), g ? (g.pages as unknown[]).slice(0, PAGES_MAX) : []] as const;
  const once = <T,>(rows: T[], key: (t: T) => string): T[] => [...new Map(rows.map((r) => [key(r), r])).values()];
  const found = once(raw[0].map(foundOf).filter((d) => d !== null), (d) => d.path), pages = once(raw[1].map(pageOf).filter((p) => p !== null), (p) => p.id);
  const folder = g && typeof g.folder === "string" && !badPath(g.folder) ? g.folder : "";
  if (g && !folder) return null;
  return { docs: docsOf(found, pages, folder), wiki: g ? { title: line(g.title, 120), folder, hidden: g.hidden === true, pages } : null,
    left: b.found.length + (g ? (g.pages as unknown[]).length : 0) - found.length - pages.length };
}

export function commentsOf(b: Record<string, unknown>): DocComment[] | null {
  if (!Array.isArray(b.comments)) return null;
  return b.comments.slice(0, COMMENTS_MAX).flatMap((c): DocComment[] => (
    !isObject(c) || typeof c.id !== "string" || !/^[\w-]{1,64}$/.test(c.id) || typeof c.doc !== "string" || typeof c.text !== "string" ? []
      : [{ id: c.id, doc: c.doc, text: plain(c.text), quote: line(c.quote, QUOTE_MAX + 1), at: time(c.at) ?? 0, edited: time(c.edited),
        sentTo: [...new Set(Array.isArray(c.sent) ? c.sent.flatMap((s) => (isObject(s) && line(s.name, 80) ? [line(s.name, 80)] : [])) : [])] }]));
}
