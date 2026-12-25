/**
 * The files an agent's answer names, read from the blocks its Markdown is drawn from.
 *
 * The dashboard guesses loosely (lib/refs.ts), because it then asks the desktop which guesses are
 * files (`POST chat/file-refs`) and links only those. The phone asks nothing before a press, so it
 * reads strictly: a whole word with a file ending, or none at all. Part of a longer word is never
 * taken for a path, since that would name another file than the one written.
 *
 *  - Only paragraphs and list items. Fenced code, tables, headings and quotes, which can hold somebody
 *    else's text, stay as they are, and so do links, pictures and HTML.
 *  - Inline code by default. Plain words only with `prose`: on a desktop those are Experimental.
 *  - A path that can't be opened keeps its place in the list with the reason (`stop`). It is never repaired.
 *
 * Pure: it asks nobody, stores nothing and logs nothing. What it finds is only ever words to be
 * looked at. Which checkout they mean is for look.ts and a person.
 */

/** As shared/sessions' Block and Span. Named here by shape, so that this folder needs no other. */
export interface SpanLike { t: string; text: string }
export interface BlockLike { t: string; spans?: readonly SpanLike[] }

export type Stop =
  | "climbs"  // ".." leaves a folder
  | "home"    // "~" is a folder of whoever reads it
  | "git"     // git's own files
  | "odd";    // "a//b", "a/./b": not one way to write a path
export interface Mention {
  /** As written, without the line. A leading "./" is gone. */
  readonly path: string;
  /** From 1. Of "a.ts:12-20" and "a.ts:12:5" the 12. */
  readonly line: number | null;
  /** It names no folder. */
  readonly bare: boolean;
  readonly stop: Stop | null;
}

/** lib/refs.ts EXT at 89bc66d1. */
const EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|sql|css|scss|html|json|jsonc|ya?ml|toml|ini|cfg|env|md|mdx|txt|lock|svg|vue|svelte|astro|proto|graphql|gradle|png|jpe?g|gif|webp|avif|bmp|pdf|csv|tsv|log|xml|docx?|xlsx?|pptx?|zip|tar|gz|mp4|mov|webm|mp3|wav)$/i;
const WRITTEN = /^([\w.@/+~-]+)(?::(\d{1,7})(?:[-:]\d{1,7})?)?$/;
/** Code and names that only look like a file. */
const NO_FILE = /^(?:console\.log|process\.env|import\.meta\.env|(?:node|next|nuxt|vue|three|express|d3)\.js)$/i;
/** An address without its scheme. */
const HOST = /^(?:www\.|[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|ai)\/)/i;
const LONGEST = 500;
/** Of one answer. */
export const MOST_MENTIONS = 20;

/** One whole word as a path, or null when it is none. */
export function readMention(word: string): Mention | null {
  const m = word.length <= LONGEST ? WRITTEN.exec(word) : null, written = m?.[1] ?? "", line = m?.[2] === undefined ? null : Number(m[2]);
  if (!m || line === 0 || !EXT.test(written) || !/[a-z]/i.test(written) || written.startsWith("-")) return null;
  const bare = !written.includes("/");
  if (bare ? written.includes("@") || NO_FILE.test(written) : HOST.test(written)) return null;
  const path = written.startsWith("./") ? written.slice(2) : written, parts = (path.startsWith("/") && path === written ? path.slice(1) : path).split("/");
  const stop: Stop | null = path.startsWith("~") ? "home" : parts.includes("..") ? "climbs" : parts.some((p) => p === "" || p === ".") ? "odd" : parts.some((p) => p.toLowerCase() === ".git") ? "git" : null;
  return { path, line, bare, stop };
}

/** What may stand right before and after a path without being part of it. */
const BEFORE = /(?:^|[\s("'“‘[{<])$/, AFTER = /^(?:$|[\s)"'”’\]}>.,;!?…]|:(?!\d))/;
/** Links and pictures this Markdown leaves as written, and HTML. */
const LEAVE = /!?\[[^\]\n]*\]\([^)\n]*\)|<[^<>\n]*[\s/=][^<>\n]*>/g;

/** Every file named, once each, in the order it is written. */
export function mentionsIn(blocks: readonly BlockLike[], { prose = false }: { prose?: boolean } = {}): Mention[] {
  const out = new Map<string, Mention>();
  for (const b of blocks) {
    if ((b.t !== "p" && b.t !== "li") || !b.spans) continue;
    const whole = b.spans.map((s) => s.text).join(""), left = [...whole.matchAll(LEAVE)].map((m) => [m.index, m.index + m[0].length] as const);
    const take = (word: string, start: number) => {
      const end = start + word.length;
      if (!BEFORE.test(whole.slice(Math.max(0, start - 1), start)) || !AFTER.test(whole.slice(end, end + 2)) || left.some(([a, z]) => start < z && end > a)) return;
      const m = readMention(word), key = m && `${m.path}\n${m.line}`;
      if (m && key && !out.has(key) && out.size < MOST_MENTIONS) out.set(key, m);
    };
    let at = 0;
    for (const s of b.spans) {
      if (s.t === "code") take(s.text.trim(), at + s.text.length - s.text.trimStart().length);
      else if (prose && s.t !== "link") {
        for (const w of s.text.matchAll(/\S+/g)) {
          const head = /^["'“‘([{<]*/.exec(w[0])![0].length, word = w[0].slice(head).replace(/[)"'”’\]}>.,;:!?…]+$/, "");
          // A name alone in plain words is more often a product or a domain than a file.
          if (word.includes("/")) take(word, at + w.index + head);
        }
      }
      at += s.text.length;
    }
  }
  return [...out.values()];
}

export const written = (m: Pick<Mention, "path" | "line">): string => (m.line === null ? m.path : `${m.path}:${m.line}`);
