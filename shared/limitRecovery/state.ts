/**
 * What a chat at a usage limit is doing, read off what the desktop says anyway.
 *
 * Only Claude waits (bridge/runner.py _maybe_auto_resume at 89bc66d1): the desktop parks the chat and
 * goes on by itself after the reset. A turn of Codex, Kimi or another agent ends there and nothing
 * follows. The same goes for every chat a paired device made there, whatever its agent. That is the
 * chat's stored "origin" ("node:<device>"), not who sent the turn: a chat made on the desktop waits also
 * when a phone sent the prompt, a chat made from a phone doesn't when the desktop did, and a copy keeps
 * the origin. Its own explanation of the turn says "A parked session resumes itself at the reset" in all
 * these cases, so that sentence is never shown as a fact here.
 *
 * What isn't known is said to be not known: the chat's own setting for the next limit is null when it
 * follows the desktop's, and only GET accounts tells that one, which carries sign-in links and asks the
 * provider. The dashboard draws that null as ASK. Here it is "unset".
 */
import type { Chat, ChatPage, QueueSnapshot, Running, Turn } from "../node/index.ts";

/** What a turn row carries beside shared/node's own type. */
export interface LimitTurn extends Pick<Turn, "prompt" | "status"> {
  runtime?: string | null;
  outcome?: { code?: string; detail?: string } | null;
}
/** The stored row of a ChatPage. It is of this moment; a list row can be some seconds old. */
export type PageRow = Chat & { cwd?: string | null; fallback_policy?: string | null };
/** A chat's entry in GET running, when it waits. */
interface ParkedWire { state: string; kind?: string | null; at?: unknown; since?: unknown; slot?: unknown; offer?: unknown; why?: unknown; buy?: unknown; offline?: unknown }

/** A Claude login by its number. 1 is the machine's own. Whose it is, no route tells that a phone may ask. */
export interface Offer { slot: number; label: string }
export type LimitState =
  /** `at` and `since` as the desktop's clock says, in seconds. `at` is when it tries next, which needn't be the reset. */
  | { k: "waiting"; at: number | null; since: number | null; slot: number; offers: Offer[]; why: string | null }
  /** Not a usage limit: Anthropic's servers failed, or the desktop lost its connection to them, and it tries again by itself. "offline": it has no network, so its time to try means nothing. */
  | { k: "retrying"; at: number | null; after: "servers" | "connection" | "offline" }
  /** Needs credits somebody has to buy. No reset brings it back. */
  | { k: "credits"; slot: number }
  /** A limit ended the turn, and the desktop isn't waiting. `never`: it doesn't for such a chat. */
  | { k: "stopped"; never: "paired" | "agent" | null }
  /** Something runs or asks there now. */
  | { k: "busy" }
  | { k: "none" }
  /** A limit ended the turn. This phone may not see whether the desktop waits. */
  | { k: "unseen" };

/** How a turn came to be that the desktop started after a limit by itself. */
export type Carried = "login" | "model" | "reset";
/** What the chat does at its next limit. "unset": as that desktop is set, which this phone can't see. */
export type Next = "ask" | "auto" | "wait" | "unset" | "unknown";
/** The login the desktop goes on with. */
export type GoesOn =
  | { sure: true; slot: number }
  /** The chat's profile names another one by now. The desktop takes it if it can be used there, and else the first. */
  | { sure: false; slot: number; orSlot: number }
  /** Not known: the chat is on another agent since, or its row couldn't be matched. */
  | null;

export interface Waits { prompts: number; paused: boolean }
export interface Reading {
  nodeId: string;
  chatId: string;
  title: string;
  /** When this was read, by the phone's clock, and how far the desktop's is ahead of it. */
  readAt: number;
  aheadMs: number;
  state: LimitState;
  carried: { how: Carried; slot: number | null } | null;
  next: Next;
  /** Null: not known. */
  agent: string | null;
  goesOn: GoesOn;
  /** The chat's folder on the desktop. */
  folder: string | null;
  /** Null: its queue couldn't be read. */
  waits: Waits | null;
  /** Its turns run on a third machine, or it is a copy of one there. */
  elsewhere: boolean;
  /** A paired device made it there, or it is a copy of such a chat. That desktop never goes on after a limit in it, and its setting for one counts for nothing. */
  paired: boolean;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const slotIn = (x: unknown): number => (typeof x === "number" && Number.isInteger(x) && x > 0 ? x : 1);
const words = (x: unknown, most: number): string | null => (typeof x === "string" && x.trim() ? x.trim().slice(0, most) : null);

/** The desktop's own words to the agent when it goes on after a limit (ladder.py, limits.py). Null for anything a person wrote. */
export function carriedOn(turn: Pick<LimitTurn, "prompt"> | null | undefined): Carried | null {
  const p = turn?.prompt ?? "";
  if (!p.startsWith("⏮ ") || !p.includes("usage limit was reached")) return null;
  return p.includes("resumed on another account") ? "login" : p.includes("resumed on another model") ? "model" : "reset";
}
const other = (t: LimitTurn): boolean => (t.runtime ?? "").startsWith("acp:");
/** Whether a limit ended this turn. For another agent than Claude its words tell, since the desktop files most of those as a crash. */
export function endedByLimit(t: LimitTurn | null | undefined): boolean {
  if (!t || t.status !== "error" || !t.outcome) return false;
  return t.outcome.code === "limit" || (other(t) && (t.outcome.code === "credits" || /is out of usage on this account/.test(t.outcome.detail ?? "")));
}
/** For the chat's row: whether it is worth asking the desktop at all. */
export const mayBeLimit = (last: LimitTurn | null | undefined, stateThere?: string | null): boolean =>
  stateThere === "parked" || stateThere === "credits" || endedByLimit(last) || last?.outcome?.code === "credits" || !!carriedOn(last);

/** The sentence a chat of this phone's own ended with, where its access gives no history. Same words as limits.py `_LIMIT_RE`. */
export const isLimitText = (text: string | null | undefined): boolean =>
  !!text && !/not your usage limit/i.test(text)
  && /usage limit reached|you've (?:hit|reached) your (?:usage|session|weekly|opus|sonnet|fable[\w .]*?|org's monthly usage) limit|is out of usage on this account/i.test(text);

