/**
 * One desktop's jobs, put together from its answers. Pure: no clock, no request.
 *
 * A job is on two lists at once, and they can disagree for a moment. What the queue says is now,
 * so it wins over what a chat kept from an earlier end. A running row is matched by its chat, not
 * by its request: a later round goes on in the first one's chat, which keeps the first request.
 */
import type { Chats, Level, Running } from "../node/index.ts";
import { kindName } from "./kinds.ts";
import { readFiled, readRow, type Filed, type QueueRow, type Why } from "./wire.ts";

export type State =
  /** A teammate's. It never starts without a yes given at the desktop or in its Telegram. */
  | "offered"
  /** Waits its turn, and then starts by itself. */
  | "queued"
  /** It waits, and the desktop didn't say whether it can start by itself. */
  | "waiting"
  /** Runs, and its agent asked something. */
  | "question"
  /** Runs, and its agent waits for a yes, or for something else only a person can give. */
  | "approval"
  | "running"
  /** Taken and not over, with no agent at work: between rounds, watching checks, handing in. */
  | "between"
  /** Was waiting at the last look and is on no list now. */
  | "left"
  /** Rivendell has the answer. */
  | "sent"
  | "failed"
  /** Ended as failed, because the pull request's checks stay red: a person has to go on. */
  | "person"
  /** Finished here, and Rivendell never got the answer. */
  | "unreported"
  /** Its chat is here, and no end was written down. */
  | "open";

export type Lane = "needs" | "waits" | "runs" | "look" | "ended";
const LANE: Record<State, Lane> = {
  offered: "needs", question: "needs", approval: "needs", queued: "waits", waiting: "waits", left: "waits", running: "runs", between: "runs",
  person: "look", unreported: "look", sent: "ended", failed: "ended", open: "ended",
};
export const LANES: readonly Lane[] = ["needs", "runs", "waits", "look", "ended"];

/** What a chat's own record says it ran. All of it has to be the same for the chat to be the same job's. */
export interface FiledAs { connection: string | null; kind: string | null; request: string | null }

export interface Job {
  /** Its desktop. The rest of a job can be the same on two, as after a copied state folder. */
  nodeId: string;
  /** Unique on its desktop: connection and key, or the chat. */
  id: string;
  state: State;
  kind: string | null;
  step: string | null;
  connection: { id: string | null; name: string };
  request: string | null;
  /** What it is about, in its sender's words. Text, never a link. */
  about: string;
  /** Repository and pull request, when known. */
  where: string | null;
  /** Seconds, by the desktop's clock: when it came, or began, or ended. */
  at: number;
  offered: boolean | null;
  chatId: string | null;
  origin: string | null;
  /** What `chatId`'s record said at this look. Null: that chat wasn't on the list, or is filed under another connection. */
  filed: FiledAs | null;
  why: Why | null;
  outside: boolean;
  /** What its chat is doing now. Null: this phone may not see that. Not whether the job runs. */
  chat: "asks" | "works" | "rests" | null;
  /** Another chat ran the same request later. */
  earlier: boolean;
}

export interface Board {
  nodeId: string;
  level: Level;
  /** Why there is no queue: this phone's access, or a desktop without the plugin (or with an older Mystical). */
  queue: "read" | "access" | "missing";
  jobs: Job[];
  /** Rows of the queue that this app couldn't read. */
  unread: number;
  /** Jobs whose chats belong to a third machine. */
  elsewhere: number;
  /** The desktop has just restarted and sent the list it had saved. */
  saved: boolean;
}

export const laneOf = (j: Pick<Job, "state" | "chat">): Lane => (j.state === "open" && j.chat === "asks" ? "needs" : LANE[j.state]);
/** Each kind counts its own requests. */
const ref = (c: Job["connection"], kind: string | null, request: string | null): string => JSON.stringify([c.id ?? { name: c.name }, kind, request]);

export interface Answers {
  nodeId: string; level: Level; queue: { rows: readonly unknown[] } | "access" | "missing"; chats: Chats; running: Running | null;
}

