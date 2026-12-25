/* Usage limits for the whole app: one client per desktop, and what is on screen of each chat's limit. No React, so
   shell/limits.check.ts runs it over the app's own link. Make it once, outside render.

   When this phone is shut out of a desktop, or its access there changes, all that was read or reviewed goes and
   nothing is read by itself any more, also not once the access is back: that takes a tap (`look`), or the chat opened
   anew. Silence is neither: the last reading stays, and it is read again as always. */
import { createDesktopClient, type Level, type NodeLink, type Problem } from "../../../shared/node/index.ts";
import { endsAccess } from "../../../shared/deviceRuns/index.ts";
import { answersKey, createLimitClient, OWN_LIMIT, shutOut, type LimitClient, type LimitOptions, type LimitProblem, type Reading } from "../../../shared/limitRecovery/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";

export interface LimitNow {
  reading: Reading | null;
  /** Of the last try. `reading` can still be the one before it. */
  problem: LimitProblem | null;
  loading: boolean;
  /** This phone was shut out, or its access changed. Nothing is read before a person asks. */
  stopped: boolean;
}
export interface LimitChat {
  get(): LimitNow;
  subscribe(changed: () => void): () => void;
  /** By a person's tap, and the only thing that ends `stopped`. */
  look(): void;
  /** Read when `key` is a new one. Null: no limit there and no page open, so nothing is kept. `said`: for a phone that may not read chats. */
  follow(key: string | null, said?: string | null): void;
  /** The app is in front again. */
  back(): void;
  /** The app left the screen: an answer under way is for nobody. */
  away(): void;
  /** What a change read back, so it needn't be asked for once more. */
  take(r: Reading): void;
  /** Its chat was closed. Opened anew it is read anew, unless this phone is shut out then. */
  close(): void;
}
export interface Limits {
  /** Exactly one for each desktop, until that is forgotten: two would overwrite each other's note of what is on its way. */
  at(nodeId: string): LimitClient;
  chat(nodeId: string, chatId: string): LimitChat;
  /** Shut out there. May be called again and again. */
  shut(nodeId: string): void;
  /** What this phone may do there, by the lists. The first word of it stops nothing, any change does. */
  saw(nodeId: string, level: Level): void;
  /** With every unpairing and every new pairing. Empties what is stored, also when nothing of it was opened in this run. */
  forget(nodeId: string): void;
}
export interface LimitsOptions extends Omit<LimitOptions, "folder"> {
  /** The app's guarded one, which is pins.link inside. */
  link: NodeLink;
  /** followAccess: `locked` holds every request, `barred` every write. */
  locked: (nodeId: string) => Problem | null;
  barred: (nodeId: string) => Problem | null;
  /** #70's `pins.mayRun`. It asks no more once `still` says no. */
  folder: (nodeId: string, chatId: string, still: () => boolean) => ReturnType<LimitOptions["folder"]>;
}

const EMPTY = { reading: null, problem: null, loading: false } as const;

/** What of an open chat makes its limit worth a look, and the word that changes with every news of it. A teammate's chat, or one nobody can place, never is. */
export function limitNews(now: Pick<Snapshot, "access" | "received" | "limit" | "turn"> | null, o: { limited: boolean; paging: boolean; seq: number }): { worth: boolean; key: string | null; said: string | null } {
  const ours = !!now && !now.received && ["drive", "read", "mirror"].includes(now.access), worth = ours && (!!now.limit || o.limited);
  return { worth, key: ours && (worth || o.paging) ? [now.turn.id, now.turn.state, now.limit, o.limited, o.seq].join("/") : null, said: ours && now.limit === "words" ? OWN_LIMIT : null };
}

