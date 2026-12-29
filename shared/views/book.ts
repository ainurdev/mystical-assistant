/**
 * What this phone knows of the views a project keeps and a chat drew, per desktop and chat.
 *
 * In memory only, and gone at once when the desktop says this phone may no longer read it, when
 * another machine answers, or when the pairing ends. An answer that was still on its way then is
 * dropped. Silence erases nothing: the lists stay and say they are the last known.
 *
 * Writing. The desktop knows no key for a kept view: the same request twice is two files. So
 * nothing here sends a write a second time. Before each write it asks who answers, at which level,
 * and reads both lists again. It goes on only when the view is still the one that was reviewed, and
 * keeps nothing twice from one chat. When a reply is lost it reads the lists once more and says what
 * it found there. If they don't show it, a person has to ask again, with `again`.
 */
import type { Level, NodeLink } from "../node/index.ts";
import { createViewsClient, endsAccess, no, notDone, type ViewsClient, type ViewsProblem, type ViewsResult } from "./client.ts";
import { readView, sameView, type Read } from "./read.ts";
import { MAX_KEPT, type DiffMode } from "./wire.ts";

export interface Kept {
  id: string;
  /** As the desktop has it: what a check for change compares. Draw `view()`. */
  raw: Record<string, unknown>;
  view: () => Read;
  from: { id: string; title: string | null } | null;
}
export interface Drawn { seq: number; at: number; raw: Record<string, unknown>; view: () => Read; /** The kept view that holds it, kept from this chat. */ kept: string | null }
export interface ChatViews {
  /** Null: not asked yet, or not known any more. */
  level: Level | null;
  kept: readonly Kept[] | null;
  drawn: readonly Drawn[] | null;
  /** How the desktop opens a code change. */
  diffMode: DiffMode | null;
  /** Epoch ms of the last whole reading. */
  at: number | null;
  /** The last look found all of it. False: these are the last known. */
  fresh: boolean;
  looking: boolean;
  problem: ViewsProblem | null;
  /** A write on its way to this desktop. */
  busy: "keep" | "remove" | null;
}
const NOTHING: ChatViews = { level: null, kept: null, drawn: null, diffMode: null, at: null, fresh: false, looking: false, problem: null, busy: null };

export type KeepDone = { id: string; /** It was there already; nothing was sent. */ already: boolean };
export interface ViewsBook {
  get(nodeId: string, chatId: string): ChatViews;
  subscribe(changed: () => void): () => void;
  /** Reads both lists. Needs admin. */
  refresh(nodeId: string, chatId: string): Promise<void>;
  /** Keep a view this chat drew. `raw`: the event as it came. After a lost reply `again` is a person's second yes. */
  keep(nodeId: string, chatId: string, raw: unknown, o?: { again?: boolean }): Promise<ViewsResult<KeepDone>>;
  /** Remove the kept view that was reviewed, and only if the desktop still has exactly that one. */
  remove(nodeId: string, chatId: string, reviewed: Kept): Promise<ViewsResult<{ already: boolean }>>;
  /** The app learned this phone's level there some other way. Null: no longer known. */
  saw(nodeId: string, level: Level | null): void;
  forget(nodeId: string): void;
  forgetAll(): void;
}

