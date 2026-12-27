/**
 * Which stored message a row on the phone is, and where a pin's message stands. No React, no request,
 * nothing kept.
 *
 * A desktop names a message by its turn's id and its event's `seq`, or by the turn alone for a prompt
 * (bridge/message_pins.py at 89bc66d1). In a chat it journals itself both are given once and never
 * change. A row's key on the phone is something else: a place in the list the row was folded from, and
 * that list can hold a running turn's own events, which have no `seq`. So a key is never sent. It only
 * finds the event, and the event has to name itself, or be the only one with its words in its turn. The row has
 * to say that event's words too: lists move when a turn ends or comes back from the background, and the place a
 * person pressed can then hold another message.
 *
 * Not in every chat. One that only an editor or a terminal has run is read from that program's file, and
 * the desktop counts its events anew on every read of it (transcript_jsonl.py): a newer desktop that
 * draws one more event moves every number after it. Those turns have ids of another form, also after
 * Mystical took the chat over. Nothing there is pinned, unpinned or shown from here.
 *
 * What the agent said counts as its message only in a turn that is proven good: done, with a result, every
 * result with `is_error: false`, no error and no stop beside it, and no reason for failing on its row. Desktops before 9e6a2f92 stored a failed
 * result without the field, a program's own error can come as `text`, the desktop's "delivered" is also given
 * to errors it doesn't know, and the pins' own list says none of it. A result by itself is never trusted: a
 * pin on one leads to the text that said the same words before it, or nowhere. A device run's report, which
 * comes into a chat as a prompt or as a message added to the work, is no message for the phone either.
 */
import { promptText } from "../automaticPrompts/index.ts";
import type { Chat, Level, RunEvent, StoredEvent, Turn } from "../node/index.ts";

export const PIN_KINDS = ["prompt", "steer", "text", "result", "question"] as const;
export type PinKind = (typeof PIN_KINDS)[number];
/** The desktop's own name for a message. `seq` is null for a prompt, and only there. */
export interface PinRef { turn: string; seq: number | null; kind: PinKind }
/** A pin as listed. Its words and its files' paths came along and were dropped. */
export interface Pin extends Omit<PinRef, "kind"> {
  /** "other": a newer desktop's word. */
  kind: PinKind | "other";
  /** Epoch seconds. */
  at: number | null;
  files: number;
}
export const keyOf = (p: Pick<PinRef, "turn" | "seq">): string => `${p.turn}:${p.seq ?? "prompt"}`;

/** What the open chat holds anyway: ChatSession.record() and its snapshot. */
export interface ChatRecord {
  nodeId: string;
  chatId: string;
  /** The chat's row as its page has it. `device` and `team` as they came: null says something, and missing says nothing. */
  chat: (Pick<Chat, "id"> & Partial<Pick<Chat, "origin" | "mirror">> & { device?: unknown; team?: unknown }) | null;
  /** The desktop's name. */
  desktop: string;
  level: Level | null;
  online: boolean;
  /** The session closed it as a teammate's. */
  received: boolean;
  /** Every turn's row, oldest first. */
  turns: readonly Turn[];
  /** The events read so far: whole turns, from some turn on. */
  stored: readonly StoredEvent[];
  /** There are turns before those. */
  older: boolean;
  /** The rows as the chat shows them, made of exactly these turns and events. */
  rows: readonly ShownRow[];
  /** The very list a turn's rows were folded from, before any filter. */
  list(turn: string): readonly RunEvent[];
}
/** A row, as far as it matters here. `text`: what it says. A row without it stands for no message. */
export interface ShownRow { k: string; key: string; turn: string; text?: string }

/** Why a whole chat has no pins here. */
export type Closed = "unread" | "received" | "other_machine" | "level"
  /** Its row doesn't say what kind of chat it is, says something this app doesn't know, or contradicts itself. */
  | "unplaced";
/**
 * Why one message can't be pinned or gone to.
 * numbered: an editor's own turn. twice: its turn has the same words more than once. open: its turn still
 * runs, or its record isn't here yet. unproven: words of the agent in a turn that isn't proven good. report: a
 * device run's. older: the agent's words, in a turn this phone hasn't read, so nothing proves them yet.
 */
export type Unfit = "numbered" | "twice" | "open" | "unproven" | "report" | "older";

