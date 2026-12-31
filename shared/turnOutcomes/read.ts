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
 * - A failed turn can hold a whole answer (`delivered`). Asking for it again would do the work twice. But the
 *   desktop gives that code to every result it has no pattern for, an unknown exception too, and the program says its
 *   errors as the agent's messages as well. So only a result the desktop marked as good is an answer here.
 * - A phone at "run" gets no row, and a desktop from before outcomes.py sends no reason. Then the form of
 *   the error is all there is, and what is made of it is a guess and called one.
 */
import type { RunEvent, Turn } from "../node/index.ts";

/** The desktop's own codes. */
export const CODES = ["delivered", "interrupted", "timeout", "restarted", "agent_login", "auth", "limit", "credits", "overloaded",
  "connection", "context", "outdated", "stopped", "empty", "silent", "crashed", "failed"] as const;
export type Code = (typeof CODES)[number];
/**
 * newer: the desktop gave a reason this app has no words for. mixed: its row says that the turn finished and that
 * it failed. held: what a paired device's message had set going wasn't carried on (bridge/run_target.py, Kept). unsaid: it failed, and nothing here tells why. unseen: it is over, and no end is on record.
 */
export type Cause = Code | "held" | "newer" | "mixed" | "unsaid" | "unseen";

export interface TurnEnding {
  turn: string;
  cause: Cause;
  /** said: the desktop named it. recorded: an event did. guessed: from the form of the error. none: the cause isn't known. */
  basis: "said" | "recorded" | "guessed" | "none";
  /** The desktop marked the turn's last result as good, so its answer can be read above. For `delivered`: false is its word against a result marked as failed. */
  answer: boolean;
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

/** The desktop's own sentence, in front of why. The machine a message was passed on to leaves that out, and gives this one why alone (bridge/run_target.py, Kept.check). */
const HELD = /^(?:Not carried on by itself:|The message came through another machine, and only that one knows if its device may still ask\.$)/;
const AGENT = /^(?:codex|kimi)(?![a-z])/;
/** How a program's error begins when it takes the place of an answer (outcomes._ERROR_HEAD). Of any length: past 300 characters the desktop takes it for an answer. */
const HEAD = /^(?:API Error\b|Failed to authenticate|❌|⏱)/;
/** limits.py and outcomes.py, in their order. contract/turnOutcomes holds these to that code. */
const FORMS: readonly [Code, RegExp][] = [
  ["timeout", /killed as hung|Timed out after/],
  ["agent_login", / needs a login\./],
  ["auth", /failed to authenticate|oauth (?:session|token) (?:expired|revoked)|invalid api key|authentication[ _]error|please run \/login|not found on PATH/i],
  ["credits", /usage credits required|requires? usage credits|out of extra usage|out of credits/i],
  ["limit", /usage limit reached|you've (?:hit|reached) your (?:usage|session|weekly|opus|sonnet|fable[\w .]*?|org's monthly usage) limit/i],
  ["overloaded", /api error:\s*(?:5\d\d|server error)|internal server error|\boverloaded\b|temporarily limiting requests/i],
  ["connection", /api error:\s*(?:can't reach the api server|no internet route|no response from api|request timed out|connection (?:error|refused|dropped|lost|closed)|unable to connect to api(?!:)|the response stopped arriving|part of the response never arrived|your computer went to sleep)/i],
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

/** outcomes._error_shaped, and any error that names itself at the start. */
const isShaped = (words: string): boolean => HEAD.test(words) || (words.length <= 300 && formOf(words, true, null) !== null);
/**
 * A desktop sends a reason with status "error" only, and always as an object with a code. A row that is well has none, or null
 * (store.transcript, store.last_turn). So whatever else stands there, "" and false too, takes proof away and never gives any.
 */
const hasReason = (turn: EndedTurn): boolean => turn.outcome !== undefined && turn.outcome !== null;
const codeOf = (turn: EndedTurn): string => str(fields(turn.outcome).code).trim();
/** The row says that it failed, or gives a reason for failing beside another status. */
const hasFailed = (turn: EndedTurn): boolean => turn.status === "error" || hasReason(turn);
/** The row speaks against itself, or its reason can't be read. Then no mark of a result is believed. */
const isAtOdds = (turn: EndedTurn): boolean => hasReason(turn) && (turn.status !== "error" || !codeOf(turn));
/** The row says that it finished, and nothing on it speaks against that. Its events have to say the same: `answersIn` of shared/fileReferences. */
export const endedWell = (turn: { status?: unknown; outcome?: unknown }): boolean => turn.status === "done" && !hasReason(turn as EndedTurn);
/** Older desktops kept a failing result without its mark, so on a failed row a missing mark isn't a good sign. */
const isFailing = (e: Fields, failedRow: boolean, atOdds: boolean): boolean => !!e.is_error || atOdds || (failedRow && (e.is_error !== false || isShaped(str(e.result).trim())));

/** What the events say. A good answer takes back what failed before it in the same turn. */
function scan(events: readonly unknown[], failedRow: boolean, atOdds: boolean) {
  let answer = false, bad: { words: string } | null = null, refused: "limit" | "credits" | null = null, stopped = false, ended = false;
  const asks = new Set<string>(), runs = new Set<string>();
  for (const raw of events) {
    const e = fields(raw), id = str(e.id), ask = str(e.request_id);
    switch (e.type) {
      case "result": {
        const words = str(e.result).trim();
        ended = true;
        const failing = isFailing(e, failedRow, atOdds);
        answer = !failing && !!words;
        // A long one may only speak of an error (outcomes._error_shaped).
        bad = failing ? { words: words.length > 300 ? "" : words } : null;
        if (!bad || e.is_error === false) refused = null;
        break;
      }
      case "error": bad = { words: str(e.message) }; break;
      case "stopped": stopped = true; break;
      case "ratelimit": refused = e.error_code === "credits_required" ? "credits" : "limit"; break;
      case "permission": case "question": case "secret_request": if (ask) asks.add(ask); break;
      case "permission_resolved": case "question_answered": case "secret_answered": asks.delete(ask); break;
      case "background": if (id) runs.add(id); break;
      case "background_done": runs.delete(id); break;
    }
  }
  // A stopped turn says "good" of its result whatever happened.
  return { bad, answer: answer && !stopped, refused, stopped, ended, asked: asks.size > 0, background: runs.size };
}

/** Null: it goes on, it ended well, or the desktop's word on it is still to come. */
export function endingOf(turn: EndedTurn, events: readonly RunEvent[], o: EndingOptions): TurnEnding | null {
  if (o.state === "live") return null;
  const seen = scan(events, hasFailed(turn), isAtOdds(turn)), other = str(turn.runtime).startsWith("acp:"), row = fields(turn.outcome), code = codeOf(turn);
  const end = (cause: Cause, basis: TurnEnding["basis"]): TurnEnding => ({
    turn: turn.id, cause, basis, answer: seen.answer, open: o.state === "lingering", stopped: seen.stopped && cause !== "stopped", background: seen.background, asked: seen.asked && o.state === "over",
    agent: cause === "agent_login" ? (AGENT.exec(str(row.agent)) ?? AGENT.exec(other ? str(turn.runtime).slice(4) : ""))?.[0] ?? null : null,
    other: other || cause === "agent_login", after: !o.next ? "nothing" : o.next.sent_by === "mystical:resume" || (!o.next.sent_by && str(o.next.prompt).startsWith("⏮ ")) ? "carried" : "turn",
  });
  const guess = (): TurnEnding => {
    const { bad } = seen;
    if (!bad && seen.stopped) return end("stopped", "recorded");
    if (!bad && seen.answer) return end("delivered", "recorded");   // a good answer, and the row failed afterwards
    const form = bad && formOf(bad.words, other || turn.runtime === undefined, seen.refused);
    return form ? end(form, "guessed") : end("unsaid", "none");
  };
  // Its row says "crashed", as for every message it has no pattern for. Nothing ran, so nothing crashed.
  if (o.state === "over" && turn.status !== "done" && !seen.answer && seen.bad && HELD.test(seen.bad.words)) return end("held", "recorded");
  if (o.state === "lingering") return seen.bad ? guess() : null;
  if (o.row === "phone") return seen.bad || seen.stopped ? guess() : seen.ended ? null : end("unseen", "none");
  switch (turn.status) {
    case "running": return null;                       // its row is read again once it ends
    case "done": return hasReason(turn) ? end("mixed", "none") : seen.stopped ? end("stopped", "recorded") : null;
    case "error": return !code ? guess() : (CODES as readonly string[]).includes(code) ? end(code as Code, "said") : end("newer", "none");
    default: return end("unseen", "none");             // a word a newer desktop has for a row
  }
}

const squash = (x: string): string => x.replace(/\s+/g, " ").trim();
/** The same words, or one inside the other, as an error that is once said with its kind in front. */
const overlap = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 12 && (a.includes(b) || b.includes(a)));

/** In place of a message whose words may be an error's own, where something has to stand. */
export const WITHHELD = "These words may be an error's own, so they aren't shown here. Read them in this chat on the desktop.";
/**
 * The events of a turn without the words of its failures, for everything that draws, copies, reads out or
 * looks through them. Same length and order, and the same object where nothing is taken out. `turn` is the
 * row as the desktop sent it. `endingOf` reads the events as they came, and keeps no word of them.
 *
 * An error has three ways in: its own event, the result, and a message, since the program also sends its errors as if
 * the agent had said them. A message goes when it has an error's form or shares its words with a failing result or an
 * error. That it was said is no proof of an answer: an error is said the same way. With other words and no known
 * form it can't be told from the agent's, and stays.
 *
 * `cut`: the page ends at a found message, so what came after isn't known. Then a message of a turn that hasn't
 * ended well stays only if the agent's work or a result follows it here.
 */
export function withoutFailures(turn: EndedTurn, events: readonly RunEvent[], o: { cut?: boolean } = {}): readonly RunEvent[] {
  const failed = hasFailed(turn), atOdds = isAtOdds(turn), code = codeOf(turn), named = failed && !!code && code !== "delivered";
  const failing: string[] = [];
  let stopped = false, last = -1;
  events.forEach((raw, i) => {
    const e = fields(raw), words = squash(str(e.type === "error" ? e.message : e.result));
    if (e.type === "stopped") stopped = true;
    if (e.type === "text" || e.type === "thinking" || e.type === "tool" || e.type === "result") last = i;
    if (words && (e.type === "error" || (e.type === "result" && isFailing(e, failed, atOdds)))) failing.push(words);
  });
  const isError = (words: string): boolean => failing.some((f) => overlap(f, squash(words))) || (HEAD.test(words) && (failed || turn.status !== "done"))
    || (named && words.length <= 300 && formOf(words, true, null) === code);
  let changed = false;
  const safe = events.map((raw, i): RunEvent => {
    const e = fields(raw), but = (x: Fields) => { changed = true; return { ...e, ...x } as RunEvent; };
    if (e.type === "error") return but({ message: WITHHELD });
    if (e.type === "retry" && !/^[a-z0-9_ ]{1,40}$/i.test(str(e.error))) return but({ error: "the request failed" });
    if (e.type === "text") {
      const words = str(e.text).trim(), open = !!o.cut && i === last && (failed || turn.status !== "done");
      if (words && (open || isError(words))) return but({ text: "" });
    }
    // `is_error` is set, so nobody takes what is left for an answer.
    if (e.type === "result" && (isFailing(e, failed, atOdds) || (failed && stopped))) return but({ result: "", is_error: true });
    return raw;
  });
  return changed ? safe : events;
}

/** In place of a search hit's words. */
export const UNPROVEN = "Found in an answer or in an error's own words. Open it to read more.";
/** The rows an app shows of one chat now, or null. shared/sessions' `Row` fits. */
export type Seen = (nodeId: string, chatId: string) => readonly { k: string; turn: string }[] | null | undefined;
/**
 * A search hit, made fit to draw, read out, copy and keep. The desktop also looks through failing results and
 * the errors among the messages, and a hit doesn't say how its turn ended. So the words of an answer stay only
 * if they stand in a message this phone shows already, in that very turn, chat and desktop, that is on record
 * as an answer (`answer: true` of a "text" row, shared/fileReferences). Else a fixed line stands there, and nothing
 * is read to find out. What people wrote stays.
 *
 * It takes words away and never gives any back: a hit that something before it withheld (`withheld`, `opens`) comes out as it
 * went in, and title and link are never touched. So it goes last, on what #102's `safeHit` returned.
 */
export function provenHit<H extends { nodeId: string; chatId: string; kind: string | null; snippet: string; message: { nodeId: string; chatId: string; turnId: string } | null }>(hit: H, seen?: Seen): H & { withheld: boolean } {
  const h = fields(hit);
  if (h.withheld || h.opens === false) return { ...hit, withheld: true };
  if (hit.kind === "prompt" || hit.kind === "steer") return { ...hit, withheld: false };
  const m = hit.message, words = squash(hit.snippet.trim().replace(/^…|…$/g, ""));
  const shown = !!m && !!words && m.nodeId === hit.nodeId && m.chatId === hit.chatId && (seen?.(hit.nodeId, hit.chatId) ?? []).some((raw) => {
    const row = fields(raw);
    return row.k === "text" && row.answer === true && row.turn === m.turnId && squash(str(row.text)).includes(words);
  });
  return shown ? { ...hit, withheld: false } : { ...hit, snippet: UNPROVEN, withheld: true };
}