export function createLimits(o: LimitsOptions): Limits {
  const clients = new Map<string, { client: LimitClient; end(): void }>(), chats = new Map<string, LimitChat & { stop(): void; nodeId: string }>();
  const levels = new Map<string, Level>(), wiped = new Map<string, Promise<unknown>>();
  const off = () => Promise.reject(Object.assign(new Error("this phone isn't let in there now"), { code: "not_sent" }));
  /** Nothing leaves for a desktop that is shut, and no answer to a read comes in from one. A write that had left still tells how it ended. */
  const link: NodeLink = { async request(r) {
    const read = r.method === "GET";
    if ((read ? o.locked : o.barred)(r.nodeId)) return off();
    const got = await o.link.request(r);
    return read && o.locked(r.nodeId) ? off() : got;
  } };

  function make(nodeId: string) {
    // A client that was forgotten can still hear from its last request. It writes nothing then, or it would empty the next pairing's note.
    const before = wiped.get(nodeId) ?? Promise.resolve(), still = () => !o.locked(nodeId);
    let on = true, last: Promise<unknown> = Promise.resolve();
    const store: LimitOptions["store"] = {
      getItem: (k) => before.then(() => o.store.getItem(k)),
      setItem: async (k, v) => { if (on) await (last = before.then(() => o.store.setItem(k, v))); },
    };
    const client = createLimitClient(link, createDesktopClient(link, nodeId), { folder: async (n, c) => (still() ? o.folder(n, c, still) : { ok: false, why: "unverified" }), held: o.held, store, ...(o.now ? { now: o.now } : {}) });
    return { client, end() { on = false; client.forget(); wiped.set(nodeId, last.catch(() => {}).then(() => wipe(nodeId))); } };
  }
  const wipe = async (nodeId: string) => { try { await o.store.setItem(answersKey(nodeId), "{}"); } catch { /* the next pairing then waits what was left of it */ } };
  const at = (nodeId: string): LimitClient => { let c = clients.get(nodeId); if (!c) clients.set(nodeId, c = make(nodeId)); return c.client; };

  function chatOf(nodeId: string, chatId: string) {
    const listeners = new Set<() => void>();
    let now: LimitNow = { ...EMPTY, stopped: false }, turn = 0, key: string | null = null, said: string | null = null;
    const set = (next: Partial<LimitNow>) => {
      const all = { ...now, ...next };
      if ((Object.keys(all) as (keyof LimitNow)[]).every((k) => all[k] === now[k])) return;
      now = all;
      for (const f of [...listeners]) f();
    };
    const stop = () => { turn++; set({ ...EMPTY, stopped: true }); };
    function read(): void {
      if (o.locked(nodeId)) return stop();
      const mine = ++turn;
      set({ loading: true });
      void at(nodeId).read(chatId, said).then((r) => {
        if (mine !== turn) return;
        if (r.ok) return set({ reading: r.value, problem: null, loading: false });
        // It heard of it before the lists did.
        const out = endsAccess(r.problem as Problem);
        set({ reading: shutOut(r.problem) ? null : now.reading, problem: r.problem, loading: false, stopped: out });
      });
    }
    return {
      nodeId, stop, get: () => now,
      subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
      look() { if (o.locked(nodeId)) return stop(); set({ stopped: false }); read(); },
      follow(next: string | null, words: string | null = null) {
        const first = key === null, same = next === key;
        key = next; said = words;
        if (next === null) { if (!same) { turn++; set(EMPTY); } return; }
        // The tap that opened the page has asked already.
        if (same || now.stopped || (first && now.loading)) return;
        read();
      },
      back() { if (key !== null && !now.stopped) read(); },
      away() { turn++; set({ loading: false }); },
      take(r: Reading) { if (r.nodeId === nodeId && r.chatId === chatId && !now.stopped && !o.locked(nodeId)) { turn++; set({ reading: r, problem: null, loading: false }); } },
      close() { turn++; key = null; set({ ...EMPTY, stopped: !!o.locked(nodeId) }); },
    };
  }

  const shut = (nodeId: string) => { clients.get(nodeId)?.client.leave(); for (const c of chats.values()) if (c.nodeId === nodeId) c.stop(); };
  return {
    at, shut,
    chat(nodeId, chatId) { const k = `${nodeId}/${chatId}`; let c = chats.get(k); if (!c) chats.set(k, c = chatOf(nodeId, chatId)); return c; },
    saw(nodeId, level) { const was = levels.get(nodeId); levels.set(nodeId, level); if (was && was !== level) shut(nodeId); },
    forget(nodeId) {
      const c = clients.get(nodeId);
      clients.delete(nodeId); levels.delete(nodeId);
      if (c) c.end(); else wiped.set(nodeId, (wiped.get(nodeId) ?? Promise.resolve()).then(() => wipe(nodeId)));
      for (const [k, x] of [...chats]) if (x.nodeId === nodeId) { x.stop(); chats.delete(k); }
    },
  };
}
