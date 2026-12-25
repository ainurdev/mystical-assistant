/**
 * What each chat runs in, as its desktop last said, and whether the person has to look at that
 * before anything more is sent there.
 *
 * The chat's own page leaves out a mode its profile decides, and at `run` there is no page at
 * all, so `controls.settings` is asked. When a change may have landed differently from what was
 * shown (a profile that came along with a refused send, a lost reply, a profile somebody
 * loosened meanwhile), the mode shown until then is thrown away and `ask` is raised. Until the
 * person has said yes to the mode that was read, or picked one that was then confirmed, sends
 * and queued prompts are refused here and drafts stay. Nothing is repeated or put back by itself,
 * and a read that fails leaves the mode unknown, never the old one.
 *
 * After a move to another agent, sure or not, the question is also who runs the chat (`who`): both
 * have to be read anew before there is anything to say yes to. Only `accept` settles that one, and
 * only for the agent, login and mode that stood on the screen.
 *
 * What may not leave because of such a change is decided in one place, `holds` (shared/profiles),
 * which is stored on the phone. This file adds the question to it, and only a yes given here after
 * a read that is late enough ends one. Stopping a turn is never held back.
 */
import type { Chat, SessionControls } from "../../../shared/node/index.ts";
import { sameRunner, type Who } from "./agent.ts";
import type { Holds } from "../../../shared/profiles/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { createStore, type Store } from "./store.ts";

export interface Running { model: string | null; mode: string | null; effort: string | null }
export interface ModeView {
  /** `of`: the chat as the screen had it then. Once that is read anew its page may know better. */
  known: (Running & { profile?: string | null; of: Chat | null }) | null;
  /** `who`: set when the agent is in question too, and null until that was read. */
  ask: { why: string; state: "reading" | "read" | "unread"; who?: Who | null } | null;
  /** It was changed from here, so a mode remembered from before no longer counts. */
  touched: boolean;
  /** Its agent, login or profile is being changed from this phone right now. */
  moving: boolean;
  /** Held like `moving`, but only because this phone couldn't read what an earlier run left: whether anything is pending isn't known. */
  unread: boolean;
  /** No answer came back on such a change, and until then (epoch ms) it can still arrive. What is read before that settles nothing. */
  until: number | null;
}
const NONE: ModeView = { known: null, ask: null, touched: false, moving: false, unread: false, until: null };
/** A new start reads it again. Stopping a turn needs none of it. */
export const UNCONFIRMED = "This phone can't confirm whether a change to this chat is pending. If this stays, reopen the app.";
const CHANGED = "This chat's agent, login or profile may have been changed from this phone.";
/** What a review said the chat would run in. */
export interface Expected { who: Who; mode: string | null }

export interface Modes {
  of(nodeId: string, chatId: string): Store<ModeView>;
  read(nodeId: string, chatId: string, of?: Chat | null): Promise<void>;
  /** After a write: what the desktop has now. `settled`: the mode is the one the person picked. */
  learn(nodeId: string, chat: Chat, now: Running & { profile?: string | null }, settled: boolean): void;
  /** The person has to look first. `now`: what was read already; null when that failed; left out, it is read here. `agent`: who runs it is in question too, and `seen` is what was already read of that after the change. `expect`: what the person already said yes to in the review. Read anew and found exactly so, it isn't asked a second time. */
  raise(nodeId: string, chatId: string, why: string, now?: (Running & { profile?: string | null }) | null, agent?: { seen: Who | null; expect?: Expected | null }): Promise<void>;
  /** "Go on in this mode", for the mode on screen, and for who ran it there when that is asked too. Both are read once more, and others are asked about anew. */
  accept(nodeId: string, chatId: string, mode: string, who?: Who | null): Promise<void>;
  /** The holds changed: shows it in that chat, or in all that were opened of that desktop, or in all. */
  sync(nodeId?: string, chatId?: string): void;
  /** The chats of a desktop that a screen has asked about. */
  opened(nodeId: string): string[];
  /** Why nothing may be sent to this chat now. */
  blocked(nodeId: string, chatId: string): string | null;
  forget(nodeId: string): void;
}

