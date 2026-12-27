/**
 * What a Butler did between its turns, when those turns run on another machine than the one its chat is on.
 *
 * The chat's desktop has these cards only once its own dashboard has opened the chat (butler_activity.pull at
 * cc07d702), and no read of a phone's makes it ask. So the phone asks the other machine itself, over a pairing and
 * under a grant of its own there, or it says that there may be more. It never asks one on behalf of the other.
 *
 * Which chat that is, is never guessed. All of this has to hold, and is looked at anew for each look:
 *  - the chat's own page and the latest list of its desktop name the same machine and the same chat there, and no
 *    other chat in that list names that one too;
 *  - this phone is paired with that very machine, and has full access there now;
 *  - that machine says of the chat that it is a Butler's, and that the first desktop made it (`origin`, which it
 *    writes itself from a signed request: dashboard/server.py).
 * An answer alone proves nothing: a wrong id is answered too. Names, titles and times are never compared.
 *
 * No card is put into the transcript. The two machines number their turns differently and their clocks differ, so
 * where one belongs isn't known. They are a list of their own, in the order that machine did things.
 *
 * Kept in memory only, while a screen shows the chat, and gone with any change of pairing, access or machine.
 */
import { readEvents } from "../eventRows/index.ts";
import { removedThere, type BetweenCards, type Chat, type Desktop, type PairedNode, type Problem, type Result, type Rights, type RunEvent, type StoredEvent } from "../node/index.ts";
import { ACTIVITY, isActivity, withActivity, type ActivityRow } from "./cards.ts";

/** unpaired: not with that machine. access: less than full there. offline: it doesn't answer. unsure: which chat it is there can't be told. unread: it answered something else. */
export type Missing = "unpaired" | "access" | "offline" | "unsure" | "unread";
export type BetweenView =
  /** Nothing to say: it all runs on the chat's own desktop, nothing is missing, or it isn't known yet. */
  | { k: "none" }
  /** Newer activity may be there. `name`: as this phone saved that machine. */
  | { k: "may"; why: Missing; name: string | null }
  /** Oldest first. `behind`: there may be more, `also`: some may stand in earlier messages that aren't loaded. */
  | { k: "cards"; rows: readonly ActivityRow[]; name: string; behind: boolean; also: boolean };

interface OpenChat {
  readonly nodeId: string; readonly chatId: string;
  getSnapshot(): { link: string; access: string; problem: Problem | null; desktop: { rights: Rights } | null; chat: Chat | null; older: string };
  subscribe(changed: () => void): () => void;
  record(): { stored: readonly StoredEvent[]; turns: readonly { id: string }[]; list(turn: string): readonly RunEvent[] };
}
/** What of a desktop's client this uses. Reads only. */
interface There { connect(): Promise<Result<Desktop>>; brief(chatId: string): Promise<Result<Chat>>; betweenCards(chatId: string, from: number): Promise<Result<BetweenCards>> }
export interface BetweenOptions {
  app: { machines(): Promise<PairedNode[]>; desktop(nodeId: string): There };
  clock: { now(): number; sleep(ms: number): Promise<void> };
}
export interface BetweenChat { get(): BetweenView; subscribe(changed: () => void): () => void }
export interface Between {
  /** One for an open chat. It reads while somebody listens. */
  of(chat: OpenChat): BetweenChat;
  /** A desktop's own list, whole and fresh. Null: this phone may not list its chats. */
  learn(nodeId: string, rows: readonly Chat[] | null): void;
  /** Access or pairing there changed: what was read by it goes. `ended`: its list too. Null: all of them. */
  lost(nodeId: string | null, ended?: boolean): void;
  /** The app is in the background: nothing is asked, and nothing that comes in counts. */
  rest(on: boolean): void;
}

const EVERY_MS = 15_000, PAGE = 200, PAGES = 5, MOST = 400;
const NONE: BetweenView = { k: "none" };
const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** A page's row has these two as the stored JSON text. */
const parsed = (x: unknown): Record<string, unknown> | null => { try { const v: unknown = typeof x === "string" ? JSON.parse(x) : x; return isObject(v) ? v : null; } catch { return null; } };
const isCopy = (c: Chat) => !!c.mirror || (c.origin ?? "").startsWith("mirror:");

interface Runs { node: string; chat: string }
/** `upto`: before which card its desktop has them all already, by its own count. */
interface Bound extends Runs { key: string; upto: number }
/** Two views that read the same. A card never changes. */
const sign = (v: BetweenView): string => JSON.stringify(v.k === "cards" ? [v.name, v.behind, v.also, v.rows.map((r) => r.key)] : v);
interface Kept { seq: number; id: string; row: ActivityRow }

