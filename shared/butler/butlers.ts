/**
 * The open Butlers of the whole app: one desk for each, shared by the strip above its chat
 * and its panel, so a tap in one can't cross a tap in the other.
 *
 * It keeps nothing on the phone. What a desk knows goes with the app's process, and comes
 * back by reading.
 */
import type { Mystical, NodeLink } from "../node/index.ts";
import { createButlerClient, type ButlerClient, type ButlerResult } from "./client.ts";
import { createButlerDesk, type ButlerDesk, type Clock } from "./desk.ts";
import { findButlers, type Found } from "./pins.ts";

/** The Butler's task a chat was opened as: the way back from it. */
export interface From { chatId: string; seq: number }
export interface Butlers {
  /** The desk of one chat, opened for its first user. Give it back with release(). */
  desk(nodeId: string, chatId: string): Promise<ButlerDesk>;
  release(desk: ButlerDesk): void;
  /** The app left the screen, and came back. Coming back reads; it sends nothing. */
  suspend(): void;
  resume(): void;
  /** That desktop lowered or ended this phone's access, as another part of the app heard: what its open Butlers show, and any
   *  answer on its way, goes now, and each asks once anew what may still be seen. */
  lowered(nodeId: string): void;
  /** The pinned Butlers of one desktop, where this phone is let see them. */
  find(nodeId: string): Promise<Found>;
  /** A task's chat is opened from a board, and which board that was. */
  opened(nodeId: string, taskChat: string, from: From): void;
  openedFrom(nodeId: string, chatId: string): From | null;
  /** That desktop isn't paired any more. */
  forget(nodeId: string): void;
}

const wall: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => { (globalThis as unknown as { setTimeout(f: () => void, ms: number): unknown }).setTimeout(done, ms); }),
};

/**
 * What makes new work begin over there goes through the app's own gate first: a Butler hands its agent, login and mode
 * on to the tasks it starts, so what holds its chat's prompts holds these. Answers and board edits don't.
 *
 * Its folder it doesn't hand on, so "own": the desktop starts a task in the task's project, or in a new worktree of it
 * (butler._start), files a recommendation under the Butler's project (butler_recs.start), and gives a Retro's reviewer
 * an empty temporary folder (retro_review). Where the Butler's own chat works changes none of it.
 */
export type Starting = <T>(nodeId: string, chatId: string, act: () => Promise<T>, folder: "own") => Promise<{ held: string } | { did: T }>;
export function gated(b: ButlerClient, starting: Starting): ButlerClient {
  const go = async <T>(chatId: string, act: () => Promise<ButlerResult<T>>): Promise<ButlerResult<T>> => {
    const got = await starting(b.nodeId, chatId, act, "own");
    return "did" in got ? got.did : { ok: false, problem: { kind: "invalid", message: got.held } };
  };
  return { ...b,
    setTask: (id, task, attempt, to, still) => (to === "queued" ? go(id, () => b.setTask(id, task, attempt, to, still)) : b.setTask(id, task, attempt, to, still)),
    startRecs: (id, recs) => go(id, () => b.startRecs(id, recs)),
    startRetro: (id, scope) => go(id, () => b.startRetro(id, scope)),
    // It becomes a message in the Butler's own chat, for which the desktop names that chat's folder (retro._send).
    sendRetro: (id, name, still) => go(id, () => b.sendRetro(id, name, still)),
  };
}

/** `madeHere`: whether this phone remembers making that chat. Only then is a Butler looked for on a desktop where it may just "run". */
export function createButlers({ app, link, madeHere, starting, clock = wall }: {
  app: Mystical; link: NodeLink; madeHere?: (nodeId: string, chatId: string) => boolean;
  /** Left out, nothing holds a start back: for checks. */
  starting?: Starting; clock?: Clock;
}): Butlers {
  const clientOf = (nodeId: string) => { const b = createButlerClient(link, nodeId); return starting ? gated(b, starting) : b; };
  const desks = new Map<string, { desk: ButlerDesk; users: number }>(), from = new Map<string, From>();
  const key = (n: string, c: string) => `${n}/${c}`;
  let away = false;
  return {
    async desk(nodeId, chatId) {
      const { deviceId } = await app.device(), k = key(nodeId, chatId);
      let d = desks.get(k);
      if (!d) desks.set(k, d = { users: 0, desk: createButlerDesk({ desktop: app.desktop(nodeId), butler: clientOf(nodeId), deviceId, chatId, madeHere: () => !!madeHere?.(nodeId, chatId), clock }) });
      if (d.users++ === 0 && !away) void d.desk.open();
      return d.desk;
    },
    release(desk) {
      const d = desks.get(key(desk.nodeId, desk.chatId));
      // Suspending empties it. The empty desk stays in the map: if a write was on its way, opening the chat again says so.
      if (d?.desk === desk && --d.users === 0) desk.suspend();
    },
    suspend() { away = true; for (const d of desks.values()) d.desk.suspend(); },
    resume() {
      if (!away) return;
      away = false;
      for (const d of desks.values()) if (d.users) void d.desk.open();
    },
    lowered(nodeId) { if (!away) for (const d of desks.values()) if (d.users && d.desk.nodeId === nodeId) { d.desk.suspend("access"); void d.desk.open(); } },
    find: (nodeId) => findButlers(app.desktop(nodeId), createButlerClient(link, nodeId)),
    opened(nodeId, taskChat, f) { from.set(key(nodeId, taskChat), f); },
    openedFrom: (nodeId, chatId) => from.get(key(nodeId, chatId)) ?? null,
    forget(nodeId) {
      for (const [k, d] of desks) if (d.desk.nodeId === nodeId) { d.desk.suspend("access"); desks.delete(k); }
      for (const k of from.keys()) if (k.startsWith(`${nodeId}/`)) from.delete(k);
    },
  };
}