export function boardOf(a: Answers, had: Board | null): Board {
  const rows = new Map<string, QueueRow>();
  let unread = 0, elsewhere = 0;
  for (const x of typeof a.queue === "object" ? a.queue.rows : []) {
    const r = readRow(x);
    if (r) rows.set(`${r.connection.id}|${r.key}`, r); else unread++;
  }
  const filed = new Map<string, Filed>();
  for (const c of a.chats.sessions) {
    const f = readFiled(c);
    if (f === "elsewhere") elsewhere++; else if (f) filed.set(f.chatId, f);
  }
  const names = new Map([...rows.values()].map((r) => [r.connection.id, r.connection.name]));
  // Its turn can be answered while helpers, background work or checks go on: that isn't rest.
  const WORKS = ["working", "background", "waiting", "checking"];
  const doing = (chatId: string): Job["chat"] => {
    if (!a.running) return null;
    const s = a.running.status[chatId]?.state;
    return a.running.awaiting.some((w) => w.session_id === chatId) || s === "awaiting" ? "asks" : WORKS.includes(s ?? "") ? "works" : "rests";
  };
  const asked = (chatId: string): "question" | "approval" => (a.running?.awaiting.find((w) => w.session_id === chatId)?.kind === "question" ? "question" : "approval");
  const newest = new Map<string, Filed>();
  for (const f of filed.values()) {
    const k = ref(f.connection, f.kind, f.request), n = newest.get(k);
    if (f.request && (!n || f.created > n.created)) newest.set(k, f);
  }

  const jobs: Job[] = [], shown = new Set<string>();
  for (const [id, r] of rows) {
    // A chat that is filed under another connection lends this row nothing, and stays its own job below.
    const its = r.chatId ? filed.get(r.chatId) : undefined, f = its && (its.connection.id ?? r.connection.id) === r.connection.id ? its : undefined, chat = r.chatId ? doing(r.chatId) : null;
    if (f) shown.add(f.chatId);
    const state: State = r.status === "held" ? (r.offered === null ? "waiting" : r.offered ? "offered" : "queued")
      : chat === "asks" ? asked(r.chatId!) : chat === "works" ? "running" : "between";
    jobs.push({
      nodeId: a.nodeId, id, state, kind: r.kind, step: r.step ?? f?.step ?? null, connection: r.connection, request: r.request, about: f?.name || r.about, where: f ? placeOf(f) : null, at: r.at,
      offered: r.offered, chatId: r.chatId, origin: f?.origin ?? null, filed: f ? recordOf(f) : null, why: null, outside: f?.outside ?? false, chat, earlier: false,
    });
  }
  for (const f of filed.values()) {
    if (shown.has(f.chatId)) continue;
    const state: State = f.outcome === "completed" ? "sent" : f.outcome === "unreported" ? "unreported" : f.outcome === "failed" ? (f.why?.of === "person" ? "person" : "failed") : "open";
    jobs.push({
      nodeId: a.nodeId, id: `chat|${f.chatId}`, state, kind: f.kind, step: f.step, connection: { id: f.connection.id, name: names.get(f.connection.id ?? "") ?? f.connection.name }, request: f.request,
      about: f.name, where: placeOf(f), at: f.endedAt ?? f.updated, offered: null, chatId: f.chatId, origin: f.origin, filed: recordOf(f), why: f.why, outside: f.outside, chat: doing(f.chatId),
      earlier: !!f.request && newest.get(ref(f.connection, f.kind, f.request)) !== f,
    });
  }
  // What waited at the last look and is nowhere now. A yes takes it off the queue before its chat is made, and one
  // that another bridge has leaves no trace at all, so this app can't say which it was.
  if (had?.nodeId === a.nodeId && a.queue !== "access" && a.queue !== "missing") {
    const known = new Set(jobs.map((j) => ref(j.connection, j.kind, j.request)));
    for (const j of had.jobs) if ((j.state === "left" || (!j.chatId && LANE[j.state] !== "ended")) && !known.has(ref(j.connection, j.kind, j.request))) jobs.push({ ...j, state: "left" });
  }
  return { nodeId: a.nodeId, level: a.level, queue: typeof a.queue === "object" ? "read" : a.queue, jobs: jobs.sort(order), unread, elsewhere, saved: a.chats.stale === true };
}

export const recordOf = (f: Filed): FiledAs => ({ connection: f.connection.id, kind: f.kind, request: f.request });
const placeOf = (f: Filed): string | null => (f.repo ? `${f.repo}${f.number ? ` #${f.number}` : ""}` : null);
/** What waits: the oldest first, as the desktop takes them. The rest: the newest first. */
function order(x: Job, y: Job): number {
  const a = laneOf(x), b = laneOf(y);
  return a !== b ? LANES.indexOf(a) - LANES.indexOf(b) : a === "waits" ? x.at - y.at : y.at - x.at;
}

export const titleOf = (j: Job): string => j.about || kindName(j.kind, j.step);
/** The same job in a later board: by its own id, else by its request (it got a chat, or left its row). Null when it is gone. */
export function sameJob(b: Board, j: Job): Job | null {
  if (b.nodeId !== j.nodeId) return null;
  return b.jobs.find((x) => x.id === j.id) ?? (j.chatId ? b.jobs.find((x) => x.chatId === j.chatId) : undefined)
    ?? (j.request ? b.jobs.find((x) => !x.earlier && ref(x.connection, x.kind, x.request) === ref(j.connection, j.kind, j.request)) : undefined) ?? null;
}
/** Two connections can have one name. Then the start of the id goes with it. */
export function connectionName(b: Board, j: Job): string {
  const twins = new Set(b.jobs.filter((x) => x.connection.name === j.connection.name).map((x) => x.connection.id));
  return twins.size > 1 && j.connection.id ? `${j.connection.name} (${j.connection.id.slice(0, 6)})` : j.connection.name;
}
