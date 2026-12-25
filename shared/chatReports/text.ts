/**
 * A report's or a plan's own words, made safe to draw and cut into pieces a phone can lay out.
 *
 * This isn't a Markdown library. Whoever draws a piece is given to the screen (ChatReports'
 * `renderText`), and `piecesOf` only finds headings and fences, so that a long text can be
 * scrolled and jumped in. What it does make sure of, whoever draws: outside a code block no
 * picture and no link is left in the Markdown, so a renderer that opens links has none to open.
 *
 * Nothing here fetches, stores or logs.
 */

// ── clean ───────────────────────────────────────────────────────────────────

/** Terminal colours, control characters, and the marks that turn a line of text around. */
const ESCAPES = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b\n]{0,2000}(?:\u0007|\u001b\\)?)/g;
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

const HIDDEN = "[hidden]";
const NAMED = /\b([\w-]{0,60}(?:token|secret|passw(?:or)?d|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)[\w-]{0,40}["']?\s{0,3}([=:])\s{0,3})("[^"\n]{1,4000}"|'[^'\n]{1,4000}'|[^\s"',;&]{1,4000})/gi;
/**
 * Keys and passwords as far as their form tells, by the rules #89's rows have (shared/eventRows/text.ts
 * at 205b79bf): what the row hides must not come back when its report is opened. Copied, since that file
 * keeps them to itself. Once both are in one tree, export them there and drop these.
 */
const mask = (s: string): string => s
  .replace(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[^-]{0,20000}(?:-----END [A-Z ]{0,40}PRIVATE KEY-----)?/g, HIDDEN)
  .replace(/\b(?:sk|rk|pk)[-_][\w-]{16,400}|\bgh[pousr]_\w{16,400}|\bgithub_pat_\w{16,400}|\bglpat-[\w-]{16,400}|\bxox[a-z]-[\w-]{10,400}|\bA(?:KIA|SIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,60}|\beyJ[\w-]{8,4000}\.[\w-]{8,4000}(?:\.[\w-]{0,4000})?/g, HIDDEN)
  .replace(/\b(bearer|basic)\s{1,3}[\w.~+/=-]{12,4000}/gi, `$1 ${HIDDEN}`)
  .replace(/(:\/\/)[^\s/@:]{0,200}:[^\s/@]{1,200}@/g, `$1${HIDDEN}@`)
  .replace(NAMED, (all, name: string, by: string, v: string) => (by === "=" || (v.length > 7 && /\d/.test(v) && /[a-z]/i.test(v)) ? name + HIDDEN : all));

/** Cut without leaving half of a character behind. */
export const cutAt = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, /[\ud800-\udbff]/.test(s[n - 1] ?? "") ? n - 1 : n));

/** What `GET chat-report` reads of a file at most (multi_api.py), and so all that is ever kept here. */
export const MOST = 400_000;

export function tidy(v: string): { text: string; cut: boolean } {
  return { text: mask(cutAt(v, MOST).replace(ESCAPES, "").replace(/\r\n?/g, "\n").replace(UNSEEN, "")), cut: v.length > MOST };
}
/** One line, or "" for what is no text. */
export function line(v: unknown, most = 200): string {
  if (typeof v !== "string") return "";
  const s = tidy(cutAt(v, most * 8)).text.replace(/\s+/g, " ").trim();
  return s.length > most ? `${cutAt(s, most).trimEnd()}…` : s;
}

// ── how large ───────────────────────────────────────────────────────────────

const bytesIn = (s: string): number => { let n = 0; for (const c of s) { const p = c.codePointAt(0)!; n += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4; } return n; };
/** Python counts characters, JavaScript halves of some. */
export const reaches = (s: string, chars: number): boolean => { if (s.length < chars) return false; let n = 0; for (const _ of s) if (++n >= chars) return true; return false; };

/**
 * Whether a text, as the desktop sent it, has the size on record. Python turns CRLF into LF as it
 * reads, so a file of such lines is one byte a line short. "unknown": no size, or bytes that were no text.
 */
export function sizeAgainst(raw: string, bytes: number | null): { is: "same" | "less" | "more" | "unknown"; bytes: number } {
  const n = bytesIn(raw);
  if (bytes === null || raw.includes("\ufffd")) return { is: "unknown", bytes: n };
  if (n === bytes || n + (raw.match(/\n/g)?.length ?? 0) === bytes) return { is: "same", bytes: n };
  return { is: n < bytes ? "less" : "more", bytes: n };
}
export const sayBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// ── pieces ──────────────────────────────────────────────────────────────────

/** Markdown of its own: no fence is open at either end. */
export interface Piece { text: string; head?: { title: string; level: number } }

