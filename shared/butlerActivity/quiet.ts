/**
 * The Butler's quiet check-ins, by the desktop's own rule (dashboard lib/butler.ts hideQuiet and
 * bridge/butler_quiet.py at 89bc66d1).
 *
 * When a task moves, the bridge gives the Butler a turn nobody asked for. With nothing to tell, the
 * model ends it in a marker: a word between it and the bridge, never for a person. So the marker is
 * taken out, and a turn that held nothing else isn't drawn. Anything else in it keeps it on screen, a
 * card about an agent and an event this app has never heard of included. The desktop still has it all.
 */
import type { RunEvent, Turn } from "../node/index.ts";

const FOLLOW = "mystical:butler-follow", MARKER = "[butler:quiet]";
const HEAD = /^\s*\[butler:quiet\][ \t]*(?:\r?\n|$)/, TAIL = /(?:^|\n)[ \t]*\[butler:quiet\]\s*$/;
/** What a check-in did rather than said. */
const MACHINERY = new Set(["tool", "tool_done", "thinking", "log", "background", "background_done", "background_set",
  "permission_resolved", "question_answered", "secret_answered", "retry", "ratelimit", "resume", "rule", "computer_state", "browser_mode"]);

type Asked = Pick<Turn, "id" | "prompt" | "sent_by">;

/** The turns that may use the marker: check-ins, and those that carried one on after a restart, a limit
 *  or an error. All of the chat's turns, oldest first. Anywhere else the marker is ordinary text. */
export function checkIns(turns: readonly Asked[]): ReadonlySet<string> {
  const out = new Set<string>();
  let on = false;
  for (const t of turns) {
    on = t.sent_by === FOLLOW || (on && (!t.sent_by || t.sent_by === "mystical:resume") && t.prompt.startsWith("⏮"));
    if (on) out.add(t.id);
  }
  return out;
}

/**
 * The check-ins themselves, whose prompt is never drawn (dashboard Transcript.tsx at cc07d702). The bridge writes it
 * for the model: each task's brief again, what to do with it, and the marker to end with. What the turn then says and
 * does stays. Told by the desktop's record of who sent it, never by the words: a person can write or paste the same.
 */
export const unasked = (turns: readonly Pick<Turn, "id" | "sent_by">[]): ReadonlySet<string> => new Set(turns.filter((t) => t.sent_by === FOLLOW).map((t) => t.id));

/** Only on the first or the last line by itself. Quoted or in a sentence it stays. */
function withoutMarker(text: string): string {
  if (!text.includes(MARKER)) return text;
  const out = text.replace(TAIL, "").replace(HEAD, "");
  return out === text ? text : out.trim();
}
const wordsOf = (e: RunEvent): string => {
  const v = e.type === "text" ? (e as { text?: unknown }).text : e.type === "result" ? (e as { result?: unknown }).result : "";
  return typeof v === "string" ? v : "";
};
const failed = (e: RunEvent): boolean => !!(e as { is_error?: unknown }).is_error;

export interface Hushed {
  /** Draw nothing of this turn, its prompt included. */
  quiet: boolean;
  /** The same list with every event in its place, so keys and jumps hold. A marker's own event has no words left, which the fold passes over. */
  events: readonly RunEvent[];
}
/** For a turn that `checkIns` names. While it runs, or when it didn't end well, it is never quiet. */
export function hush(turn: Pick<Turn, "status" | "sent_by">, events: readonly RunEvent[]): Hushed {
  if (!events.some((e) => wordsOf(e).includes(MARKER))) return { quiet: false, events };
  const quiet = turn.sent_by === FOLLOW && turn.status === "done"
    && events.every((e) => (e.type === "text" || e.type === "result" ? !failed(e) && !withoutMarker(wordsOf(e)).trim() : MACHINERY.has(e.type)));
  return { quiet, events: events.map((e) => {
    const said = wordsOf(e), rest = failed(e) ? said : withoutMarker(said);
    return rest === said ? e : { ...e, [e.type]: rest };
  }) };
}
