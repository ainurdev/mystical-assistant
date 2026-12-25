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
 * only for the agent, login and mode that stood on the screen. While a move is on its way (`hold`)
 * nothing leaves at all, whatever screen is open. Stopping a turn is never held back.
 */
import type { Chat, SessionControls } from "../../../shared/node/index.ts";
import { sameRunner, type Who } from "./agent.ts";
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
}
const NONE: ModeView = { known: null, ask: null, touched: false, moving: false };

export interface Modes {
  of(nodeId: string, chatId: string): Store<ModeView>;
  read(nodeId: string, chatId: string, of?: Chat | null): Promise<void>;
  /** After a write: what the desktop has now. `settled`: the mode is the one the person picked. */
  learn(nodeId: string, chat: Chat, now: Running & { profile?: string | null }, settled: boolean): void;
  /** The person has to look first. `now`: what was read already; null when that failed; left out, it is read here. `agent`: who runs it is in question too, and `seen` is what was already read of that after the change. */
  raise(nodeId: string, chatId: string, why: string, now?: (Running & { profile?: string | null }) | null, agent?: { seen: Who | null }): Promise<void>;
  /** "Go on in this mode", for the mode on screen, and for who ran it there when that is asked too. Both are read once more, and others are asked about anew. */
  accept(nodeId: string, chatId: string, mode: string, who?: Who | null): Promise<void>;
  /** Nothing is sent or queued there until the returned function is called. Take it before the write. */
  hold(nodeId: string, chatId: string): () => void;
  /** Why nothing may be sent to this chat now. */
  blocked(nodeId: string, chatId: string): string | null;
  forget(nodeId: string): void;
}

/** `identity`: null when it can't be told, undefined when that desktop's lists leave the chat out. */
export function createModes(controls: (nodeId: string) => Pick<SessionControls, "settings">, identity: (nodeId: string, chatId: string) => Promise<Who | null | undefined>): Modes {
  type Live = ReturnType<typeof createStore<ModeView>> & { turn: number; seen: Who | null; holds: Set<object> };
  const all = new Map<string, Live>();
  const at = (nodeId: string, chatId: string): Live => {
    const key = `${nodeId}/${chatId}`;
    let m = all.get(key);
    if (!m) all.set(key, m = Object.assign(createStore(NONE), { turn: 0, seen: null, holds: new Set<object>() }));
    return m;
  };
  async function read(nodeId: string, chatId: string, of: Chat | null = null): Promise<void> {
    const m = at(nodeId, chatId), mine = ++m.turn, { ask } = m.get();
    const agent = !!ask && ask.who !== undefined;
    if (ask) m.set({ ...m.get(), known: null, ask: { ...ask, state: "reading", ...(agent ? { who: null } : {}) } });
    const [got, is] = await Promise.all([controls(nodeId).settings(chatId), agent ? identity(nodeId, chatId) : null]);
    if (mine !== m.turn) return;
    // The lists leave out a chat not used for 30 days. What its move read back stands in for them.
    const now = m.get(), who = is === undefined ? m.seen : is;
    m.set({ ...now, known: got.ok ? { model: got.value.model, mode: got.value.permissionMode, effort: got.value.effort, of, ...(agent && who ? { profile: who.profile } : {}) } : null,
      ask: now.ask && { ...now.ask, state: got.ok && got.value.permissionMode && (!agent || who) ? "read" : "unread", ...(agent ? { who } : {}) } });
  }
  return {
    of: at, read,
    learn(nodeId, chat, now, settled) {
      const m = at(nodeId, chat.id), was = m.get();
      m.turn++;
      m.set({ ...was, known: { ...now, of: chat }, ask: settled && was.ask?.who === undefined ? null : was.ask && { ...was.ask, state: now.mode && was.ask.who !== null ? "read" : "unread" }, touched: true });
    },
    async raise(nodeId, chatId, why, now, agent) {
      const m = at(nodeId, chatId);
      const who = agent ? agent.seen : m.get().ask?.who === undefined ? undefined : null; // a question about the agent stays one
      m.turn++;
      m.seen = now === undefined ? who ?? null : null;
      m.set({ ...m.get(), known: now ? { ...now, of: null } : null, ask: { why, state: now === undefined ? "reading" : now?.mode && who !== null ? "read" : "unread", ...(who !== undefined ? { who } : {}) }, touched: true });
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
      m.set({ ...m.get(), ask: known?.mode === mode && !other ? null : { ...ask, why: other ? "The agent or login changed again." : "The mode changed again." } });
    },
    hold(nodeId, chatId) {
      const m = at(nodeId, chatId), mine = {};
      m.holds.add(mine);
      m.set({ ...m.get(), moving: true });
      return () => { if (m.holds.delete(mine)) m.set({ ...m.get(), moving: m.holds.size > 0 }); };
    },
    blocked(nodeId, chatId) {
      const { ask, moving } = at(nodeId, chatId).get();
      if (moving) return "This chat's profile or agent is being changed right now. Wait until that is done.";
      if (ask && ask.who !== undefined) return `This chat may run on another agent or login now. Open the mode beside your message ${ask.state === "read" ? "and say how to go on" : "to read it again"}.`;
      return !ask ? null : ask.state === "read" ? "This chat's mode may not be the one you saw. Open the mode beside your message and say how to go on."
        : "It isn't known which mode this chat is in now. Open the mode beside your message to read it again.";
    },
    forget(nodeId) { for (const [key, m] of all) if (key.startsWith(`${nodeId}/`)) { m.turn++; m.seen = null; m.holds.clear(); m.set(NONE); } },
  };
}

/** What to show. `now` false: what it was when last said. */
export function shownRun(now: Pick<Snapshot, "chat" | "mode">, view: ModeView, row: Chat | null): Running & { profile: string | null; now: boolean } {
  const { chat, mode } = now, { known: k, ask } = view;
  const profile = chat?.profile_id ?? null, page = { model: chat?.model ?? row?.model ?? null, effort: chat?.effort ?? row?.effort ?? null, profile };
  if (ask && ask.state !== "read") return { ...page, mode: null, now: true };
  if (k && (ask || k.of === chat || !mode.now || mode.id === null)) return { model: k.model, mode: k.mode, effort: k.effort, profile: k.profile !== undefined && (ask || k.of === chat) ? k.profile : profile, now: true };
  if (view.touched && (!mode.now || mode.id === null)) return { ...page, mode: null, now: true };
  return { ...page, mode: mode.id ?? row?.permission_mode ?? null, now: mode.now };
}
