/**
 * A document as blocks to draw, and nothing in it that does anything.
 *
 * It is a reader and not a browser. HTML stays the text it is. A picture is its description and its
 * address, never loaded. A link is where it says it leads, never opened here: linkOf() tells what it is, so
 * the app can go to a document of the same list or name the rest. A drawn view's block is data, read by
 * whoever draws it (shared/views), and a Mermaid diagram is its own source.
 *
 * Bounded, because a document can be 400,000 characters of anything: each line is looked at once, marks are
 * looked for in a paragraph up to INLINE_MAX only, and what goes over a limit is cut and said to be.
 */
import { badPath, isDocPath, isObject, line, plain, QUOTE_MAX } from "./wire.ts";
import type { Doc } from "./shelf.ts";

export interface Span { text: string; b?: true; i?: true; code?: true; /** A link's address, as written. */ to?: string; /** A picture's: `text` is its description. */ picture?: string }
export type Block =
  | { k: "h"; level: number; spans: Span[]; slug: string }
  | { k: "p" | "quote"; spans: Span[] }
  | { k: "li"; mark: string; depth: number; spans: Span[] }
  | { k: "code"; lang: string; text: string; cut: boolean }
  | { k: "table"; head: Span[][]; rows: Span[][][]; cut: boolean }
  /** `event`: what show_data would send. */
  | { k: "view"; title: string; kind: string; event: Record<string, unknown>; lines: string[] }
  | { k: "diagram"; text: string; cut: boolean }
  | { k: "rule" };
export interface Page { blocks: Block[]; /** More than BLOCKS_MAX blocks: the rest isn't here. */ cut: boolean }

export const BLOCKS_MAX = 5000;
const INLINE_MAX = 5000, CODE_MAX = 20_000, ROWS_MAX = 200, COLS_MAX = 12, LINK_MAX = 1000;

/** The marks inside a line. */
export function spansOf(text: string): Span[] {
  if (text.length > INLINE_MAX) return [{ text }];
  const out: Span[] = [], none = new Set<string>();
  let at = 0, from = 0, b = false, i = false;
  const push = (s: Span) => { if (s.text || s.picture) out.push({ ...s, ...(b ? { b: true as const } : {}), ...(i ? { i: true as const } : {}) }); };
  const flush = (next: number) => { if (at > from) push({ text: text.slice(from, at) }); at = from = next; };
  /** Where `mark` comes next, asked only once when it doesn't. */
  const next = (mark: string, start: number) => { if (none.has(mark)) return -1; const n = text.indexOf(mark, start); if (n < 0) none.add(mark); return n; };
  while (at < text.length) {
    const c = text[at]!;
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? "")) { flush(at + 1); at++; continue; }
    if (c === "`") {
      const run = /^`+/.exec(text.slice(at, at + 20))![0], end = next(run, at + run.length);
      if (end > 0) { const code = text.slice(at + run.length, end); flush(end + run.length); push({ text: code.length > 2 ? code.replace(/^ (.*) $/s, "$1") : code, code: true }); continue; }
      at += run.length; continue;
    }
    if (c === "*" || c === "_") {
      const two = text[at + 1] === c, mark = two ? c + c : c, on: boolean = two ? b : i, before = text[at - 1] ?? " ", after = text[at + mark.length] ?? " ";
      const inWord = c === "_" && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after);
      if (!inWord && (on ? !/\s/.test(before) : !/\s/.test(after) && next(mark, at + mark.length + 1) > 0)) { flush(at + mark.length); if (two) b = !on; else i = !on; continue; }
      at += mark.length; continue;
    }
    const picture = c === "!" && text[at + 1] === "[";
    if (c === "[" || picture) {
      const open = at + (picture ? 2 : 1), m = /^((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/.exec(text.slice(open, open + LINK_MAX));
      if (m) {
        const name = m[1]!, to = (m[2] ?? m[3] ?? "").trim();
        flush(open + m[0].length);
        if (picture) push({ text: name, picture: to });
        else {      // a badge is a picture inside a link: its description is what can be read
          const inner = spansOf(name).map((s) => s.text).join("");
          push({ text: inner || to, to });
        }
        continue;
      }
      at = open; continue;
    }
    if ((c === "h" || c === "<") && !/[\p{L}\p{N}]/u.test(text[at - 1] ?? " ")) {
      const m = c === "<" ? /^<(https?:\/\/[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/.exec(text.slice(at, at + LINK_MAX)) : /^https?:\/\/[^\s<>"'`|]*[^\s<>"'`|.,;:!?)*_\]]/.exec(text.slice(at, at + LINK_MAX));
      if (m) { const url = m[1] ?? m[0]; flush(at + m[0].length); push({ text: url, to: url }); continue; }
    }
    at++;
  }
  flush(at);
  return out;
}
export const textOf = (spans: readonly Span[]): string => spans.map((s) => (s.picture === undefined ? s.text : "")).join("");
const slugOf = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