/** In place of the words a chat of this phone's own ended with, once `saidLimit` found them to be a limit's: nothing of an error is passed on. */
export const OWN_LIMIT = "Usage limit reached";
/** Whether a turn's own events end on a limit's words, for a phone that gets no row. A good answer after them takes that back. */
export function saidLimit(events: readonly object[]): boolean {
  let bad: unknown = "";
  for (const e of events as readonly Record<string, unknown>[]) if (e.type === "result") bad = e.is_error ? e.result : ""; else if (e.type === "error") bad = e.message;
  return typeof bad === "string" && isLimitText(bad);
}

function offersIn(x: unknown): Offer[] {
  return (Array.isArray(x) ? x : []).flatMap((o: unknown) => (isObject(o) && typeof o.slot === "number" && Number.isInteger(o.slot) && o.slot > 0 ? [{ slot: o.slot, label: words(o.label, 80) ?? `Account ${o.slot}` }] : []));
}
function stateOf(st: ParkedWire | undefined, last: LimitTurn | null, row: PageRow): LimitState {
  if (st?.state === "parked") {
    return st.kind === "server" ? { k: "retrying", at: num(st.at), after: st.offline === true ? "offline" : last?.outcome?.code === "connection" ? "connection" : "servers" }
      : { k: "waiting", at: num(st.at), since: num(st.since), slot: slotIn(st.slot), offers: offersIn(st.offer), why: words(st.why, 200) };
  }
  if (st?.state === "credits") return { k: "credits", slot: slotIn(st.slot) };
  // "asking" is a finished turn that signed off with a question; every other word is something going on.
  if (last?.status === "running" || (st && st.state !== "asking" && st.state !== "idle")) return { k: "busy" };
  if (endedByLimit(last)) return { k: "stopped", never: last && other(last) ? "agent" : (row.origin ?? "").startsWith("node:") ? "paired" : null };
  if (last?.status === "error" && last.outcome?.code === "credits") return { k: "credits", slot: slotOf(last) ?? 1 };
  return { k: "none" };
}
const slotOf = (t: LimitTurn | null): number | null => { const m = /^claude:(\d+)$/.exec(t?.runtime ?? ""); return m ? Number(m[1]) : t && !other(t) ? 1 : null; };

/** profiles.py resume_login: the login it stopped on, unless the chat's profile names another usable one by now. */
function goesOn(state: LimitState, row: PageRow, listed: Chat | null): GoesOn {
  if (state.k !== "waiting" || !listed || listed.agent !== "claude") return null;
  const bound = row.profile_id ? Number(listed.account || 1) : state.slot;
  if (!Number.isInteger(bound) || bound < 1) return null;
  return bound === state.slot ? { sure: true, slot: bound } : { sure: false, slot: bound, orSlot: state.slot };
}
function runsElsewhere(row: PageRow): boolean {
  if (row.mirror || (row.origin ?? "").startsWith("mirror:")) return true;
  if (!row.node) return false;
  try { const n: unknown = JSON.parse(row.node); return !isObject(n) || !!n.id; } catch { return true; }
}

/** `running` null: this phone may not ask for it. `list`: used only for the chat's agent and login, and only while it agrees with the page. */
export function readingOf(nodeId: string, page: ChatPage, running: Running | null, list: { sessions: Chat[]; stale?: boolean } | null, queue: QueueSnapshot | null, readAt: number): Reading {
  const row = page.session as PageRow, last = (page.turns.at(-1) ?? null) as LimitTurn | null;
  const found = list && !list.stale ? list.sessions.find((c) => c.id === row.id) : undefined;
  const listed = found && (found.profile_id ?? null) === (row.profile_id ?? null) ? found : null;
  const status = running && Object.hasOwn(running.status, row.id) ? (running.status[row.id] as ParkedWire) : undefined;
  let state = stateOf(status, last, row);
  if (!running && state.k === "stopped" && !state.never) state = { k: "unseen" };
  const how = carriedOn(last), p = row.fallback_policy;
  return {
    nodeId, chatId: row.id, title: row.title || "Untitled chat", readAt, aheadMs: Math.round(page.now * 1000 - readAt),
    state, carried: how ? { how, slot: slotOf(last) } : null,
    next: p === undefined ? "unknown" : p === "ask" || p === "auto" || p === "wait" ? p : "unset",
    agent: listed?.agent ?? null, goesOn: goesOn(state, row, listed), folder: row.cwd ?? null,
    waits: queue ? { prompts: queue.items.filter((i) => i.status === "queued").length, paused: queue.paused } : null,
    elsewhere: runsElsewhere(row), paired: (row.origin ?? "").startsWith("node:"),
  };
}
