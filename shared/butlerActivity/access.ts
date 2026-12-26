/**
 * Whether the cards of an open Butler chat may be shown now, and which of them lead to a chat.
 *
 * Two parts of the phone hear that access is gone, in either order: the open chat (#66), which drops its
 * own rows once it knows, and the list of desktops (#62). The first word
 * of either is enough. From then on the cards are gone. They come back when nobody says so any more and
 * this chat was read to its end after that. An answer that comes in while the loss is known doesn't count,
 * and nor does the list alone.
 *
 * Before either has heard, nothing here can know. The cards are then what was read last, and a press is
 * for the desktop to decide.
 */
import { removedThere, type Desktop, type Problem, type Turn } from "../node/index.ts";
import { isActivity } from "./cards.ts";
import { unasked } from "./quiet.ts";
import type { EventRow } from "../eventRows/index.ts";

type AnyRow = { key: string; k: string; turn?: string; row?: EventRow };
/** The open chat, as shared/sessions' Snapshot has it. */
export interface Here {
  nodeId: string; chatId: string; link: string; access: string; problem: Problem | null;
  desktop: Pick<Desktop, "rights"> | null;
  rows: readonly AnyRow[];
}
/** Its desktop in the list of desktops. Null: it isn't there any more. Undefined: the list isn't read yet. */
export type Seen = { state: string; lists?: "all" | "own" } | null | undefined;

/** Somebody has said that what is on screen may no longer be read. Silence, or no connection, says nothing. */
export function knownLoss(now: Here, seen: Seen): boolean {
  const p = now.problem;
  if (now.access === "none" || (p && (p.kind === "access" || p.kind === "not_found" || p.kind === "not_paired" || removedThere(p)))) return true;
  // At "own" a phone has only the newest turn of a chat it made. The rows are that if they were read so.
  return seen === null || seen?.state === "removed" || (seen?.lists === "own" && now.desktop?.rights.readChats === true);
}

/** `era` goes up with every loss: a card that was open before isn't open after. `unasked`: the turns whose prompt isn't drawn; left out when there are none. */
export interface Gate { hidden: boolean; era: number; unasked?: ReadonlySet<string> }
export interface Guard { get(): Gate; subscribe(changed: () => void): () => void; tell(seen: Seen): void }
/** `record`: what the rows were made of, as shared/sessions' ChatSession has it. */
interface Chat { getSnapshot(): Here; subscribe(changed: () => void): () => void; record?(): { turns: readonly Pick<Turn, "id" | "sent_by">[] } }

const cut = (seen: Seen) => seen === null || seen?.state === "removed" || seen?.lists === "own";

const guards = new WeakMap<Chat, Guard>();
/** One for each open chat, listening from its first screen on: a loss between two drawings counts too. It goes with the chat. */
export function guardOf(chat: Chat): Guard {
  const had = guards.get(chat);
  if (had) return had;
  const listeners = new Set<() => void>();
  let seen: Seen, gate: Gate = { hidden: false, era: 0 }, was: Here = chat.getSnapshot();
  let turns: readonly Pick<Turn, "id" | "sent_by">[] = [];
  /** Looked up when it is asked for: rows and gate are then of one reading, whoever hears of it first. */
  const current = (): Gate => {
    const all = chat.record?.().turns ?? turns;
    if (all === turns) return gate;
    turns = all;
    const ids = unasked(all), had = gate.unasked;
    if (ids.size !== (had?.size ?? 0) || [...ids].some((id) => !had?.has(id))) { const { unasked: _, ...rest } = gate; gate = ids.size ? { ...rest, unasked: ids } : rest; }
    return gate;
  };
  const look = () => {
    const now = chat.getSnapshot();
    let next = gate;
    if (knownLoss(now, seen)) {
      was = now;
      if (!gate.hidden) next = { ...gate, hidden: true, era: gate.era + 1 };
    // A reading starts with a new `desktop` and ends with a new `rows`. With only the first, the rows are still the old ones.
    } else if (gate.hidden && now.link === "online" && now.desktop && now.desktop !== was.desktop && now.rows !== was.rows) next = { ...gate, hidden: false };
    if (next !== gate) { gate = next; for (const l of [...listeners]) l(); }
  };
  const guard: Guard = { get: current, tell(s) {
    // "Offline" or "not read yet" after a loss takes nothing back. Only the desktop's own answer does.
    if (!cut(seen) || cut(s) || (s?.state === "online" && s.lists)) seen = s;
    look();
  }, subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; } };
  guards.set(chat, guard);
  chat.subscribe(look);
  look();
  return guard;
}

/** Without a check-in's own prompt, and without the cards while they are hidden. All other rows are the same objects, in their order. */
export const shownRows = <R extends AnyRow>(rows: readonly R[], gate: Gate): readonly R[] =>
  (gate.hidden || gate.unasked ? rows.filter((r) => !(gate.hidden && r.row && isActivity(r.row)) && !(r.k === "prompt" && r.turn && gate.unasked?.has(r.turn))) : rows);
/** Under what a row is kept open. */
export const foldKey = (r: AnyRow, gate: Gate): string => (r.row && isActivity(r.row) ? `${gate.era}/${r.key}` : r.key);

/** Whose task a chat is, by the desktop's own list: `butler` is that Butler's chat id, `n` the task's number there. */
export interface TaskOf { butler: string; n: number }
/**
 * From a row of GET sessions (`_session_brief` at 89bc66d1). Only a chat this very desktop made for a
 * task has origin "butler", and its `butler_of` is looked up in the board's own table. A copy of another machine's
 * chat has "mirror:…" and that machine's word, which is no proof here.
 */
export function taskOf(row: unknown): TaskOf | undefined {
  const r = row as { origin?: unknown; mirror?: unknown; butler_of?: { butler?: unknown; seq?: unknown } | null } | null, of = r?.butler_of;
  return r?.origin === "butler" && !r.mirror && of && typeof of.butler === "string" && of.butler && typeof of.seq === "number" ? { butler: of.butler, n: of.seq } : undefined;
}
export interface ListedChat { machine: string; id: string; project: string; title: string; task?: TaskOf }

/**
 * The chat a card leads to, or undefined. All of it has to fit: this phone may read that desktop's chats
 * (#71's `openTasks`) and the desktop answers; the chat with the card's id is in that very desktop's list;
 * and there it is task `n` of this very Butler chat. A list that only has the id isn't enough. The
 * desktop decides again when the chat is opened.
 */
export function taskChat(row: EventRow, now: Here, seen: Seen, gate: Gate, listed: readonly ListedChat[]): ListedChat | undefined {
  if (!isActivity(row) || !row.chat || row.task === undefined || gate.hidden || knownLoss(now, seen)) return undefined;
  if (now.link !== "online" || now.access === "unknown" || !now.desktop?.rights.readChats || seen?.state !== "online" || seen.lists !== "all") return undefined;
  const fits = listed.filter((c) => c.machine === now.nodeId && c.id === row.chat && c.id !== now.chatId && c.task?.butler === now.chatId && c.task.n === row.task);
  return fits.length === 1 ? fits[0] : undefined;
}
