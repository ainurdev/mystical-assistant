/**
 * What a desktop says about its design boards, read field by field.
 *
 * From bridge/design_board.py, butler_designs.py and the `design` event at 89bc66d1. A board belongs
 * to a project: every chat of that project sees the same pages and the same comments. A chat is only
 * the way in (`session_id`), and where feedback goes.
 *
 * Two names can be one key there (`_slug`). Pages whose names shorten to the same key share one folder
 * of versions, and pages given as HTML share one file. `keyOf` is that rule, so the phone can say so.
 * Everything here is written by an agent or read from files: it is data, and drawn as text only.
 */
import type { Level } from "../node/index.ts";

export interface BoardPage {
  name: string;
  direction: string;
  /** Its file, relative to the project, or its address. */
  file: string;
  /** Set for a page at an address: that is on the desktop, and only its browser can show it. */
  url: string | null;
}
export interface Board {
  id: string;
  title: string;
  pages: BoardPage[];
  updated: number;
  /** The chat that made it. Null: a board from before that was kept. */
  maker: string | null;
}
export interface ListedBoard extends Board {
  /** Comments that aren't marked as sent. */
  open: number;
  /** The maker's title now. Null: that chat is gone, or nobody kept which it was. */
  makerTitle: string | null;
}
export interface Change { prop: string; from: string; to: string }
export interface Comment {
  id: string;
  kind: "comment" | "draw" | "tweak";
  page: string;
  text: string;
  /** "sent" is a mark some client put there. The desktop's own window puts it also when the message failed. */
  marked: boolean;
  /** Which element, as the desktop's own frame names it. */
  selector: string;
  about: string;
  path: string;
  x: number;
  y: number;
  at: number;
  styles: Record<string, string>;
  changes: Change[];
  /** As it came: an edit sends all of it back, or the desktop would drop a drawing's line. */
  raw: Record<string, unknown>;
}
/** One answer of `chat/design`. */
export interface BoardRead {
  board: Board;
  comments: Comment[];
  page: string;
  url: string | null;
  /** The file isn't there, or is over the desktop's 2 MB. */
  missing: boolean;
  version: number | null;
  versions: number[];
  hash: string;
  /** Null: the same as the one named with `have`. */
  html: string | null;
}

export const MAX_PAGES = 12, MAX_COMMENTS = 300, MAX_WORDS = 2000;

export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** One line of somebody else's text: no control characters, nothing that turns the reading direction around. */
export const line = (x: unknown, most = 200): string =>
  (typeof x === "string" ? x.slice(0, most * 4).replace(/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩﻿]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
/** The same for words that may have lines. */
export const words = (x: unknown, most = MAX_WORDS): string =>
  (typeof x === "string" ? x.slice(0, most).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/g, "") : "");
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const objects = (x: unknown, most: number): Record<string, unknown>[] => (Array.isArray(x) ? x.slice(0, most).filter(isObject) : []);

export const isBoardId = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/.test(s);
export const isChatId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
/** design_board._slug: what a page's name becomes for its versions. */
export const keyOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "page";
/** The other pages this one shares its versions with, and whether the desktop shows one file for them all. */
export function twinsOf(board: Pick<Board, "pages">, name: string): { names: string[]; oneFile: boolean } {
  const me = board.pages.find((p) => p.name === name);
  if (!me || me.url) return { names: [], oneFile: false };
  const twins = board.pages.filter((p) => p !== me && !p.url && keyOf(p.name) === keyOf(name));
  return { names: twins.map((p) => p.name), oneFile: twins.some((p) => p.file === me.file) };
}