export function createViewsBook(link: NodeLink, now: () => number = Date.now): ViewsBook {
  interface Desk { client: ViewsClient; chats: Map<string, ChatViews>; busy: ChatViews["busy"]; unclear: { chatId: string; raw: unknown }[]; asked: Map<string, number> }
  const desks = new Map<string, Desk>(), heard = new Set<() => void>();
  const tell = () => heard.forEach((f) => f());
  const desk = (nodeId: string): Desk => {
    let d = desks.get(nodeId);
    if (!d) desks.set(nodeId, d = { client: createViewsClient(link, nodeId), chats: new Map(), busy: null, unclear: [], asked: new Map() });
    return d;
  };
  /** False once the desktop was forgotten: what comes back then belongs to nobody. */
  const still = (nodeId: string, d: Desk) => desks.get(nodeId) === d;
  const put = (d: Desk, chatId: string, more: Partial<ChatViews>) => { d.chats.set(chatId, { ...(d.chats.get(chatId) ?? NOTHING), ...more }); tell(); };
  const setBusy = (d: Desk, busy: ChatViews["busy"]) => { d.busy = busy; for (const [id, c] of d.chats) d.chats.set(id, { ...c, busy }); tell(); };
  /** Everything of that desktop, in every chat, and any answer still on its way. */
  function drop(nodeId: string, d: Desk, level: Level | null, problem: ViewsProblem | null) {
    const busy = d.busy, ids = [...d.chats.keys()], next: Desk = { client: d.client, chats: new Map(ids.map((id) => [id, { ...NOTHING, level, problem, busy }])), busy, unclear: [], asked: new Map() };
    desks.set(nodeId, next);
    tell();
  }
  const once = <T,>(f: () => T): (() => T) => { let v: { v: T } | null = null; return () => (v ??= { v: f() }).v; };

  type Lists = { kept: Kept[]; drawn: Drawn[] };
  async function lists(d: Desk, chatId: string): Promise<ViewsResult<Lists>> {
    // The chat's own first: for a chat that isn't there the other one answers an empty list, which would read as "nothing kept".
    const made = await d.client.drawn(chatId);
    if (!made.ok) return made;
    const had = await d.client.kept(chatId);
    if (!had.ok) return had;
    const kept = had.value.map((k): Kept => ({ id: k.id, raw: k.view, view: once(() => readView(k.view)), from: k.session === undefined ? null : { id: k.session, title: k.chat ?? null } }));
    // The desktop's own `saved` misses a view with whole numbers that was kept from a browser or a phone (it wrote 5.0 and gets 5 back), so compare here.
    const drawn = made.value.map((v): Drawn => ({ seq: v.seq, at: v.at, raw: v.view, view: once(() => readView(v.view)), kept: kept.find((k) => k.from?.id === chatId && sameView(k.raw, v.view))?.id ?? null }));
    return { ok: true, value: { kept, drawn } };
  }
  /** Who answers there and whether this phone may do this, then both lists. */
  async function look(d: Desk, chatId: string): Promise<ViewsResult<Lists>> {
    const level = await d.client.level();
    if (!level.ok) return level;
    if (level.value !== "admin") return no({ kind: "access", message: `this device's access (${level.value}) doesn't include that` });
    return lists(d, chatId);
  }
  /** Puts what a look found in its place. Null: the desktop was forgotten or cleared meanwhile. */
  function took(nodeId: string, d: Desk, chatId: string, got: ViewsResult<Lists>): ViewsResult<Lists> | null {
    if (!still(nodeId, d)) return null;
    if (got.ok) put(d, chatId, { level: "admin", ...got.value, at: now(), fresh: true, problem: null });
    else if (endsAccess(got.problem)) drop(nodeId, d, null, got.problem);
    else if (got.problem.kind === "unavailable") put(d, chatId, { kept: null, drawn: null, fresh: false, problem: got.problem });
    else put(d, chatId, { fresh: false, problem: got.problem });
    return got;
  }
  /** One write at a time to a desktop, from the check before it to what came of it. */
  async function write<T>(nodeId: string, what: "keep" | "remove", act: (d: Desk) => Promise<ViewsResult<T>>): Promise<ViewsResult<T>> {
    const d = desk(nodeId);
    if (d.busy) return notDone("busy");
    setBusy(d, what);
    try {
      return await act(d);
    } finally {
      // After a drop the desk is another object that took `busy` along.
      const at = desks.get(nodeId);
      if (at?.busy === what && at.client === d.client) setBusy(at, null);
    }
  }

  return {
    get: (nodeId, chatId) => desks.get(nodeId)?.chats.get(chatId) ?? NOTHING,
    subscribe(f) { heard.add(f); return () => { heard.delete(f); }; },
    async refresh(nodeId, chatId) {
      const d = desk(nodeId), turn = (d.asked.get(chatId) ?? 0) + 1;
      d.asked.set(chatId, turn);
      put(d, chatId, { looking: true, busy: d.busy });
      const level = await d.client.level();
      if (!still(nodeId, d) || d.asked.get(chatId) !== turn) return;
      if (level.ok && level.value !== "admin") return drop(nodeId, d, level.value, null);
      const got = level.ok ? await lists(d, chatId) : level;
      if (!still(nodeId, d) || d.asked.get(chatId) !== turn) return;
      took(nodeId, d, chatId, got);
      if (!still(nodeId, d)) return;
      put(d, chatId, { looking: false });
      if (!got.ok) return;
      const mode = await d.client.diffMode();
      if (still(nodeId, d) && mode.ok) put(d, chatId, { diffMode: mode.value });
    },
    keep: (nodeId, chatId, raw, o = {}) => write<KeepDone>(nodeId, "keep", async (d) => {
      d.asked.set(chatId, (d.asked.get(chatId) ?? 0) + 1);     // an older look must not overwrite what this one finds
      const before = took(nodeId, d, chatId, await look(d, chatId));
      if (before) put(d, chatId, { looking: false });
      if (!before) return notDone("left");
      if (!before.ok) return before;
      const mine = before.value.drawn.find((v) => sameView(v.raw, raw)), open = d.unclear.findIndex((u) => u.chatId === chatId && sameView(u.raw, raw));
      if (!mine) return notDone("not_listed");
      if (mine.kept) { if (open >= 0) d.unclear.splice(open, 1); return { ok: true, value: { id: mine.kept, already: true } }; }
      if (open >= 0 && !o.again) return notDone("look");
      if (before.value.kept.length >= MAX_KEPT) return notDone("full");
      const had = new Set(before.value.kept.map((k) => k.id)), sent = await d.client.keep(chatId, mine.raw);
      if (!still(nodeId, d)) return notDone("left");
      if (!sent.ok && endsAccess(sent.problem)) { drop(nodeId, d, null, sent.problem); return sent; }
      if (!sent.ok && sent.problem.kind !== "uncertain") return sent;
      // Reading, never sending again.
      const after = took(nodeId, d, chatId, await look(d, chatId));
      if (sent.ok) return { ok: true, value: { id: sent.value, already: false } };
      const found = after?.ok ? after.value.kept.find((k) => !had.has(k.id) && k.from?.id === chatId && sameView(k.raw, mine.raw)) : undefined;
      if (found) return { ok: true, value: { id: found.id, already: false } };
      if (still(nodeId, d) && open < 0) d.unclear.push({ chatId, raw: mine.raw });
      return sent;
    }),
    remove: (nodeId, chatId, reviewed) => write<{ already: boolean }>(nodeId, "remove", async (d) => {
      d.asked.set(chatId, (d.asked.get(chatId) ?? 0) + 1);
      const before = took(nodeId, d, chatId, await look(d, chatId));
      if (before) put(d, chatId, { looking: false });
      if (!before) return notDone("left");
      if (!before.ok) return before;
      const there = before.value.kept.find((k) => k.id === reviewed.id);
      if (!there) return notDone("gone");
      if (!sameView(there.raw, reviewed.raw) || there.from?.id !== reviewed.from?.id) return notDone("changed");
      const sent = await d.client.remove(chatId, there.id);
      if (!still(nodeId, d)) return notDone("left");
      if (!sent.ok && endsAccess(sent.problem)) { drop(nodeId, d, null, sent.problem); return sent; }
      const missing = !sent.ok && sent.problem.kind === "unavailable" && sent.problem.why === "missing";
      if (!sent.ok && !missing && sent.problem.kind !== "uncertain") return sent;
      const after = took(nodeId, d, chatId, await look(d, chatId));
      if (sent.ok) return { ok: true, value: { already: false } };
      return after?.ok && !after.value.kept.some((k) => k.id === reviewed.id) ? { ok: true, value: { already: missing } } : sent;
    }),
    // A level below that also ends a look or a write on its way, of which nothing is here yet.
    saw(nodeId, level) { const d = desks.get(nodeId); if (d && level !== "admin" && (level !== null || [...d.chats.values()].some((c) => c.level === "admin" || c.kept || c.drawn))) drop(nodeId, d, level, null); },
    forget(nodeId) { if (desks.delete(nodeId)) tell(); },
    forgetAll() { if (desks.size) { desks.clear(); tell(); } },
  };
}