/** Characters in a piece, about, and lines: one item of the list on screen. #92's MarkdownText draws 300 blocks and then stops. */
const PIECE = 3000, LINES = 150, CODE = 8000;
/** As CommonMark has them: a fence of backticks has none behind it, and ends at a line of nothing else. */
const FENCE = /^\s*(?:(`{3,})[^`]*|(~{3,})[^`]*)$/, HEAD = /^\s{0,3}(#{1,6})\s+(\S.*)$/;
const ends = (l: string, mark: string): boolean => { const t = l.trim(); return t.startsWith(mark) && t === mark[0]!.repeat(t.length); };

/** A line outside a code block, with no picture or link left in it. An address stays to be read, beside its name. */
export function inert(s: string): string {
  if (!s.includes("[")) return s;
  const out = s.split(/(`[^`\n]+`)/).map((x, i) => (i % 2 ? x : x
    .replace(/!\[([^[\]\n]{0,500})\](?:\([^()\s]*(?:\s{1,9}"[^"\n]{0,300}")?\s{0,9}\)|\[[^[\]\n]{0,200}\])/g, (_, alt: string) => (alt.trim() ? `[Picture: ${alt.trim()}]` : "[Picture]"))
    .replace(/\[([^[\]\n]{1,500})\]\(<?([^()\s<>]{1,2000})>?(?:\s{1,9}"[^"\n]{0,300}")?\s{0,9}\)/g, (_, name: string, to: string) => (name === to ? to : `${name} (${to})`)))).join("");
  // Whatever form was missed, in code too, since another renderer may see the code's ends elsewhere.
  return out.replace(/\]\(/g, "] (");
}

/**
 * Renderers differ in where a fence begins and ends (#66's ends at "```js", #92's doesn't), and what one
 * takes for code another reads as words with links in them. So every fence that leaves here is longer than any
 * in it, and no other line begins like one: then all of them agree.
 */
export function piecesOf(text: string): Piece[] {
  const out: Piece[] = [], lines = text.split("\n");
  let now: string[] = [], size = 0, head: Piece["head"], table: string[] = [];
  const flush = () => {
    let t = now.join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
    // At a text's start two such lines hold what is said about a document. Further on it is a rule.
    if (out.length) t = t.replace(/^\s*---\s*(?=\n|$)/, "***");
    if (t) out.push({ text: t, ...(head ? { head } : {}) });
    now = []; size = 0; head = undefined;
  };
  const put = (s: string) => { now.push(s); size += s.length + 1; };
  for (let i = 0; i < lines.length; i++) {
    const m = FENCE.exec(lines[i]!), mark = m?.[1] ?? m?.[2];
    if (mark) {
      const code: string[] = [], dent = lines[i]!.length - lines[i]!.trimStart().length;
      while (++i < lines.length && !ends(lines[i]!, mark)) { const l = lines[i]!; code.push(...cutLine(l.slice(0, dent).trim() ? l : l.slice(dent))); }
      const c = mark[0]!, most = code.reduce((n, l) => { const t = l.trimStart(); let k = 0; while (t[k] === c) k++; return Math.max(n, k); }, 2);
      const edge = c.repeat(most + 1), first = edge + cutAt(m![0].trim().slice(mark.length), 100);
      if (size > PIECE / 2) flush();
      put(first);
      for (const l of code) { if (size > CODE) { put(edge); flush(); put(first); } put(l); }
      put(edge);
      table = [];
      continue;
    }
    for (const [part, given] of cutLine(inert(lines[i]!)).entries()) {
      const raw = /^\s*(?:`{3}|~{3})/.test(given) ? given.replace(/`{3,}/g, "`").replace(/~{3,}/g, "~~") : given, h = part ? null : HEAD.exec(raw);
      if (h) { flush(); head = { title: line(h[2]!.replace(/\s#+\s*$/, "").replace(/[*`]/g, ""), 120) || "Untitled", level: h[1]!.length }; }
      else if (size > 2 * PIECE || now.length >= LINES || (size > PIECE / 2 && !raw.trim())) {
        flush();
        // A table goes on under its own column names.
        if (raw.includes("|") && table.length === 2 && /^[\s|:-]+$/.test(table[1]!)) table.forEach(put);
      }
      table = !raw.includes("|") ? [] : table.length < 2 ? [...table, raw] : table;
      put(raw);
    }
  }
  flush();
  return out;
}
/** A line can be the whole file. */
function cutLine(s: string): string[] {
  if (s.length <= PIECE) return [s];
  const out: string[] = [];
  for (let at = 0; at < s.length;) { const x = cutAt(s.slice(at, at + PIECE + 1), PIECE); out.push(x); at += x.length; }
  return out;
}

/** The same piece without a renderer: headings, code and words. */
export type Bit = { k: "h" | "code" | "text"; text: string };
export function plainBits(piece: string): Bit[] {
  const out: Bit[] = [], lines = piece.split("\n");
  let words: string[] = [];
  const end = () => { const t = words.join("\n").trim(); if (t) out.push({ k: "text", text: t }); words = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!, m = FENCE.exec(l), mark = m?.[1] ?? m?.[2], h = HEAD.exec(l);
    if (mark) {
      end();
      const code: string[] = [];
      while (++i < lines.length && !ends(lines[i]!, mark)) code.push(lines[i]!);
      out.push({ k: "code", text: code.join("\n") });
    } else if (h) { end(); out.push({ k: "h", text: h[2]!.replace(/\s+#+\s*$/, "") }); } else words.push(l);
  }
  end();
  return out;
}