function pageOf(p: Record<string, unknown>): BoardPage | null {
  // The name is the page's id in every call, so it stays as it came; the screen draws line(name).
  if (typeof p.name !== "string" || !p.name || p.name.length > 200) return null;
  return { name: p.name, direction: line(p.direction, 120), file: typeof p.file === "string" ? p.file.slice(0, 2000) : "", url: typeof p.url === "string" && p.url ? p.url.slice(0, 4000) : null };
}
function boardOf(b: Record<string, unknown>): Board | null {
  if (!isBoardId(b.id) || !Array.isArray(b.pages)) return null;
  return { id: b.id, title: line(b.title, 120) || "Untitled board", pages: objects(b.pages, MAX_PAGES).map(pageOf).filter((p) => p !== null), updated: num(b.updated), maker: isChatId(b.session) ? b.session : null };
}
export function commentsOf(x: unknown): Comment[] | null {
  if (!Array.isArray(x)) return null;
  return objects(x, MAX_COMMENTS).flatMap((c): Comment[] => (typeof c.id !== "string" || !/^[\w-]{1,40}$/.test(c.id) ? [] : [{
    id: c.id, kind: c.kind === "draw" || c.kind === "tweak" ? c.kind : "comment", page: typeof c.page === "string" ? c.page : "", text: words(c.text), marked: c.status === "sent",
    selector: line(c.selector, 300), about: line(c.about, 300), path: line(c.path, 300), x: num(c.x), y: num(c.y), at: num(c.at),
    styles: isObject(c.styles) ? Object.fromEntries(Object.entries(c.styles).slice(0, 16).map(([k, v]) => [line(k, 40), line(v, 120)])) : {},
    changes: objects(c.changes, 24).map((ch) => ({ prop: line(ch.prop, 120), from: line(ch.from, 120), to: line(ch.to, 120) })), raw: c,
  }]));
}
export function listOf(b: Record<string, unknown>): ListedBoard[] | null {
  if (!Array.isArray(b.boards)) return null;
  return objects(b.boards, 1000).flatMap((x) => { const m = boardOf(x); return m ? [{ ...m, open: num(x.open), makerTitle: typeof x.chat === "string" ? line(x.chat, 200) : null }] : []; });
}
export function readOf(b: Record<string, unknown>): BoardRead | null {
  const board = boardOf(b), comments = commentsOf(b.comments);
  if (!board || !comments) return null;
  const html = typeof b.html === "string" ? b.html : null, hash = typeof b.hash === "string" ? b.hash : "";
  return { board, comments, page: typeof b.page === "string" ? b.page : "", url: typeof b.url === "string" ? b.url.slice(0, 4000) : null, missing: b.missing === true,
    version: typeof b.version === "number" ? b.version : null, versions: Array.isArray(b.versions) ? b.versions.filter((v): v is number => Number.isSafeInteger(v) && v > 0).slice(-60) : [], hash, html };
}

/** The `design` event of a chat: what draws its card. */
export interface DesignEvent { board: string; title: string; pages: string[]; /** Every page is an address. */ live: boolean; /** Not a design: the chat's own shared browser, which says the same event. */ browser: boolean }
export function readDesignEvent(e: unknown): DesignEvent | null {
  if (!isObject(e) || e.type !== "design" || !isBoardId(e.board)) return null;
  const pages = Array.isArray(e.pages) ? e.pages.slice(0, MAX_PAGES).map((p) => line(p, 80)).filter(Boolean) : [];
  return { board: e.board, title: line(e.title, 120) || "Design", pages, live: e.live === true, browser: /^browser-[0-9a-z_-]{1,8}$/.test(e.board) };
}

/** A design on a Butler task's row. `chat` is the task's chat: feedback on it goes there, never to the Butler. */
export interface TaskDesign { board: string; chat: string; title: string; pages: number; live: boolean; /** The machine that has it, when that isn't the desktop the board came from. */ away: string | null }
export function readTaskDesigns(x: unknown): TaskDesign[] {
  return objects(x, 100).flatMap((d) => (isBoardId(d.board) && isChatId(d.session)
    ? [{ board: d.board, chat: d.session, title: line(d.title, 120) || "Design", pages: num(d.pages), live: d.live === true, away: line(d.away, 80) || (d.node !== undefined ? "another machine" : null) }] : []));
}

/** Everything about boards needs `admin`, reading too, and Experimental on there. */
export const mayUse = (level: Level | null): boolean => level === "admin";
