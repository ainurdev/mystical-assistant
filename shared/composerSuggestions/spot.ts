/**
 * What is being typed at the caret, and how a suggestion goes in its place.
 *
 * A suggestion replaces the word that ends at the caret and nothing else. With text selected, or with the
 * caret inside a word, there is nothing to offer: whichever half were kept, it would be a guess.
 */

/** The text field: its text and its selection as it last said them together. */
export interface Box { readonly text: string; readonly start: number; readonly end: number }
/** `word` starts at `from` and ends at the caret `to`. For a command it is without its slash, and `from` is the slash. */
export interface Spot { readonly k: "command" | "word"; readonly from: number; readonly to: number; readonly word: string; readonly text: string }

const MOST = 200;
/** Latin, Greek and Cyrillic letters and loose accents. Beside one the word is half of a longer one ("école"). */
const LETTER = /[\u00c0-\u02af\u0300-\u036f\u0370-\u052f]/;

export function readSpot({ text, start, end }: Box): Spot | null {
  if (start !== end || start < 1 || start > text.length) return null;
  const to = start, after = text.slice(to, to + 2);
  if (/^(?:[\w$~/-]|\.\w)/.test(after) || LETTER.test(after.charAt(0))) return null;
  // As the CLI reads one: only at the very start of a message. A second slash makes it a path.
  if (text.charAt(0) === "/" && to <= MOST) {
    const word = text.slice(1, to);
    if (!/[\s/]/.test(word)) return /^(?:\s|$)/.test(after) ? { k: "command", from: 0, to, word, text } : null;
  }
  const m = /[\w$.~/-]+$/.exec(text.slice(Math.max(0, to - MOST), to));
  if (!m || m[0].length >= MOST) return null;
  const word = m[0], from = to - word.length, before = text.charAt(from - 1);
  // "@" is a mention's or an address's, "://" a link's, and "\" somebody else's path.
  if (/[@:\\%]/.test(before) && (before !== ":" || word.startsWith("//"))) return null;
  if (LETTER.test(before) || word.startsWith("//")) return null;
  return { k: "word", from, to, word, text };
}

/** The same place in the same message. `longer`: `now` may have gone on with the same word. */
export function sameSpot(was: Spot, now: Spot, longer = false): boolean {
  if (was.k !== now.k || was.from !== now.from) return false;
  if (!longer) return was.text === now.text && was.to === now.to;
  return now.word.startsWith(was.word) && was.text.slice(0, was.from) === now.text.slice(0, now.from) && was.text.slice(was.to) === now.text.slice(now.to);
}

/** The message with `put` in place of the word, and where the caret goes. A command gets its space, once. */
export function insertAt(spot: Spot, put: string): { text: string; caret: number } {
  const head = spot.text.slice(0, spot.from) + put, tail = spot.text.slice(spot.to);
  if (spot.k === "word") return { text: head + tail, caret: head.length };
  return /^\s/.test(tail) ? { text: head + tail, caret: head.length + 1 } : { text: `${head} ${tail}`, caret: head.length + 1 };
}

/**
 * A typed path in the chat's own checkout: the folder to list, "" for its top, and the start of a name in it.
 * `head` is the folder as it was typed. "outside": from home, from the root or upwards. "odd": not a clear path.
 */
export function pathOf(word: string): { head: string; dir: string; stem: string } | "outside" | "odd" | null {
  const cut = word.lastIndexOf("/");
  if (cut < 0) return null;
  const head = word.slice(0, cut + 1), parts = head.replace(/^\.\//, "").split("/").slice(0, -1);
  if (/^[~/]/.test(word) || parts.includes("..")) return "outside";
  if (parts.some((p) => p === "" || p === "." || p.toLowerCase() === ".git")) return "odd";
  return { head, dir: parts.join("/"), stem: word.slice(cut + 1) };
}