/** `identity`: null when it can't be told, undefined when that desktop's lists leave the chat out. */
export function createModes(controls: (nodeId: string) => Pick<SessionControls, "settings">, identity: (nodeId: string, chatId: string) => Promise<Who | null | undefined>, holds: Holds, clock: () => number = Date.now): Modes {
  type Live = ReturnType<typeof createStore<ModeView>> & { nodeId: string; chatId: string; turn: number; seen: Who | null; expect: Expected | null; readAt: number };
  const all = new Map<string, Live>();
  const at = (nodeId: string, chatId: string): Live => {
    const key = `${nodeId}/${chatId}`;
    let m = all.get(key);
    if (!m) {
      all.set(key, m = Object.assign(createStore(NONE), { nodeId, chatId, turn: 0, seen: null, expect: null, readAt: -Infinity }));
      place(m);
    }
    return m;
  };
  const waits = (nodeId: string, chatId: string) => holds.blocked(nodeId, chatId)?.state === "wait";
  /** The question a hold needs, where none is there yet. */
  function place(m: Live): void {
    const b = holds.blocked(m.nodeId, m.chatId), v = m.get(), moving = b?.state === "wait" && b.until === null, until = b?.state === "wait" ? b.until : null, unread = moving && holds.unread();
    let { ask } = v;
    if (b && !moving && ask?.who === undefined) ask = { why: ask?.why ?? CHANGED, state: "unread", who: null };
    if (b?.state === "wait" && ask?.state === "read") ask = { ...ask, state: "unread" };
    if (moving !== v.moving || unread !== v.unread || until !== v.until || ask !== v.ask) m.set({ ...v, moving, unread, until, ask });
  }
  async function read(nodeId: string, chatId: string, of: Chat | null = null): Promise<void> {
    const m = at(nodeId, chatId), mine = ++m.turn, { ask } = m.get();
    const agent = !!ask && ask.who !== undefined, started = clock();
    m.readAt = started;
    if (ask) m.set({ ...m.get(), known: null, ask: { ...ask, state: "reading", ...(agent ? { who: null } : {}) } });
    const [got, is] = await Promise.all([controls(nodeId).settings(chatId), agent ? identity(nodeId, chatId) : null]);
    if (mine !== m.turn) return;
    // The lists leave out a chat not used for 30 days. What its move read back stands in for them.
    const now = m.get(), who = is === undefined ? m.seen : is;
    m.set({ ...now, known: got.ok ? { model: got.value.model, mode: got.value.permissionMode, effort: got.value.effort, of, ...(agent && who ? { profile: who.profile } : {}) } : null,
      ask: now.ask && { ...now.ask, state: got.ok && got.value.permissionMode && (!agent || who) && !waits(nodeId, chatId) ? "read" : "unread", ...(agent ? { who } : {}) } });
    place(m);
    const { ask: then, known } = m.get(), { expect } = m;
    if (!expect || then?.state !== "read") return;
    m.expect = null;
    const same = sameRunner(expect.who, then.who ?? null) && expect.who.profile === then.who?.profile && known?.mode === expect.mode;
    if (same && holds.agreed(nodeId, chatId, started)) m.set({ ...m.get(), ask: null });
  }
  return {
    of: at, read,
    learn(nodeId, chat, now, settled) {
      const m = at(nodeId, chat.id), was = m.get();
      m.turn++;
      m.set({ ...was, known: { ...now, of: chat }, ask: settled && was.ask?.who === undefined ? null : was.ask && { ...was.ask, state: now.mode && was.ask.who !== null ? "read" : "unread" }, touched: true });
      place(m);
    },
    async raise(nodeId, chatId, why, now, agent) {
      const m = at(nodeId, chatId);
      const who = agent ? agent.seen : m.get().ask?.who === undefined ? undefined : null; // a question about the agent stays one
      m.turn++;
      m.seen = now === undefined ? who ?? null : null;
      m.expect = agent?.expect ?? null;
      m.set({ ...m.get(), known: now ? { ...now, of: null } : null, ask: { why, state: now === undefined ? "reading" : now?.mode && who !== null ? "read" : "unread", ...(who !== undefined ? { who } : {}) }, touched: true });
      place(m);
      if (now === undefined) await read(nodeId, chatId);
    },
    async accept(nodeId, chatId, mode, shown) {
      const m = at(nodeId, chatId);
      const was = m.get().ask;
      if (was?.state !== "read" || m.get().known?.mode !== mode || (was.who && !sameRunner(was.who, shown ?? null))) return;
      await read(nodeId, chatId);
      const { ask, known } = m.get();
      if (ask?.state !== "read") return;
      const other = !!was.who && !sameRunner(was.who, ask.who ?? null);
      const yes = known?.mode === mode && !other;
      // Only a read that began once nothing could arrive any more ends a hold.
      if (yes && holds.blocked(nodeId, chatId) && !holds.agreed(nodeId, chatId, m.readAt)) return place(m);
      m.set({ ...m.get(), ask: yes ? null : { ...ask, why: other ? "The agent or login changed again." : "The mode changed again." } });
      place(m);
    },
    sync(nodeId, chatId) { for (const m of all.values()) if ((nodeId === undefined || m.nodeId === nodeId) && (chatId === undefined || m.chatId === chatId)) place(m); },
    opened: (nodeId) => [...all.values()].filter((m) => m.nodeId === nodeId).map((m) => m.chatId),
    blocked(nodeId, chatId) {
      const b = holds.blocked(nodeId, chatId), ask = all.get(`${nodeId}/${chatId}`)?.get().ask ?? null;
      if (b?.state === "wait" && b.until === null) return holds.unread() ? UNCONFIRMED : "This chat's profile or agent is being changed right now. Wait until that is done.";
      if (b?.state === "wait") return `A change to this chat's agent, login or profile may still arrive. Wait ${inMinutes(b.until! - clock())}, then open the mode beside your message and say how to go on.`;
      if (b && !ask) return "This chat may run on another agent or login now. Open the mode beside your message and say how to go on.";
      if (ask && ask.who !== undefined) return `This chat may run on another agent or login now. Open the mode beside your message ${ask.state === "read" ? "and say how to go on" : "to read it again"}.`;
      return !ask ? null : ask.state === "read" ? "This chat's mode may not be the one you saw. Open the mode beside your message and say how to go on."
        : "It isn't known which mode this chat is in now. Open the mode beside your message to read it again.";
    },
    forget(nodeId) { holds.forget(nodeId); for (const m of all.values()) if (m.nodeId === nodeId) { m.turn++; m.seen = null; m.expect = null; m.set(NONE); } },
  };
}
export const inMinutes = (ms: number): string => { const n = Math.max(1, Math.ceil(ms / 60_000)); return n === 1 ? "a minute" : `${n} minutes`; };

/** What to show. `now` false: what it was when last said. */
export function shownRun(now: Pick<Snapshot, "chat" | "mode">, view: ModeView, row: Chat | null): Running & { profile: string | null; now: boolean } {
  const { chat, mode } = now, { known: k, ask } = view;
  const profile = chat?.profile_id ?? null, page = { model: chat?.model ?? row?.model ?? null, effort: chat?.effort ?? row?.effort ?? null, profile };
  if (ask && ask.state !== "read") return { ...page, mode: null, now: true };
  // An editor's chat that never ran here: its settings name a mode that its first message won't have.
  if (!ask && mode.now && mode.editor && mode.id === null) return { ...page, mode: null, now: true };
  if (k && (ask || k.of === chat || !mode.now || mode.id === null)) return { model: k.model, mode: k.mode, effort: k.effort, profile: k.profile !== undefined && (ask || k.of === chat) ? k.profile : profile, now: true };
  if (view.touched && (!mode.now || mode.id === null)) return { ...page, mode: null, now: true };
  return { ...page, mode: mode.id ?? row?.permission_mode ?? null, now: mode.now };
}