/** What a card may have (FIELDS of butler_activity.py), without its chat and folder: those are the other machine's, and lead nowhere from here. */
const FIELDS: Record<string, "string" | "number" | "boolean"> = { id: "string", action: "string", n: "number", title: "string", said: "string", after: "number", retry: "boolean", was: "string", by: "string", what: "string", error: "string" };
function rowOf(card: Record<string, unknown>, at: number | null): ActivityRow | null {
  const e: Record<string, unknown> = { type: ACTIVITY, ...(at === null ? {} : { at }) };
  for (const [k, kind] of Object.entries(FIELDS)) if (typeof card[k] === kind) e[k] = card[k];
  if (Array.isArray(card.qa)) e.qa = card.qa;
  const events = [e as unknown as RunEvent], got = withActivity(readEvents("between", events, { live: false }), events).get(0);
  if (!got || !("row" in got) || !isActivity(got.row)) return null;
  const { chat: _, ...row } = got.row;
  return { ...row, key: `between/${String(card.id)}` };
}

export function createBetween({ app, clock }: BetweenOptions): Between {
  /** By desktop: its Butlers that run elsewhere. */
  const lists = new Map<string, ReadonlyMap<string, Runs>>(), eras = new Map<string, number>(), open = new Set<{ heard(): void; look(): void }>();
  const made = new WeakMap<OpenChat, BetweenChat>();
  let away = false, all = 0, rests = 0;
  const era = (id: string) => `${all}.${eras.get(id) ?? 0}`;

  /** Where the open chat runs. "none": here, or it is no Butler. "wait": not known yet. "gone": this phone may not read it any more. */
  function bind(chat: OpenChat): Bound | "none" | "wait" | "gone" | "unsure" {
    const s = chat.getSnapshot(), c = s.chat;
    if (s.access === "none" || s.access === "received" || (s.problem && (["access", "not_found", "not_paired", "wrong_machine"].includes(s.problem.kind) || removedThere(s.problem)))) return "gone";
    if (!c || !s.desktop) return "wait";
    if (!s.desktop.rights.readChats) return "gone";
    const butler = parsed((c as { butler?: unknown }).butler), node = parsed(c.node), at = node?.id;
    if (!butler || isCopy(c) || !isId(at) || at === chat.nodeId) return "none";
    const there = isObject(node!.remote) && Object.hasOwn(node!.remote, at) ? node!.remote[at] : undefined;
    if (!isId(there)) return "none";                    // it had no turn there yet
    const list = lists.get(chat.nodeId);
    if (!list) return "wait";
    const row = list.get(chat.chatId), same = [...list.values()].filter((r) => r.node === at && r.chat === there);
    if (row?.node !== at || row.chat !== there || same.length !== 1) return "unsure";
    const count = isObject(butler.cards) && Object.hasOwn(butler.cards, there) ? butler.cards[there] : 0;
    return { node: at, chat: there, upto: typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0,
      key: JSON.stringify([chat.nodeId, chat.chatId, at, there, era(chat.nodeId), era(at)]) };
  }

  function follow(chat: OpenChat): BetweenChat {
    const listeners = new Set<() => void>();
    let view: BetweenView = NONE, key: string | null = null, kept: Kept[] = [], next = 0, name = "", behind = false, why: Missing | null = null, whyName: string | null = null;
    let run = 0, reading = false, again = false, off = () => {};
    /** The desktop's own cards of the turns that are read, by id, as long as it holds the same events. */
    let had: { of: unknown; ids: ReadonlySet<string> } = { of: null, ids: new Set() };
    const here = (): ReadonlySet<string> => {
      const r = chat.record();
      if (had.of !== r) had = { of: r, ids: new Set([...r.stored, ...r.turns.flatMap((t) => r.list(t.id))].flatMap((e) => (e.type === ACTIVITY ? [String((e as unknown as { id?: unknown }).id)] : []))) };
      return had.ids;
    };
    const clear = () => { key = null; kept = []; next = 0; behind = false; why = null; };

    const show = () => {
      const b = bind(chat);
      if (typeof b === "string" ? b !== "wait" : b.key !== key) { if (key !== null || kept.length || why) clear(); }
      let now: BetweenView = b === "unsure" ? { k: "may", why: "unsure", name: null } : NONE;
      if (typeof b !== "string" && b.key === key) {
        const ids = here(), rows = kept.filter((c) => c.seq >= b.upto && !ids.has(c.id)), first = kept.find((c) => ids.has(c.id))?.seq ?? Infinity;
        if (rows.length) now = { k: "cards", rows: rows.map((c) => c.row), name, behind: behind || why !== null, also: chat.getSnapshot().older !== "none" && rows.some((c) => c.seq < first) };
        else if (why) now = { k: "may", why, name: whyName };
      }
      if (sign(now) === sign(view)) return;
      view = now;
      for (const l of [...listeners]) l();
    };

    async function read(): Promise<void> {
      const b = bind(chat), mine = run, awake = rests;
      if (typeof b === "string" || chat.getSnapshot().link !== "online") return show();
      if (b.key !== key) { clear(); key = b.key; next = b.upto; show(); }
      if (b.upto > next) { next = b.upto; kept = kept.filter((c) => c.seq >= next); }
      /** Asked after each answer: the same screen, the same chat there, and nobody heard of a change. */
      const still = () => { if (mine !== run || away || awake !== rests) return false; const x = bind(chat); return typeof x !== "string" && x.key === b.key && key === b.key; };
      const end = (w: Missing, n: string | null, drop: boolean) => { if (drop) { kept = []; next = b.upto; behind = false; } why = w; whyName = n; show(); };
      const failed = (p: Problem, n: string) => {
        if (p.kind === "not_paired" || removedThere(p)) return end("unpaired", n, true);
        if (p.kind === "access" || p.kind === "refused") return end("access", n, true);
        // Another machine at its address, or no such Butler's chat of ours there.
        if (p.kind === "wrong_machine" || p.kind === "address" || p.kind === "not_found") return end("unsure", n, true);
        return end(p.kind === "unreachable" ? "offline" : "unread", n, false);
      };
      const paired = (await app.machines()).filter((m) => m.id === b.node);
      if (!still()) return;
      if (paired.length !== 1) return end("unpaired", null, true);
      const there = app.desktop(b.node), hello = await there.connect(), called = paired[0]!.name;
      if (!still()) return;
      if (!hello.ok) return failed(hello.problem, called);
      if (hello.value.rights.level !== "admin") return end("access", called, true);
      const row = await there.brief(b.chat);
      if (!still()) return;
      if (!row.ok) return failed(row.problem, called);
      if (row.value.id !== b.chat || (row.value as { butler?: unknown }).butler !== true || row.value.origin !== `node:${chat.nodeId}` || isCopy(row.value)) return end("unsure", called, true);
      name = called;
      for (let n = 0; n < PAGES; n++) {
        const got = await there.betweenCards(b.chat, next);
        if (!still()) return;
        if (!got.ok) return failed(got.problem, called);
        const skew = clock.now() / 1000 - got.value.now, page = got.value.cards.slice(0, PAGE), from = next;
        for (const c of page) {
          // Anything out of its order isn't the answer to this question.
          if (!isObject(c) || typeof c.seq !== "number" || !Number.isSafeInteger(c.seq) || c.seq < next) return end("unread", called, false);
          next = c.seq + 1;
          if (!isId(c.id) || kept.some((k) => k.id === c.id)) continue;
          const card = rowOf(c, typeof c.at === "number" && Number.isFinite(c.at + skew) ? Math.min(c.at + skew, clock.now() / 1000) : null);
          if (card) kept.push({ seq: c.seq, id: c.id, row: card });
        }
        if (kept.length > MOST) kept = kept.slice(-MOST);
        why = null;
        behind = page.length === PAGE && next > from;     // the next look goes on from there
        if (!behind) break;
      }
      show();
    }
    const look = () => {
      if (!listeners.size || away) return;
      if (reading) { again = true; return; }
      reading = true;
      void read().catch(() => { /* this phone's own list of pairings: the next look asks again */ }).then(() => { reading = false; if (again) { again = false; look(); } });
    };
    /** Something may stand otherwise. Only another chat there, or the same one by a new grant, is worth a read before its time. */
    const heard = () => { show(); const b = bind(chat); if (typeof b !== "string" && b.key !== key && chat.getSnapshot().link === "online") look(); };
    const each = { heard, look };
    async function loop(mine: number) { while (mine === run) { look(); await clock.sleep(EVERY_MS); } }

    return {
      get: () => view,
      subscribe(l) {
        listeners.add(l);
        if (listeners.size === 1) {
          open.add(each);
          off = chat.subscribe(heard);
          void loop(++run);
        }
        return () => {
          if (!listeners.delete(l) || listeners.size) return;
          run++; off(); open.delete(each); clear(); view = NONE;
        };
      },
    };
  }

  return {
    of(chat) { let x = made.get(chat); if (!x) made.set(chat, x = follow(chat)); return x; },
    learn(nodeId, rows) {
      if (!rows) lists.delete(nodeId);
      else lists.set(nodeId, new Map(rows.flatMap((c) => { const r = c as Chat & { butler?: unknown; node_session?: unknown }; return r.butler === true && !isCopy(c) && isId(c.node) && isId(r.node_session) ? [[c.id, { node: c.node, chat: r.node_session }] as const] : []; })));
      for (const x of [...open]) x.heard();
    },
    lost(nodeId, ended = false) {
      if (nodeId === null) { all++; lists.clear(); } else { eras.set(nodeId, (eras.get(nodeId) ?? 0) + 1); if (ended) lists.delete(nodeId); }
      for (const x of [...open]) x.heard();
    },
    rest(on) { away = on; rests++; if (!on) for (const x of [...open]) x.look(); },
  };
}