const cells = (row: string): string[] => {
  const out: string[] = [];
  let now = "", code = false;
  const s = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { now += "|"; i++; } else if (s[i] === "|" && !code) { out.push(now.trim()); now = ""; } else { if (s[i] === "`") code = !code; now += s[i]; }
  }
  return [...out, now.trim()];
};
/** A view's rows in words, for a phone that doesn't draw it and for a screen reader. */
function viewLines(e: Record<string, unknown>): string[] {
  const cols = Array.isArray(e.columns) ? e.columns.filter(isObject).slice(0, COLS_MAX) : [], rows = Array.isArray(e.rows) ? e.rows.filter(isObject) : [];
  const say = (v: unknown) => line(typeof v === "string" ? v : v === null || v === undefined ? "" : JSON.stringify(v), 200);
  if (cols.length && rows.length) {
    const out = rows.slice(0, ROWS_MAX).map((r) => cols.map((c) => [line(c.label, 60) || line(c.key, 60), say(r[String(c.key)])]).filter(([, v]) => v).map(([n, v]) => `${n}: ${v}`).join(", ")).filter(Boolean);
    return rows.length > ROWS_MAX ? [...out, `And ${rows.length - ROWS_MAX} more rows.`] : out;
  }
  return plain(JSON.stringify(e, null, 1)).slice(0, CODE_MAX).split("\n").slice(0, ROWS_MAX);
}

function fenced(lang: string, body: string): Block {
  const cut = body.length > CODE_MAX, text = cut ? body.slice(0, CODE_MAX) : body;
  if (lang === "view") {
    try {
      const e: unknown = JSON.parse(body);
      if (isObject(e)) return { k: "view", title: line(e.title, 160), kind: line(e.view, 30) || "view", event: e, lines: viewLines(e) };
    } catch { /* as written: better than losing it */ }
  }
  return lang === "mermaid" ? { k: "diagram", text, cut } : { k: "code", lang: line(lang, 30), text, cut };
}

