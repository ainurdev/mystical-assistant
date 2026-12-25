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
 */
import type { Chat, SessionControls } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { createStore, type Store } from "./store.ts";

export interface Running { model: string | null; mode: string | null; effort: string | null }
export interface ModeView {
  /** `of`: the chat as the screen had it then. Once that is read anew its page may know better. */
  known: (Running & { profile?: string | null; of: Chat | null }) | null;
  ask: { why: string; state: "reading" | "read" | "unread" } | null;
  /** It was changed from here, so a mode remembered from before no longer counts. */
  touched: boolean;
}
const NONE: ModeView = { known: null, ask: null, touched: false };

export interface Modes {
  of(nodeId: string, chatId: string): Store<ModeView>;
  read(nodeId: string, chatId: string, of?: Chat | null): Promise<void>;
  /** After a write: what the desktop has now. `settled`: the mode is the one the person picked. */
  learn(nodeId: string, chat: Chat, now: Running & { profile?: string | null }, settled: boolean): void;
  /** The person has to look first. `now`: what was read already; null when that failed; left out, it is read here. */
  raise(nodeId: string, chatId: string, why: string, now?: (Running & { profile?: string | null }) | null): Promise<void>;
  /** "Go on in this mode", for the mode on screen. It is read once more, and another one is asked about anew. */
  accept(nodeId: string, chatId: string, mode: string): Promise<void>;
  /** Why nothing may be sent to this chat now. */
  blocked(nodeId: string, chatId: string): string | null;
  forget(nodeId: string): void;
}

export function createModes(controls: (nodeId: string) => Pick<SessionControls, "settings">): Modes {
  type Live = ReturnType<typeof createStore<ModeView>> & { turn: number };
  const all = new Map<string, Live>();
  const at = (nodeId: string, chatId: string): Live => {
    const key = `${nodeId}/${chatId}`;
    let m = all.get(key);
    if (!m) all.set(key, m = Object.assign(createStore(NONE), { turn: 0 }));
    return m;
  };
  async function read(nodeId: string, chatId: string, of: Chat | null = null): Promise<void> {
    const m = at(nodeId, chatId), mine = ++m.turn, { ask } = m.get();
    if (ask) m.set({ ...m.get(), known: null, ask: { ...ask, state: "reading" } });
    const got = await controls(nodeId).settings(chatId);
    if (mine !== m.turn) return;
    const now = m.get();
    m.set({ ...now, known: got.ok ? { model: got.value.model, mode: got.value.permissionMode, effort: got.value.effort, of } : null,
      ask: now.ask && { ...now.ask, state: got.ok && got.value.permissionMode ? "read" : "unread" } });
  }
  return {
    of: at, read,
    learn(nodeId, chat, now, settled) {
      const m = at(nodeId, chat.id), was = m.get();
      m.turn++;
      m.set({ known: { ...now, of: chat }, ask: settled ? null : was.ask && { ...was.ask, state: now.mode ? "read" : "unread" }, touched: true });
    },
    async raise(nodeId, chatId, why, now) {
      const m = at(nodeId, chatId);
      m.turn++;
      m.set({ known: now ? { ...now, of: null } : null, ask: { why, state: now === undefined ? "reading" : now?.mode ? "read" : "unread" }, touched: true });
      if (now === undefined) await read(nodeId, chatId);
    },
    async accept(nodeId, chatId, mode) {
      const m = at(nodeId, chatId);
      if (m.get().ask?.state !== "read" || m.get().known?.mode !== mode) return;
      await read(nodeId, chatId);
      const { ask, known } = m.get();
      if (ask?.state !== "read") return;
      m.set({ ...m.get(), ask: known?.mode === mode ? null : { why: "The mode changed again.", state: "read" } });
    },
    blocked(nodeId, chatId) {
      const { ask } = at(nodeId, chatId).get();
      return !ask ? null : ask.state === "read" ? "This chat's mode may not be the one you saw. Open the mode beside your message and say how to go on."
        : "It isn't known which mode this chat is in now. Open the mode beside your message to read it again.";
    },
    forget(nodeId) { for (const [key, m] of all) if (key.startsWith(`${nodeId}/`)) { m.turn++; m.set(NONE); } },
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
