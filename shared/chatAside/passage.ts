/**
 * An exact passage of an answer, without the phone's own text selection.
 *
 * React Native tells no app what is selected in a <Text selectable>, and reading it by way of the clipboard is out of the
 * question. So a person picks a part of the answer (a paragraph, a list item, a code block), then its first and last
 * word, and can move either edge by a word or by a single letter.
 *
 * Offsets are UTF-16, as JavaScript's. Edges only ever stand between whole letters as a person sees them, and never
 * on a space, so what is shown is what is sent: the desktop strips both ends (bridge/chat_aside.py) and finds nothing
 * to strip. It counts code points, and so does `lengthOf`.
 *
 * The text is what the screen draws: the words of a link and not its address, no Markdown signs. Pure.
 */

/** As shared/sessions' Block, by shape. */
export interface BlockLike { t: string; text?: string; spans?: readonly { text: string }[] }

export interface Part { readonly kind: "text" | "code"; readonly text: string }
export interface Range { readonly start: number; readonly end: number }
export type Edge = "start" | "end";
export type By = "word" | "letter";

/** chat_aside.py MAX_TEXT and MAX_CONTEXT. The context of an explanation may be 4000 there; a part is never longer than this. */
export const MOST = 2000, MOST_AROUND = 600;
export const lengthOf = (s: string): number => { let n = 0; for (const _ of s) n++; return n; };

/** A letter with all that belongs to it: accents, a joiner, an emoji's parts, a flag, a Korean syllable. Hermes has no Intl.Segmenter. */
const LETTER = /\r\n|\p{Regional_Indicator}{2}|[ᄀ-ᅟ]+[ᅠ-ᆧ]*[ᆨ-ᇿ]*|[^](?:[\p{M}‌‍\p{Emoji_Modifier}\u{E0020}-\u{E007F}]|(?<=‍)\p{Extended_Pictographic})*/gu;
/** Written without spaces between words: there each letter is a word of its own. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function lettersOf(text: string, from = 0): Range[] {
  return [...text.matchAll(LETTER)].map((m) => ({ start: from + m.index, end: from + m.index + m[0].length })).filter((r) => /\S/.test(text.slice(r.start - from, r.end - from)));
}
/** What a tap picks. */
export function wordsOf(text: string): Range[] {
  return [...text.matchAll(/\S+/g)].flatMap((m) => (DENSE.test(m[0]) ? lettersOf(m[0], m.index) : [{ start: m.index, end: m.index + m[0].length }]));
}

/** Pieces no longer than the desktop takes, cut at a line, else at a space, else between two letters. */
function split(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (lengthOf(rest) > MOST) {
    let end = 0, n = 0;
    for (const m of rest.matchAll(LETTER)) { n += lengthOf(m[0]); if (n > MOST) break; end = m.index + m[0].length; }
    // One "letter" longer than all that may be sent isn't a letter. It is cut where the limit falls.
    if (!end) end = [...rest].slice(0, MOST).join("").length;
    const head = rest.slice(0, end), line = head.lastIndexOf("\n"), space = head.search(/\s\S*$/);
    const cut = line > end / 2 ? line : space > end / 2 ? space : end;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\s*\n|^[ \t]+(?=\S)/, "");
  }
  return [...out, rest];
}

export function partsOf(blocks: readonly BlockLike[]): Part[] {
  return blocks.flatMap((b) => {
    const text = b.spans ? b.spans.map((s) => s.text).join("") : b.text ?? "", kind = b.t === "code" ? "code" as const : "text" as const;
    return split(text).filter((s) => /\S/.test(s)).map((s) => Object.freeze({ kind, text: s }));
  });
}

export const wholeOf = (text: string): Range | null => { const w = wordsOf(text), a = w[0], z = w.at(-1); return a && z ? { start: a.start, end: z.end } : null; };
export const spanning = (a: Range, b: Range): Range => ({ start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) });

/** The same range when that edge can't go further. */
export function move(text: string, r: Range, edge: Edge, by: By, to: -1 | 1): Range {
  const stops = by === "word" ? wordsOf(text) : lettersOf(text);
  const at = stops.map((s) => s[edge]).filter((x) => (to < 0 ? x < r[edge] : x > r[edge]) && (edge === "start" ? x < r.end : x > r.start));
  const next = to < 0 ? at.at(-1) : at[0];
  return next === undefined ? r : { ...r, [edge]: next };
}

/** Both edges stand where `wordsOf` or `move` can put them. */
export function isExact(text: string, r: Range): boolean {
  if (!Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0 || r.end > text.length || r.start >= r.end) return false;
  const l = lettersOf(text);
  return l.some((x) => x.start === r.start) && l.some((x) => x.end === r.end);
}

/** Half a character, or a control sign: the desktop can't hand such text to a program, and a screen can't show it. */
export const isOdd = (s: string): boolean => /[\p{Cs}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(s);
/** Signs that show nothing or turn the reading order, which a person should know of before they are sent. */
export const unseenIn = (s: string): number => [...s.matchAll(/[​‎‏‪-‮⁠-⁩﻿]/gu)].length;
/** Drawn as plain words whatever they hold: no turned order, no control signs. */
export const plain = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\p{Cs}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/gu, "");

const flat = (s: string): string => s.replace(/\s+/g, " ");
/**
 * What goes along so that the words can be understood: the part they stand in and nothing past it, or "" when that adds nothing.
 *
 * To translate, the desktop makes it one line and keeps the first 600 characters, which can leave out the very words
 * that are asked about. So it is cut to that here, round the passage, and a person sees exactly what is used.
 */
export function aroundOf(text: string, r: Range, action: "explain" | "translate"): string {
  const passage = text.slice(r.start, r.end);
  if (action === "explain") return text.trim() === passage || isOdd(text) ? "" : text.trim();
  const before = flat(text.slice(0, r.start)).trimStart(), after = flat(text.slice(r.end)).trimEnd(), mid = flat(passage), room = MOST_AROUND - lengthOf(mid);
  if ((!before && !after) || room <= 0 || isOdd(text)) return "";
  const b = lengthOf(before), a = lengthOf(after), left = Math.min(b, Math.max(Math.floor(room / 2), room - a)), right = Math.min(a, room - left);
  const tail = left < b ? [...before].slice(b - left).join("").replace(/^\S*\s/, "") : before;
  const head = right < a ? [...after].slice(0, right).join("").replace(/\s\S*$/, "") : after;
  const all = (tail + mid + head).trim();
  return all === mid || isOdd(all) ? "" : all;
}
