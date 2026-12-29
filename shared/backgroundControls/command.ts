/**
 * The background commands of one turn, read from that turn's own list on the desktop.
 *
 * They aren't cards: `pending` never holds one. `background` starts a command, `background_set` sets its
 * notice, or the turn's wait, and `background_done` ends it (runner.py _note_background, _drop_background).
 * The desktop goes by the task id alone. An id can come back in the same turn, so this app goes by the
 * place in the list and by what was started too.
 *
 * Nothing here keeps the command line or the agent's words for it. They are only compared, as a short
 * print: also plain words can be private. A person tells commands apart by kind and number, as #89's rows do.
 */
import type { RunEvent } from "../node/index.ts";

/** One background command and where it was seen. Holds no words of it, so it can be a key or be logged. */
export interface CommandRef {
  readonly nodeId: string;
  readonly project: string;
  readonly chatId: string;
  readonly jobId: string;
  /** Its place in the turn's list. */
  readonly place: number;
  readonly taskId: string;
  readonly print: string;
}
export type End = "finished" | "failed" | "stopped" | "message" | "expired" | "unknown";
export interface Command {
  place: number;
  taskId: string;
  print: string;
  kind: "command" | "monitor";
  /** It is the nth one of its turn, commands and monitors together. #89's rows count the same. */
  n: number;
  /** "replaced": its id was given to a newer one, so nothing said about the id is about this one. */
  state: "running" | "ended" | "replaced";
  end: End | null;
  /** The agent gets a message if the wait runs out. */
  notice: boolean;
}
export interface Commands {
  list: Command[];
  /** How long the turn waits in silence once the agent has answered. */
  waitMin: number;
}

/** runner.BG_WAIT_CAP. An agent can only ask for less. */
export const WAIT_S = 7200;
const ENDS: Readonly<Record<string, End>> = { completed: "finished", failed: "failed", stopped: "stopped", killed: "stopped", replaced: "message", expired: "expired" };

const str = (x: unknown): string => (typeof x === "string" ? x : "");
/** What `bg:<id>` can carry unchanged: the route trims, and this app sends no other sign. */
const isTask = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(x);

/** Two 32-bit sums: enough to tell two commands apart, and nobody reads a command back out of it. */
function sum(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(b >>> 0).toString(16).padStart(8, "0")}${(a >>> 0).toString(16).padStart(8, "0")}`;
}
const printOf = (e: RunEvent): string => { const x = e as Record<string, unknown>; return sum(JSON.stringify([str(x.kind), str(x.text), str(x.command)])); };
/** The same event for a row of the chat: which command it is, and neither its line nor the agent's words. `refOf` takes it as it takes the event. */
export const bareCommand = (e: RunEvent): RunEvent => { const x = e as Record<string, unknown>; return { type: x.type, id: x.id, state: x.state, kind: x.kind, print: printOf(e) } as unknown as RunEvent; };

export function commandsOf(events: readonly RunEvent[]): Commands {
  const list: Command[] = [], open = new Map<string, Command>();
  let wait = WAIT_S;
  events.forEach((raw, place) => {
    if (typeof raw !== "object" || raw === null) return;
    const e = raw as Record<string, unknown>;
    if (e.type === "background" && isTask(e.id)) {
      const before = open.get(e.id);
      if (before) before.state = "replaced";
      const one: Command = { place, taskId: e.id, print: printOf(raw), kind: e.kind === "monitor" ? "monitor" : "command", n: list.length + 1, state: "running", end: null, notice: false };
      list.push(one);
      open.set(e.id, one);
    } else if (e.type === "background_done" && isTask(e.id)) {
      const one = open.get(e.id), how = str(e.state);
      if (one) { one.state = "ended"; one.end = Object.hasOwn(ENDS, how) ? ENDS[how]! : "unknown"; open.delete(e.id); }
    } else if (e.type === "background_set") {
      if (typeof e.cap === "number" && e.cap > 0) wait = Math.min(WAIT_S, e.cap);
      const one = isTask(e.id) ? open.get(e.id) : undefined;
      if (one && typeof e.notify === "boolean") one.notice = e.notify;
    }
  });
  return { list, waitMin: Math.max(1, Math.round(wait / 60)) };
}

/**
 * The command a row of the chat is about. `key` is the row's own, "<turn>:<place>", as #66 and #89 make
 * them; `event` is the very `background` event that row came from. It goes by those ids alone: no title or
 * text of a row is looked at, and `print` can only make a review refuse, never find a command. Null when
 * the two don't fit together.
 */
export function refOf(at: { nodeId: string; project: string; chatId: string }, row: { key: string; turn: string }, event: RunEvent): CommandRef | null {
  const place = /^\d{1,9}$/.exec(row.key.slice(row.turn.length + 1))?.[0], id = (event as Record<string, unknown>).id;
  if (event.type !== "background" || !isTask(id) || place === undefined || row.key !== `${row.turn}:${place}`) return null;
  const x = event as Record<string, unknown>, bare = typeof x.print === "string" && !("text" in x) && !("command" in x);
  return { nodeId: at.nodeId, project: at.project, chatId: at.chatId, jobId: row.turn, place: Number(place), taskId: id, print: bare ? x.print as string : printOf(event) };
}