const field = (e: unknown, k: string): unknown => (e as Record<string, unknown>)[k];
const text = (x: unknown): string => (typeof x === "string" ? x : "");
/** An event's own content, or null for one that can't be pinned. */
export function contentOf(e: RunEvent): string | null {
  switch (e.type) {
    case "text": case "steer": return typeof field(e, "text") === "string" ? JSON.stringify([e.type, field(e, "text"), e.type === "steer" ? field(e, "images") ?? [] : []]) : null;
    case "result": return typeof field(e, "result") === "string" ? JSON.stringify([e.type, field(e, "result")]) : null;
    case "question": return typeof field(e, "request_id") === "string" ? JSON.stringify([e.type, field(e, "request_id"), field(e, "questions")]) : null;
    default: return null;
  }
}
const kindOf = (e: RunEvent): PinKind | null => (e.type !== "prompt" && (PIN_KINDS as readonly string[]).includes(e.type) ? (e.type as PinKind) : null);

/** An id that Mystical gave a turn. Claude Code's own have dashes, and "turn3" is counted. */
export const ownTurn = (id: string): boolean => /^[0-9a-f]{8,64}$/.test(id);
const EDITORS = new Set(["vscode", "terminal"]);
/**
 * The origins 89bc66d1 gives a chat of its owner's. Any other is a newer desktop's, and what such a chat holds isn't
 * known. Two more count only on a row that says itself that the chat is no device run and no teammate's, as every page
 * does (answers.json): "bridge", an editor's chat once Mystical ran a turn in it, and null, the Telegram bot's. The same
 * rule as shared/deviceRuns/guard.ts at d6460089. It says what a chat is, and gives this phone no right in it.
 */
const ORDINARY = /^(?:dashboard|telegram|bot|miniapp|browser|vscode|terminal|automation|butler|helper|work|ticket|ticket-merge|preview-queue|rivendell|(?:rivendell|node|api):.+)$/;
/** The desktop reads this chat from an editor's file. */
export const numbered = (c: { origin?: string | null } | null): boolean => EDITORS.has(c?.origin ?? "");

export function closedFor(r: Pick<ChatRecord, "chat" | "chatId" | "level" | "received">): Closed | null {
  const c = r.chat, origin = c?.origin ?? "", there = c?.mirror?.origin ?? "", copy = origin.startsWith("mirror:");
  if (r.received || [origin, there].some((o) => /^(team|device-run)(:|$)/.test(o))) return "received";
  if (!c || c.id !== r.chatId || !r.level) return "unread";
  if (c.device || c.team || (c.mirror && !copy)) return "unplaced"; // a page's own row has no `mirror`, a list's has
  if (copy) return "other_machine";
  if (!ORDINARY.test(origin) && !((c.origin === "bridge" || c.origin === null) && c.device === null && c.team === null)) return "unplaced";
  return r.level === "admin" ? null : "level";
}

const REPORT = /The device run you sent finished|<!-- \/?mystical:device-run -->/;
const report = (words: unknown, by: unknown): boolean => by === "mystical:device" || REPORT.test(text(words));
export const isReport = (t: Pick<Turn, "prompt" | "sent_by">): boolean => report(t.prompt, t.sent_by);

/** An event that takes a turn's proof away. */
const spoils = (e: RunEvent): boolean => e.type === "error" || e.type === "stopped" || (e.type === "result" && field(e, "is_error") !== false);
/** Its row says that it ended well: done, and no reason for failing beside it, whatever that reason is called. */
const endedWell = (t: Pick<Turn, "status">): boolean => t.status === "done" && (field(t, "outcome") ?? null) === null;
/** Nothing on this row, or among these events, speaks against the agent's words in the turn. It proves nothing by itself. */
export const unspoilt = (turn: Pick<Turn, "status">, events: readonly RunEvent[]): boolean => endedWell(turn) && !events.some(spoils);

/** Whether the event at `at` may be called a message, and why not. `events`: all of its turn's, in order. */
export function standing(turn: Pick<Turn, "status">, events: readonly RunEvent[], at: number): Unfit | null {
  const e = events[at]!;
  if (e.type === "steer") return report(field(e, "text"), field(e, "sent_by")) ? "report" : null;
  if (e.type !== "text" && e.type !== "result") return null;
  if (turn.status === "running") return "open";
  const good = unspoilt(turn, events) && events.some((x) => x.type === "result");
  return good && (e.type === "text" || events.some((_, i) => copyOf(events, i) === e)) ? null : "unproven";
}

