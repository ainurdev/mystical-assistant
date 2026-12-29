/**
 * The device runs a chat asked for (TEAM-08), from the turns and events the app has already read for it.
 *
 * What a chat records, at 89bc66d1:
 * - The call. `RunOnDevice` is an event with a name and an end, and its answer isn't kept: "Sent to …"
 *   and "Name a task key" both end as done (bridge/transcript_jsonl.py tool_done). So a call that ended
 *   is "asked", never "sent", and there is no run id.
 * - The return. When a run ends, the bridge queues a turn itself, `sent_by: "mystical:device"`, whose
 *   first line it writes (bridge/device_ask.py _tell). The rest is another machine's report.
 * - Nothing in between: that a Mac took the run is told to Telegram only.
 * - Nothing at all for a run this chat called off itself.
 *
 * The first line has no id either, so a return is never matched to a call.
 */
import type { QueueItem, RunEvent, Turn } from "../node/index.ts";
import { fields, nameOf, num, str, type Fields } from "./text.ts";
import { ASK_CANCEL_TEXT, ASK_LIST_TEXT, ASK_TEXT, ASKED_TEXT, CANCEL_TEXT, LIST_TEXT, returnedText } from "./said.ts";

export const RUN_TOOL = "mcp__verify__RunOnDevice", CANCEL_TOOL = "mcp__verify__CancelDeviceRun", LIST_TOOL = "mcp__verify__ListDevices";
const TEXT: Record<string, string> = { [RUN_TOOL]: ASKED_TEXT, [CANCEL_TOOL]: CANCEL_TEXT, [LIST_TOOL]: LIST_TEXT };
const ASK: Record<string, string> = { [RUN_TOOL]: ASK_TEXT, [CANCEL_TOOL]: ASK_CANCEL_TEXT, [LIST_TOOL]: ASK_LIST_TEXT };
const BY = "mystical:device";

/**
 * Which of the three tools a name is, or null. Claude and Codex give the exact name. An ACP agent gives a
 * title of its own (bridge/acp.py), which can go on with the request, so only its start is read.
 */
export function deviceTool(name: unknown): string | null {
  const m = /^(?:.*verify[^A-Za-z0-9]{1,4})?(RunOnDevice|CancelDeviceRun|ListDevices)(?![A-Za-z0-9])/.exec(str(name));
  return m && `mcp__verify__${m[1]}`;
}

export type CallState = "going" | "answered" | "failed" | "no_answer";
export interface Returned {
  /** What Rivendell called it. "done": the run finished. It doesn't say that the app passed. Null: this app can't read the line. */
  end: "done" | "failed" | "cancelled" | null;
  /** The Mac, by the name its owner gave it. */
  device: string | null;
  minutes: number | null;
}
export type SentMark =
  | { k: "asked" | "cancel"; key: string; turn: string; at: number; state: CallState }
  /** `waits`: it is in the chat's queue, so its agent hasn't read it yet. `at`: when the chat got it, not when the run ended. */
  | ({ k: "returned"; key: string; turn: string | null; at: number; waits: boolean } & Returned);

export interface SentRuns {
  nodeId: string;
  chatId: string;
  /** Newest first. */
  marks: SentMark[];
  /** Earlier messages of the chat aren't loaded, so there may be more. */
  partial: boolean;
}

const HEAD = /^The device run you sent finished(?: on `([^`\n]*)`)?(?: \((\d{1,5})(?:\.\d+)? min\))?: (Done|Failed|Cancelled)\.$/;
export function readReturned(text: string): Returned {
  const m = HEAD.exec(text.split("\n", 1)[0] ?? "");
  if (!m) return { end: null, device: null, minutes: null };
  return { end: m[3]!.toLowerCase() as "done" | "failed" | "cancelled", device: nameOf(m[1]), minutes: m[2] === undefined ? null : Number(m[2]) };
}

/** Which events are one of these tools' calls, and which end belongs to which: by id, else to the newest open one, as the chat's own fold pairs them. */
function calls(events: readonly RunEvent[]): Map<number, { name: string; start: number }> {
  const of = new Map<number, { name: string; start: number }>(), open = new Map<string, { name: string; start: number }>();
  events.forEach((e, i) => {
    const f: Fields = fields(e), id = str(f.id);
    if (e.type === "tool") {
      const call = { name: deviceTool(f.name) ?? "", start: i };
      open.set(id || `#${i}`, call);
      if (Object.hasOwn(TEXT, call.name)) of.set(i, call);
    } else if (e.type === "tool_done") {
      const key = id && open.has(id) ? id : id ? undefined : [...open.keys()].at(-1);
      const call = key === undefined ? undefined : open.get(key);
      if (key !== undefined) open.delete(key);
      if (call && Object.hasOwn(TEXT, call.name)) of.set(i, call);
    }
  });
  return of;
}

