/**
 * The code-like words a chat has already shown: `workrun.py`, `chat_plan`, `useRefSession`, `--no-ff`.
 *
 * The rules are the dashboard's (bridge/dashboard/web/src/lib/completewords.ts at 89bc66d1): plain English is
 * left out, since a list on every "the" is noise. Only the transcript's rows on this phone are read, so
 * nothing is asked and nothing is kept: a row's words go when the row does.
 *
 * A row counts only when it says whose words it holds. A row of the kind "text" can be an error's own words: a
 * desktop from before 9e6a2f92 stored a failed result without a flag. And a prompt without a sender can be a
 * report or a check's log that a machine sent. While a turn runs its last words are not on record as anything yet. So a row without a mark gives no words, and the list is shorter.
 */

/** A row of shared/sessions' transcript, with the marks that make its words usable. */
export interface WordRow {
  readonly k: string;
  readonly turn?: string;
  readonly text?: string;
  readonly tone?: string;
  /** Of a "text" row: said by the agent in a turn on record as not failed (`answersIn` of shared/fileReferences). */
  readonly answer?: boolean;
  /** Of a "text" row: the turn's own row says "done" and gives no reason for failing, not even one that can't be read. */
  readonly sound?: boolean;
  /** Of a "prompt" or an "added" row: the desktop's record names a person's surface as its sender. */
  readonly person?: boolean;
}

const MIN = 4, MOST_LONG = 80, MOST_WORDS = 3000, LAST_ROWS = 240, ROW_CHARS = 20_000;
const CODE = /(?<![\w$@/.-])(?:--?[a-z][\w-]{2,}|[A-Za-z_$][\w$]*(?:[./][\w$-]+)+|[A-Za-z][\w$]*_[\w$]+|[a-z][a-z0-9]*[A-Z][\w$]*|[A-Z][a-z0-9]+[A-Z][\w$]*|[a-z][a-z0-9]*(?:-[a-z0-9]+){2,})/g;
/** Controls and marks that turn text round or can't be seen. Written out: not every engine knows \p{C}. */
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
/** Text of a desktop that may be offered as it is written. */
export const plain = (s: unknown, most = 400): s is string => typeof s === "string" && s.length > 0 && s.length <= most && !UNSEEN.test(s);

/** Its words were said by a person or are the agent's answer, and the row says so itself. */
const proven = (r: WordRow): boolean => (r.k === "text" ? r.answer === true && r.sound === true : (r.k === "prompt" || r.k === "added") && r.person === true);
/** Its turn failed or was stopped (#104's "end" row), or an error stands in it. */
const broke = (r: WordRow): boolean => r.k === "end" || (r.k === "note" && r.tone === "bad");

const SPAN = /`([^`\n]+)`/g;
/** Pictures and links whole, bare addresses, tags: what they hold can be hidden, or is only read out. */
const APART = /!?\[[^\]\n]{0,300}\]\([^)\n]{0,2000}\)|[a-z][a-z0-9+.-]{1,20}:\/\/\S+|<[a-z!/][^>\n]{0,300}>?/gi;

/** Paragraphs, lists and headings, without code blocks, tables, quotes and HTML comments: those are commands, logs and other people's text. */
function* prose(text: string): Generator<string> {
  // From its start: cut anywhere else, nobody knows whether a code block is open.
  const cut = text.length > ROW_CHARS ? text.slice(0, text.lastIndexOf("\n", ROW_CHARS) + 1) : text;
  let fence = "", hidden = false;
  for (let line of cut.split(/\r\n?|\n/)) {
    if (fence) { if (line.trim().startsWith(fence)) fence = ""; continue; }
    if (hidden) { const end = line.indexOf("-->"); if (end < 0) continue; hidden = false; line = line.slice(end + 3); }
    // Also behind a quote's or a list's mark.
    fence = /^[\s>*+\d.)-]*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
    if (fence || /^\s*[|>]/.test(line)) continue;
    const at = line.indexOf("<!--");
    if (at >= 0) { hidden = !line.includes("-->", at); line = line.slice(0, at); }
    yield line;
  }
}

const read = new WeakMap<WordRow, readonly string[]>();
/** Newest first. */
function wordsOf(row: WordRow): readonly string[] {
  const have = read.get(row);
  if (have) return have;
  const out: string[] = [];
  for (const line of prose(row.text ?? "")) {
    // Code with a space in it is a command or a phrase. None of it is offered, not even its parts.
    const rest = line.replace(SPAN, (_all, code: string) => { const w = code.trim(); if (!/\s|:\/\//.test(w)) out.push(w); return " "; });
    for (const m of rest.replace(APART, " ").matchAll(CODE)) out.push(m[0].replace(/[.,:;)]+$/, ""));
  }
  const words = out.filter((w) => w.length >= MIN && w.length <= MOST_LONG && plain(w)).reverse();
  read.set(row, words);
  return words;
}

/** The newest turn, of shared/sessions' Snapshot. */
export interface WordTurn { readonly id: string | null; readonly state: string }

/** Each once, the newest first. A row that didn't change isn't read a second time. */
export function chatWords(rows: readonly WordRow[], turn: WordTurn): string[] {
  const seen = new Set<string>(), failed = new Set<string | undefined>();
  // Running, or in doubt: a good result so far says nothing about what the agent said after it.
  if (turn.state !== "ended" && turn.state !== "none") failed.add(turn.id ?? undefined).add(rows.at(-1)?.turn);
  for (const r of rows) if (broke(r)) failed.add(r.turn);
  for (let i = rows.length - 1; i >= Math.max(0, rows.length - LAST_ROWS); i--) {
    const row = rows[i]!;
    if (!proven(row) || (row.k === "text" && failed.has(row.turn))) continue;
    for (const w of wordsOf(row)) { seen.add(w); if (seen.size >= MOST_WORDS) return [...seen]; }
  }
  return [...seen];
}

/** Whether a word looks like code while it is typed: then the list comes at once, else after a rest. */
export const codeLike = (w: string): boolean => /[_/$.\d]|[a-z][A-Z]|^--/.test(w);