export function pageOf(source: string): Page {
  const lines = plain(source).split("\n"), blocks: Block[] = [], slugs = new Map<string, number>();
  let para: string[] = [], i = 0;
  const heading = (level: number, text: string) => {
    const spans = spansOf(text.trim()), base = slugOf(textOf(spans)), n = slugs.get(base) ?? 0;
    slugs.set(base, n + 1);
    blocks.push({ k: "h", level, spans, slug: n ? `${base}-${n}` : base });
  };
  const end = () => { if (para.length) blocks.push({ k: "p", spans: spansOf(para.map((l) => l.trim()).join("\n")) }); para = []; };
  if (lines[0]?.trim() === "---") {      // front matter: about the document, and not two rules round a paragraph
    const close = lines.slice(1, 60).findIndex((l) => l.trim() === "---");
    if (close > 0) { blocks.push(fenced("front matter", lines.slice(1, close + 1).join("\n"))); i = close + 2; }
  }
  for (; i < lines.length && blocks.length < BLOCKS_MAX; i++) {
    const l = lines[i]!, t = l.trim();
    const fence = /^\s*(`{3,}|~{3,})\s*([^`]*)$/.exec(l);
    if (fence) {
      end();
      const body: string[] = [], mark = fence[1]!, dent = l.length - l.trimStart().length;
      while (++i < lines.length) { const x = lines[i]!, y = x.trim(); if (y.startsWith(mark) && y === y[0]!.repeat(y.length)) break; body.push(x.slice(0, dent).trim() ? x : x.slice(dent)); }
      blocks.push(fenced((fence[2] ?? "").trim().split(/\s+/)[0]!.toLowerCase(), body.join("\n")));
      continue;
    }
    if (!t) { end(); continue; }
    const h = /^ {0,3}(#{1,6})(?:\s+(.*))?$/.exec(l), under = para.length ? /^ {0,3}(=+|-+)\s*$/.exec(l) : null;
    if (h) { end(); heading(h[1]!.length, (h[2] ?? "").replace(/\s#+\s*$/, "")); continue; }
    if (under) { const text = para.join(" "); para = []; heading(under[1]![0] === "=" ? 1 : 2, text); continue; }
    if (/^([-*_])( *\1){2,}$/.test(t)) { end(); blocks.push({ k: "rule" }); continue; }
    if (t.includes("|") && t.length < INLINE_MAX && /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test((lines[i + 1] ?? "").trim()) && (lines[i + 1] ?? "").includes("-") && (lines[i + 1]!.includes("|") || t.startsWith("|"))) {
      end();
      const head = cells(t), rows: Span[][][] = [];
      let all = 0;
      for (i += 2; i < lines.length && lines[i]!.trim() && lines[i]!.includes("|"); i++) if (++all <= ROWS_MAX) { const r = cells(lines[i]!); rows.push(head.slice(0, COLS_MAX).map((_, n) => spansOf(r[n] ?? ""))); }
      i--;
      blocks.push({ k: "table", head: head.slice(0, COLS_MAX).map(spansOf), rows, cut: all > ROWS_MAX || head.length > COLS_MAX });
      continue;
    }
    const li = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(l), q = /^\s*>\s?(.*)$/.exec(l);
    if (li) {
      end();
      const box = /^\[([ xX])\]\s+(.*)$/.exec(li[3]!), more: string[] = [box ? box[2]! : li[3]!];
      // Lines under it that are indented, or just go on, are still this point.
      while (i + 1 < lines.length && lines[i + 1]!.trim() && !/^\s*([-*+]|\d{1,9}[.)])\s|^\s*(`{3,}|~{3,}|>|#{1,6}\s|\|)/.test(lines[i + 1]!)) more.push(lines[++i]!.trim());
      blocks.push({ k: "li", mark: box ? (box[1] === " " ? "☐" : "☑") : /\d/.test(li[2]!) ? li[2]! : "•", depth: Math.min(4, Math.floor(li[1]!.replace(/\t/g, "  ").length / 2)), spans: spansOf(more.join("\n")) });
      continue;
    }
    if (q) {
      end();
      const more = [q[1]!];
      for (let m; i + 1 < lines.length && (m = /^\s*>\s?(.*)$/.exec(lines[i + 1]!)) && m[1]!.trim(); i++) more.push(m[1]!);
      if (more.join("").trim()) blocks.push({ k: "quote", spans: spansOf(more.join("\n")) });
      continue;
    }
    para.push(l);
  }
  end();
  return { blocks, cut: i < lines.length };
}

/** What can be read in a block, its spaces evened out: what a selection of it at the desktop gives. */
export function wordsOf(b: Block): string {
  const s = b.k === "code" ? b.text : b.k === "table" ? [b.head, ...b.rows].flat().map(textOf).join(" ") : "spans" in b ? textOf(b.spans) : "";
  return s.replace(/\s+/g, " ").trim();
}

// ── Passages ─────────────────────────────────────────────────────────────────

export interface Passages { all: string; /** Where each block starts in `all`. */ at: number[] }
export function passagesOf(blocks: readonly Block[]): Passages {
  let all = "";
  const at = blocks.map((b) => { const w = wordsOf(b), from = all && w ? all.length + 1 : all.length; if (w) all = all ? `${all} ${w}` : w; return from; });
  return { all, at };
}
/** The blocks a quote starts in, two at most: one is an answer, more is a doubt. */
export function placesOf(p: Passages, quote: string): number[] {
  const out: number[] = [];
  for (let i = quote ? p.all.indexOf(quote) : -1; i >= 0 && out.length < 2; i = p.all.indexOf(quote, i + 1)) {
    let n = p.at.length - 1;
    while (n > 0 && p.at[n]! > i) n--;
    out.push(n);
  }
  return out;
}
/**
 * What names this block and no other: its own words, and where those stand twice, some of what follows
 * too. Null: the first 300 characters from here are somewhere else as well, or there are none. The
 * desktop keeps nothing but this quote, so a comment on such a block could be read as being on the other.
 */
export function quoteFor(p: Passages, blocks: readonly Block[], n: number): string | null {
  const own = blocks[n] ? wordsOf(blocks[n]) : "", from = p.at[n] ?? 0;
  if (!own) return null;
  for (const length of own.length < QUOTE_MAX ? [own.length, QUOTE_MAX] : [QUOTE_MAX]) {
    const quote = p.all.slice(from, from + length).replace(/[\ud800-\udbff]$/, "").trim(), at = placesOf(p, quote);
    if (at.length === 1 && at[0] === n) return quote;
  }
  return null;
}

// ── Links ────────────────────────────────────────────────────────────────────

export type LinkTo =
  | { k: "section"; block: number }
  | { k: "doc"; doc: Doc; section: string }
  /** A file of the same checkout that isn't in the list. */
  | { k: "file"; path: string }
  | { k: "outside"; address: string }
  | { k: "none"; why: "leaves" | "private" | "unreadable" | "unwritten" | "no_section" };

export function linkOf(to: string, doc: Doc, docs: readonly Doc[], blocks: readonly Block[]): LinkTo {
  const address = plain(to).trim();
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(address)) return { k: "outside", address: line(address, 2000) };
  const [front = "", hash = ""] = address.split("#", 2);
  let path: string, section: string;
  try { path = decodeURIComponent(front.split("?")[0]!); section = decodeURIComponent(hash).toLowerCase(); } catch { return { k: "none", why: "unreadable" }; }
  const inPage = (): LinkTo => { const block = blocks.findIndex((b) => b.k === "h" && b.slug === section); return block < 0 ? { k: "none", why: "no_section" } : { k: "section", block }; };
  if (!path) return inPage();
  const parts = path.startsWith("/") || !doc.folder ? [] : doc.folder.split("/");
  for (const s of path.split("/")) if (s === "..") { if (!parts.length) return { k: "none", why: "leaves" }; parts.pop(); } else if (s && s !== ".") parts.push(s);
  const full = parts.join("/"), hit = docs.find((d) => d.path === full);
  if (hit) return hit.key === doc.key ? (section ? inPage() : { k: "section", block: 0 }) : hit.page && !hit.page.written ? { k: "none", why: "unwritten" } : { k: "doc", doc: hit, section };
  if (!full || badPath(full)) return { k: "none", why: "unreadable" };
  // The desktop would read any Markdown there, notes in .mystical too. The list is what is offered.
  return /^\.(mystical|claude|env)/i.test(full) || (isDocPath(full) && full.split("/").some((s) => s.startsWith("."))) ? { k: "none", why: "private" } : { k: "file", path: full };
}