/** Where the event with this `seq` is in the list its rows came from, or null when that isn't certain. */
function placeIn(list: readonly RunEvent[], own: readonly StoredEvent[], e: StoredEvent): number | null {
  const at = list.findIndex((x) => field(x, "seq") === e.seq);
  if (at >= 0) return at;
  const what = contentOf(e), same = (x: RunEvent) => contentOf(x) === what, i = list.findIndex(same);
  return i >= 0 && field(list[i], "seq") === undefined && list.filter(same).length === 1 && own.filter(same).length === 1 ? i : null;
}
const FITS: Record<string, readonly PinKind[]> = { prompt: ["prompt"], added: ["steer"], text: ["text"], note: ["question"] };

/** The row says what the event says. A filter that changed the words, or a list that moved, makes this false. */
function says(row: ShownRow, e: RunEvent | null, turn: Pick<Turn, "prompt" | "sent_by" | "sent_why">): boolean {
  if (typeof row.text !== "string") return false;
  if (!e) return row.text === promptText(turn) && (!!row.text || !turn.prompt.trim()); // a check-in's row has no words, and stands for no message
  if (e.type !== "question") return row.text === field(e, "text");
  // The fold writes "Asked: <question>", and "<question>" with a line about the answer once there is one.
  const qs = field(e, "questions"), what = Array.isArray(qs) ? qs.map((q) => text(field(q, "question"))).join(" ") : "";
  return !!what.trim() && [what, `Asked: ${what}`].some((w) => row.text === w || row.text!.startsWith(`${w}\n`));
}

export type RowPin =
  /** `also`: the result that says the same again, so has no row of its own. A pin on it is this row's too. */
  | { ok: true; ref: PinRef; also: number[] }
  | { ok: false; why: Unfit };

/** The message a row stands for. Null: nothing to pin, or nothing that may be called a message. */
export function rowPin(r: ChatRecord, row: ShownRow): RowPin | null {
  const fits = FITS[row.k], turns = r.turns.filter((t) => t.id === row.turn), turn = turns[0];
  if (!fits || closedFor(r) || turns.length !== 1 || !turn || !row.key.startsWith(`${turn.id}:`)) return null;
  const rest = row.key.slice(turn.id.length + 1), prompt = row.k === "prompt" && rest === "p";
  if (!prompt && !/^\d+$/.test(rest)) return null;
  const list = r.list(turn.id), e = prompt ? null : list[Number(rest)], kind = prompt ? "prompt" : e ? kindOf(e) : null;
  if (!kind || !fits.includes(kind)) return null;
  if (numbered(r.chat) || !ownTurn(turn.id)) return { ok: false, why: "numbered" };
  if (!e && isReport(turn)) return { ok: false, why: "report" };
  if (e?.type === "steer" && report(field(e, "text"), field(e, "sent_by"))) return { ok: false, why: "report" };
  if (!says(row, e ?? null, turn)) return null;
  if (!e) return { ok: true, ref: { turn: turn.id, seq: null, kind }, also: [] };
  const own = r.stored.filter((x) => x.turn_id === turn.id), what = contentOf(e);
  const mine = typeof field(e, "seq") === "number" ? own.filter((x) => x.seq === field(e, "seq")) : own.filter((x) => contentOf(x) === what);
  if (!mine.length) return { ok: false, why: "open" };
  const at = own.indexOf(mine[0]!), off = standing(turn, own, at), copy = copyOf(own, at) as StoredEvent | undefined;
  if (off) return { ok: false, why: off };
  // What the running turn said last can be missing from the stored copy.
  if (e.type === "text" && !unspoilt(turn, list)) return { ok: false, why: "unproven" };
  if (mine.length > 1 || contentOf(mine[0]!) !== what || placeIn(list, own, mine[0]!) !== Number(rest)) return { ok: false, why: "twice" };
  return { ok: true, ref: { turn: turn.id, seq: mine[0]!.seq, kind }, also: copy ? [copy.seq] : [] };
}
/** The result that comes next after a text and says the same. */
function copyOf(own: readonly RunEvent[], at: number): RunEvent | undefined {
  if (own[at]?.type !== "text") return undefined;
  const next = own.slice(at + 1).find((x) => x.type === "text" || x.type === "result"), said = text(field(own[at], "text")).trim();
  return said && next?.type === "result" && text(field(next, "result")).trim() === said ? next : undefined;
}
/** The same of a message known by its name only: null when what was read proves it. */
export function proofOf(r: ChatRecord, ref: PinRef): Unfit | null {
  const turn = r.turns.find((t) => t.id === ref.turn), own = r.stored.filter((e) => e.turn_id === ref.turn), at = own.findIndex((e) => e.seq === ref.seq);
  if (!turn || (ref.kind !== "text" && ref.kind !== "result")) return null;
  return at < 0 ? "older" : standing(turn, own, at);
}