export interface TurnRead {
  turn: Pick<Turn, "id" | "prompt" | "started" | "sent_by">;
  events: readonly RunEvent[];
  /** It may still go on. */
  live: boolean;
}
export function sentRuns(at: { nodeId: string; chatId: string }, turns: readonly TurnRead[], more: { queue?: readonly QueueItem[]; partial?: boolean } = {}): SentRuns {
  const marks: SentMark[] = [];
  for (const { turn, events, live } of turns) {
    if (turn.sent_by === BY) marks.push({ k: "returned", key: `${turn.id}:p`, turn: turn.id, at: turn.started, waits: false, ...readReturned(turn.prompt) });
    const of = calls(events), ended = new Map<number, CallState>();
    for (const [i, c] of of) if (i !== c.start) ended.set(c.start, fields(events[i]).is_error ? "failed" : "answered");
    events.forEach((e, i) => {
      const f: Fields = fields(e), when = num(f.at) ?? turn.started, key = `${turn.id}:${i}`, c = of.get(i);
      if (e.type === "steer" && f.sent_by === BY) marks.push({ k: "returned", key, turn: turn.id, at: when, waits: false, ...readReturned(str(f.text)) });
      else if (c?.start === i && c.name !== LIST_TOOL) marks.push({ k: c.name === RUN_TOOL ? "asked" : "cancel", key, turn: turn.id, at: when, state: ended.get(i) ?? (live ? "going" : "no_answer") });
    });
  }
  marks.reverse();
  const waiting = (more.queue ?? []).filter(isReturnedRow).map((q): SentMark => ({ k: "returned", key: `q:${q.id}`, turn: null, at: q.created, waits: true, ...readReturned(q.text) }));
  return { ...at, marks: [...waiting.reverse(), ...marks], partial: more.partial ?? false };
}

/** A queue row doesn't name its sender. `surface` is the bridge's own word, and its first line must be the bridge's too. */
const isReturnedRow = (q: QueueItem): boolean => q.status === "queued" && q.surface === "rivendell" && readReturned(q.text).end !== null;

/**
 * The turn and its events without what a device run was asked and what it wrote back: for the chat's
 * own fold, in place of the originals. What isn't about a device run stays the same object.
 * That goes for an approval's record too. Its ids, order and answer stay, so the fold still pairs them.
 * Never pass a waiting card here (`pending`, `Card`): it must show, and be compared by, all it asks for.
 * Use it after `joinLive`, which tells two events apart by the words this takes out.
 * What the agent says about a report in its own answer is the chat's, and stays.
 */
export function withoutRunDetails<T extends Pick<Turn, "prompt" | "sent_by" | "attachments">>(turn: T, events: readonly RunEvent[]): { turn: T; events: readonly RunEvent[] } {
  const of = calls(events);
  let changed = false;
  const safe = events.map((e, i): RunEvent => {
    const f: Fields = fields(e), c = of.get(i);
    const kept: Fields = { type: e.type };
    for (const k of ["id", "seq", "turn_id", "at"]) if (k in f) kept[k] = f[k];
    if (c) {
      changed = true;
      return c.start === i ? { ...kept, type: "tool", name: c.name, summary: TEXT[c.name]! } : { ...kept, type: "tool_done", ...(f.is_error ? { is_error: true } : {}), ...(num(f.ms) !== null ? { ms: f.ms } : {}) };
    }
    const asks = e.type === "permission" ? deviceTool(f.tool_name) : null;
    if (asks) {
      changed = true;
      return { ...kept, type: "permission", request_id: str(f.request_id), tool_name: asks, summary: ASK[asks]!, ...(typeof f.unclear === "boolean" ? { unclear: f.unclear } : {}) };
    }
    if (e.type === "steer" && f.sent_by === BY) { changed = true; return { ...kept, type: "steer", sent_by: BY, text: returnedText(readReturned(str(f.text))) }; }
    return e;
  });
  return {
    turn: turn.sent_by === BY ? { ...turn, prompt: returnedText(readReturned(turn.prompt)), attachments: [] } : turn,
    events: changed ? safe : events,
  };
}
/** The same for a row of the chat's queue, to draw only: moving, editing and removing need the row as it was read. `label` stands in for `text` on the phone's queue sheet. */
export const withoutReport = (q: QueueItem): QueueItem => (q.surface === "rivendell" && str(q.text).startsWith("The device run you sent finished") ? { ...q, text: returnedText(readReturned(q.text)), label: returnedText(readReturned(q.text)), result: null, error: q.error ? "It failed." : null } : q);
