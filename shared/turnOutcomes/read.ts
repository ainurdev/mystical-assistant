/**
 * How a turn ended, from what the app has of it anyway: the turn's row and its events. No request,
 * no clock, nothing stored.
 *
 * A desktop works out why a turn failed on every read (bridge/outcomes.py at 89bc66d1) and sends it with
 * the row: `outcome: {code, label, detail}`. Only its code is taken. `detail` can be the exception's own
 * text, with a path or a command in it, so no word of it, of `label` or of an error event leaves this file.
 *
 * Three things a reader of the row would get wrong:
 * - A stop isn't a failure there. The row says "done", with no outcome, and a `stopped` event is the record.
 * - A failed turn can hold a whole answer (`delivered`). Asking for it again would do the work twice.
 * - A phone at "run" gets no row, and a desktop from before outcomes.py sends no reason. Then the form of
 *   the error is all there is, and what is made of it is a guess and called one.
 */
import type { RunEvent, Turn } from "../node/index.ts";

/** The desktop's own codes. */
export const CODES = ["delivered", "interrupted", "timeout", "restarted", "agent_login", "auth", "limit", "credits", "overloaded",
  "context", "outdated", "stopped", "empty", "silent", "crashed", "failed"] as const;
export type Code = (typeof CODES)[number];
/**
 * newer: the desktop gave a reason this app has no words for. mixed: its row says that the turn finished and that
 * it failed. unsaid: it failed, and nothing here tells why. unseen: it is over, and no end is on record.
 */
export type Cause = Code | "newer" | "mixed" | "unsaid" | "unseen";

export interface TurnEnding {
  turn: string;
  cause: Cause;
  /** said: the desktop named it. recorded: an event did. guessed: from the form of the error. none: the cause isn't known. */
  basis: "said" | "recorded" | "guessed" | "none";
  /** The turn isn't over: its answer failed, and background work keeps it open. */
  open: boolean;
  /** It failed, and a stop is on record as well. */
  stopped: boolean;
  /** How many background commands have no end on record. */
  background: number;
  /** A question or an approval was never answered. */
  asked: boolean;
  /** Whose login it is about, for `agent_login`: "codex". */
  agent: string | null;
  /** Another agent than Claude ran it: a desktop never goes on with those by itself, except after a sign-in. */
  other: boolean;
  /** What came after it in the chat. carried: Mystical went on with it. */
  after: "nothing" | "carried" | "turn";
}

/** A turn's row. The last two are sent today and missing from shared/node's `Turn`; another machine's words, so nothing is assumed of them. */
export type EndedTurn = Pick<Turn, "id" | "status"> & { runtime?: unknown; outcome?: unknown };
export interface EndingOptions {
  /** live: it goes on, or nobody knows. lingering: answered, and only background work keeps it open. over: it ended. */
  state: "live" | "lingering" | "over";
  /** phone: the row was made here, as at "run", so its status says nothing. */
  row: "desktop" | "phone";
  /** The turn after it, if there is one. */
  next?: { prompt?: unknown; sent_by?: unknown } | null;
}

type Fields = Record<string, unknown>;
const fields = (x: unknown): Fields => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Fields) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");

const AGENT = /^[a-z]{1,20}/;
/** limits.py and outcomes.py, in their order. contract/turnOutcomes holds these to that code. */
const FORMS: readonly [Code, RegExp][] = [
  ["timeout", /killed as hung|Timed out after/],
  ["agent_login", / needs a login\./],
  ["auth", /failed to authenticate|oauth (?:session|token) (?:expired|revoked)|invalid api key|authentication[ _]error|please run \/login|not found on PATH/i],
  ["credits", /usage credits required|requires? usage credits|out of extra usage|out of credits/i],
  ["limit", /usage limit reached|you've (?:hit|reached) your (?:usage|session|weekly|opus|sonnet|fable[\w .]*?|org's monthly usage) limit/i],
  ["overloaded", /api error:\s*(?:5\d\d|server error)|internal server error|\boverloaded\b|temporarily limiting requests/i],
  ["outdated", /does not support this model/],
  ["context", /prompt is too long|input length and .{0,40}exceed context limit|context (?:window|length) exceeded/i],
];
function formOf(words: string, other: boolean, refused: "limit" | "credits" | null): Code | null {
  for (const [code, form] of FORMS) {
    if (code === "agent_login" && !other) continue;
    if (code === "credits" && refused === "credits") return code;
    if (code === "limit" && /not your usage limit/i.test(words)) continue;
    if (form.test(words)) return code;
  }
  return refused;
}