export type Place =
  /** `row`: the key of the row to go to. */
  | { at: "here"; row: string }
  /** Not read yet. `turns`: how many turns before the first one that is. */
  | { at: "older"; turns: number }
  /** Its turn was read, and the chat shows no row that says it. */
  | { at: "unseen" }
  /** The desktop lists the pin, and the chat has no such message. */
  | { at: "gone" }
  /** Something with that number is there, and it isn't what the pin says. */
  | { at: "unclear" }
  | { at: "unfit"; why: Unfit }
  /** The chat isn't read. */
  | { at: "unread" };

/** Whether this row, as it stands here, is that message. A row's key alone never says so. */
export function isRowOf(r: ChatRecord, row: ShownRow, p: Pick<PinRef, "turn" | "seq">): boolean {
  if (row.turn !== p.turn) return false;
  const got = rowPin(r, row);
  return !!got?.ok && (got.ref.seq === p.seq || (p.seq !== null && got.also.includes(p.seq)));
}
/** The one row of a message, or null: none is shown, or more than one claims it. */
export function rowOf(r: ChatRecord, p: Pick<PinRef, "turn" | "seq">): ShownRow | null {
  const all = r.rows.filter((row) => isRowOf(r, row, p));
  return all.length === 1 ? all[0]! : null;
}

/** Where a pin's message is, by what this phone has read already. It asks for nothing. */
export function placeOf(r: ChatRecord, p: Pin): Place {
  if (closedFor(r)) return { at: "unread" };
  if (p.kind === "other") return { at: "unclear" };
  if (numbered(r.chat) || !ownTurn(p.turn)) return { at: "unfit", why: "numbered" };
  const n = r.turns.findIndex((t) => t.id === p.turn), turn = r.turns[n];
  if (!turn) return r.turns.length ? { at: "gone" } : { at: "unread" };
  if (r.turns.some((t, i) => i !== n && t.id === p.turn)) return { at: "unclear" };
  const has = new Set(r.stored.map((e) => e.turn_id)), first = r.older ? r.turns.findIndex((t) => has.has(t.id)) : 0;
  const before = first < 0 || n < first;
  const show = (): Place => { const row = rowOf(r, p); return row ? { at: "here", row: row.key } : { at: "unseen" }; };
  if (p.seq === null && isReport(turn)) return { at: "unfit", why: "report" };
  if (before) return { at: "older", turns: first < 0 ? r.turns.length - n : first - n };
  if (p.seq === null) return show();
  const there = r.stored.filter((e) => e.seq === p.seq);
  if (!there.length) return turn.status === "running" ? { at: "unfit", why: "open" } : { at: "gone" };
  if (there.length > 1 || there[0]!.turn_id !== turn.id || kindOf(there[0]!) !== p.kind) return { at: "unclear" };
  const own = r.stored.filter((e) => e.turn_id === turn.id), e = there[0]!, off = standing(turn, own, own.indexOf(e));
  if (off) return { at: "unfit", why: off };
  // A result's words have the row of the text that said them.
  const said = p.kind === "result" ? own.find((_, k) => copyOf(own, k) === e)! : e, i = placeIn(r.list(turn.id), own, said);
  if (i !== null) return show();
  // Its number isn't in the list the rows came from. Either its words are there without one, more than once, or it isn't drawn.
  const what = contentOf(said);
  return r.list(turn.id).some((x) => field(x, "seq") === undefined && contentOf(x) === what) ? { at: "unfit", why: "twice" } : { at: "unseen" };
}