/** A problem as a person reads it. */
export function sayViewsProblem(p: ViewsProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} doesn't answer. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't confirm it, and its list doesn't show it. It may still have been done. Look again before you repeat it.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Its views were taken off this phone.`;
    case "address": return `${desktop}'s address needs a look in its connection settings.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone.` : p.why === "network" ? `${desktop} lets this phone in only over another network.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than two minutes apart.` : `${desktop} didn't accept this phone's signature.`;
    case "access": return `Kept views need full access to ${desktop}. You can give it there, under Paired devices.`;
    case "unavailable": return p.why === "off" ? `Kept views are part of Experimental, which is off on ${desktop}.` : `${desktop} doesn't have this chat any more, or is too old to keep views.`;
    case "not_done": return {
      busy: "Something else is still being saved. Wait for it to finish.", changed: `${desktop} has another view under that name now, so nothing was removed. Look at it again.`,
      gone: "That view was already removed. Nothing was sent.", not_listed: `${desktop} doesn't list this view for the chat, so nothing was kept. If the turn still runs, try again when it has ended.`,
      full: `This project already keeps ${MAX_KEPT} views. Remove some first.`, left: `The connection to ${desktop} changed meanwhile. Look at its list to see what was done.`,
      look: `The last try wasn't confirmed, and ${desktop}'s list doesn't show it. Keeping it again could make a second copy.`,
    }[p.why];
    case "not_found": case "conflict": case "invalid": return `${desktop} refused: ${p.message}`;
    default: return `${desktop} gave an answer this app can't use: ${p.message}`;
  }
}
