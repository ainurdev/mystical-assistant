/**
 * Which words of a chat are an agent's answer beyond doubt, and where they stand in the desktop's record.
 *
 * Only `text` events, and only of a turn whose row says "done" without a reason for failing (a desktop sends one with a
 * failed turn only, so any reason beside "done", a malformed one too, is a contradiction), whose every result says
 * `is_error: false`, and that holds no error and no stop. A flag that is missing proves nothing: desktops before
 * 9e6a2f92 kept a failed result without one, and a chat read from an editor's or a terminal's own record has no
 * result at all. The words of a `result`, a tool, a card, a prompt or a report are never an answer here.
 *
 * A program can also send its own error as if the agent had said it. `isErrorShaped` knows the usual forms and
 * errs on the side of not offering the text. One without a known form can't be told from the
 * agent's words (contract/turnOutcomes, Limits). In a turn that runs, failed, or whose end isn't known that is so for every
 * such error, so nothing of those turns counts.
 */

/** The turn, and the first and last number of its events as the desktop stored them. A Butler's card can join a turn long after it, so the last may stand past later turns. */
export interface Said { readonly turn: string; readonly from: number; readonly to: number }

/** As shared/node's Turn and StoredEvent, by shape: what a desktop sends, so nothing is assumed of a field. */
export interface TurnLike { id: string; status: unknown; outcome?: unknown }
export interface EventLike { type: string; seq?: unknown; turn_id?: unknown; at?: unknown; is_error?: unknown; text?: unknown; error?: unknown }

const isSeq = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** The usual forms of an error that a program says in the agent's place. */
const HEAD = /^\s*(?:API Error\b|Error:|Failed to authenticate|Traceback \(most recent|❌|⏱)/i;
const SHORT = /usage limit reached|you've (?:hit|reached) your [\w .']{1,40}limit|usage credits|out of (?:extra usage|credits)|please run \/login|invalid api key|authentication[ _]error|prompt is too long|internal server error|\boverloaded\b|claude exited|needs a login\./i;
export const isErrorShaped = (text: string): boolean => HEAD.test(text) || (text.trim().length <= 300 && SHORT.test(text));

const squash = (x: unknown): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "");
/** The same words, or one inside the other, as #104 compares them. */
const overlap = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 12 && (a.includes(b) || b.includes(a)));

/**
 * Where `text` was said as an answer, or null. Everything that is ever sent, the words around the passage included, comes
 * out of one `text` that passed here.
 *
 * `stored`: all the turn's events from the chat's page, not the running turn's own list, which has no numbers.
 */
export function saidIn(turn: TurnLike, stored: readonly EventLike[], text: string): Said | null {
  if (turn.status !== "done" || (turn.outcome !== undefined && turn.outcome !== null) || !text.trim() || isErrorShaped(text)) return null;
  const words = squash(text);
  let good = false, said = false, from = Infinity, to = -1;
  for (const e of stored) {
    if (e.turn_id !== turn.id || !isSeq(e.seq)) return null;
    if (e.type === "error" || e.type === "stopped") return null;
    if (e.type === "result") { if (e.is_error !== false) return null; good = true; }
    if (e.type === "text" && e.text === text) said = true;
    // A try that failed and was made again leaves no other trace in a turn that ended well.
    const trouble = e.type === "retry" ? squash(e.error) : e.type === "log" && e.error ? squash(e.text) : "";
    if (trouble && overlap(trouble, words)) return null;
    from = Math.min(from, e.seq);
    to = Math.max(to, e.seq);
  }
  return good && said ? { turn: turn.id, from, to } : null;
}