/** What the events say. A good answer takes back what failed before it in the same turn. */
function scan(events: readonly unknown[]) {
  let said = "", bad: { words: string; answer: boolean } | null = null, refused: "limit" | "credits" | null = null, stopped = false, ended = false;
  const asks = new Set<string>(), runs = new Set<string>();
  for (const raw of events) {
    const e = fields(raw), id = str(e.id), ask = str(e.request_id);
    switch (e.type) {
      case "text": said = str(e.text).trim() || said; break;
      case "result": {
        const words = str(e.result).trim();
        ended = true;
        // The answer comes a second time as the result. Said once already, it isn't the error's own text.
        // A long one is an answer that may only speak of an error (outcomes._error_shaped).
        const form = words.length > 300 ? "" : words;
        bad = e.is_error === true ? { words: form, answer: !!words && words === said && !(form && formOf(form, false, null)) } : null;
        if (!bad) refused = null;
        break;
      }
      case "error": bad = { words: str(e.message), answer: false }; break;
      case "stopped": stopped = true; break;
      case "ratelimit": refused = e.error_code === "credits_required" ? "credits" : "limit"; break;
      case "permission": case "question": case "secret_request": if (ask) asks.add(ask); break;
      case "permission_resolved": case "question_answered": case "secret_answered": asks.delete(ask); break;
      case "background": if (id) runs.add(id); break;
      case "background_done": runs.delete(id); break;
    }
  }
  return { bad, refused, stopped, ended, asked: asks.size > 0, background: runs.size };
}

/** Null: it goes on, it ended well, or the desktop's word on it is still to come. */
export function endingOf(turn: EndedTurn, events: readonly RunEvent[], o: EndingOptions): TurnEnding | null {
  if (o.state === "live") return null;
  const seen = scan(events), other = str(turn.runtime).startsWith("acp:"), row = fields(turn.outcome), code = str(row.code);
  const end = (cause: Cause, basis: TurnEnding["basis"]): TurnEnding => ({
    turn: turn.id, cause, basis, open: o.state === "lingering", stopped: seen.stopped && cause !== "stopped", background: seen.background, asked: seen.asked && o.state === "over",
    agent: cause === "agent_login" ? (AGENT.exec(str(row.agent)) ?? AGENT.exec(other ? str(turn.runtime).slice(4) : ""))?.[0] ?? null : null,
    other: other || cause === "agent_login", after: !o.next ? "nothing" : o.next.sent_by === "mystical:resume" || (!o.next.sent_by && str(o.next.prompt).startsWith("⏮ ")) ? "carried" : "turn",
  });
  const guess = (): TurnEnding => {
    const { bad } = seen;
    if (bad?.answer) return end("delivered", "recorded");
    if (!bad && seen.stopped) return end("stopped", "recorded");
    const form = bad && formOf(bad.words, other || turn.runtime === undefined, seen.refused);
    return form ? end(form, "guessed") : end("unsaid", "none");
  };
  if (o.state === "lingering") return seen.bad ? guess() : null;
  if (o.row === "phone") return seen.bad || seen.stopped ? guess() : seen.ended ? null : end("unseen", "none");
  switch (turn.status) {
    case "running": return null;                       // its row is read again once it ends
    case "done": return code ? end("mixed", "none") : seen.stopped ? end("stopped", "recorded") : null;
    case "error": return !code ? guess() : (CODES as readonly string[]).includes(code) ? end(code as Code, "said") : end("newer", "none");
    default: return end("unseen", "none");             // a word a newer desktop has for a row
  }
}
