/**
 * What the open screen knows about computer use in one chat, in memory only.
 *
 * This file sends one thing, `GET sessions/<id>/computer`, which changes nothing. It has no Stop on purpose.
 * The desktop's (`POST` there, `{stop: true}`) names a chat and nothing else: not the turn, not the drive that
 * was looked at. Two drives of one chat read the same, so no look just before it helps. If the chat began
 * another in between, Stop interrupts that turn and drops its apps, and the answer is the same as when there
 * was nothing to stop. contract/computerStatus/real_answers.py shows all three with the desktop's own code.
 */
import { problemOf, type Chat, type ErrorBody, type Level, type NodeLink, type Problem } from "../node/index.ts";
import { isObject, readStatus, type ComputerSeen } from "./read.ts";

/** Everything that makes a look about something else when it changes. */
export interface ComputerTarget {
  nodeId: string;
  chatId: string;
  /** This phone's access there. Null: not known yet, and nothing is asked. */
  level: Level | null;
  /** The running turn's id, or null. A drive ends with its turn. */
  turn: string | null;
  /** The chat runs on another machine. This desktop would answer for itself, not for that one. */
  elsewhere: boolean;
  /** A teammate's chat, or their run hosted there (shared/node `receivedChat`): a closed page, so nothing is asked. */
  received: boolean;
}

export type ComputerProblem =
  | Problem
  /** The chat is gone, or the desktop too old: it answers both alike. */
  | { kind: "missing"; message: string }
  /** Stopped on this phone: nothing was asked. */
  | { kind: "not_asked"; why: "level" | "unknown" | "elsewhere" | "received" | "invalid"; message: string };

/** `at`: when the answer came, in ms on this phone's clock. */
export interface Sighting { seen: ComputerSeen; at: number }
export interface ComputerLook {
  now: Sighting | null;
  /** The last answer from before contact was lost. It may not be true any more. */
  before: Sighting | null;
  looking: boolean;
  problem: ComputerProblem | null;
}

/** `chat` as a list or a page gives it. In a page, `node` is JSON text with an empty id for a chat that came back. */
export function runsElsewhere(chat: Pick<Chat, "origin" | "mirror" | "node">): boolean {
  if (chat.mirror || (chat.origin ?? "").startsWith("mirror:")) return true;
  if (!chat.node) return false;
  try { const n: unknown = JSON.parse(chat.node); return !isObject(n) || n.id !== ""; } catch { return true; }
}

const no = (why: Extract<ComputerProblem, { kind: "not_asked" }>["why"]): ComputerProblem => ({ kind: "not_asked", why, message: "" });
/** Why nothing can be asked about this chat. Null: a look may go. */
export function cantLook(t: ComputerTarget): ComputerProblem | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(t.chatId)) return no("invalid");
  if (t.received) return no("received");
  if (t.elsewhere) return no("elsewhere");
  return t.level === null ? no("unknown") : t.level === "run" ? no("level") : null;
}
export const targetKey = (t: ComputerTarget): string => JSON.stringify([t.nodeId, t.chatId, t.level, t.turn, t.elsewhere, t.received]);

/** The desktop's own words are neither kept nor shown. */
function refusal(status: number, body: unknown): ComputerProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "missing", message };
  return { kind: status >= 400 && status < 500 ? "invalid" : "desktop", message };
}
const outOfTouch = (p: ComputerProblem) => p.kind === "unreachable" || p.kind === "desktop";

export interface ComputerLooks {
  get(): ComputerLook;
  /** Whether what `get` gives is about this. A screen that just turned to another chat isn't aimed yet. */
  about(t: ComputerTarget): boolean;
  subscribe(on: () => void): () => void;
  /** What the screen is about, or null when it closes. Another target than before wipes what was seen, or makes it the past when only the turn changed. Asks nothing. */
  aim(t: ComputerTarget | null): void;
  /** One request about what `aim` named. While one is on its way, another call does nothing. */
  look(): Promise<void>;
  /** The app left the front: wipe it, and drop an answer still on its way. */
  leave(): void;
  /** Unpaired, or signed out of that desktop. Null: every desktop. */
  forget(nodeId: string | null): void;
}

export const EMPTY: ComputerLook = { now: null, before: null, looking: false, problem: null };

/** One for the app. It holds one chat's status at most, writes nothing down, logs nothing and has no timer. */
export function createComputerLooks(link: NodeLink, clock: () => number = Date.now): ComputerLooks {
  let is = EMPTY, target: ComputerTarget | null = null, round = 0;
  const ears = new Set<() => void>();
  const set = (next: ComputerLook) => { if (next === is) return; is = next; for (const f of [...ears]) f(); };
  return {
    get: () => is,
    about: (t) => target !== null && targetKey(t) === targetKey(target),
    subscribe(on) { ears.add(on); return () => { ears.delete(on); }; },
    aim(t) {
      if (t && target && targetKey(t) === targetKey(target)) return;
      // Only the turn changed: what was seen is the past now, and shows if the next look finds nobody.
      const last = t && target && targetKey({ ...t, turn: target.turn }) === targetKey(target) ? is.now ?? is.before : null;
      target = t && { ...t };
      round++;
      set(last ? { ...EMPTY, before: last } : EMPTY);
    },
    async look() {
      if (!target || is.looking) return;
      const t = target, off = cantLook(t), mine = ++round, last = is.now ?? is.before;
      if (off) return set({ ...EMPTY, problem: off });
      set({ ...is, looking: true });
      let seen: ComputerSeen | null = null, problem: ComputerProblem | null = null;
      try {
        const got = await link.request({ nodeId: t.nodeId, method: "GET", path: `/node/api/sessions/${t.chatId}/computer` });
        if (got.status !== 200) problem = refusal(got.status, got.body);
        else if (!(seen = readStatus(got.body))) problem = { kind: "desktop", message: "an answer this app can't read" };
      } catch (e) {
        problem = { ...problemOf(e, false), message: "" };
      }
      if (mine !== round) return;       // left, changed or forgotten meanwhile
      if (seen) set({ ...EMPTY, now: { seen, at: clock() } });
      // Out of touch, the drive may well go on, so what it was last stays, as the past. After a refusal it isn't this phone's to show.
      else set({ ...EMPTY, problem, before: problem && outOfTouch(problem) ? last : null });
    },
    leave() { round++; set(EMPTY); },
    forget(nodeId) {
      if (!target || (nodeId !== null && target.nodeId !== nodeId)) return;
      round++;
      set({ ...EMPTY, problem: { kind: "not_paired", message: "" } });
    },
  };
}
