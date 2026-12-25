/**
 * One look at one chat's shared browser, held in memory for as long as its screen is in front.
 *
 * This file sends one thing: `POST chat/design-browser {session_id, op: "state"}`, and only from `look()`,
 * which a person's press calls. It is a POST that reads. What the other ops do at 89bc66d1, and why none
 * of them is here:
 *
 *   frame  no picture without effects: `poll` calls `View.tab`, which starts Chromium when it isn't running
 *          and loads the last address again, brings a tab to the front and starts a capture. Its body
 *          can't say which tab, or "only if it is running", and a page's dialogs get a yes by themselves.
 *   input  clicks and types at a position in whatever is on screen by then.
 *   mode, clear   change the view, or delete the sign-ins of every chat of the project.
 *
 * A helper has no browser of its own: the desktop answers with its parent's. So a look from a helper names
 * the parent itself, and without knowing the parent nothing is asked.
 *
 * contract/browserView/real_answers.py records those effects from the real code.
 */
import { problemOf, type Chat, type ErrorBody, type Level, type NodeLink, type Problem } from "../node/index.ts";
import { isObject, line, readState, type BrowserSeen } from "./read.ts";

/** Whose tabs a look from this chat gives. `unknown`: it may be a helper, or its parent isn't a chat this app knows. */
export type TabsOf = { k: "own" } | { k: "parent"; id: string; title: string } | { k: "unknown" };

/** Everything that makes a look about something else when it changes. */
export interface BrowserTarget {
  nodeId: string;
  chatId: string;
  /** This phone's access there. Null: not known yet, and nothing is asked. */
  level: Level | null;
  project: string;
  /** The chat's folder or branch, as the app knows it. */
  checkout: string | null;
  /** The running turn's id: an agent may use the browser in it. Null: none runs. */
  turn: string | null;
  /** The chat runs on another machine, and so does its browser. */
  elsewhere: boolean;
  /** From `tabsOf`. */
  tabsOf: TabsOf;
}

export type BrowserProblem =
  | Problem
  /** off: Experimental is off there. missing: the chat is gone, or the desktop too old: it answers both alike. folder: the chat has no project folder. */
  | { kind: "unavailable"; why: "off" | "missing" | "folder"; message: string }
  /** Stopped on this phone: nothing was asked. */
  | { kind: "not_asked"; why: "level" | "unknown" | "elsewhere" | "invalid" | "unclear"; message: string };

export interface BrowserLook {
  seen: BrowserSeen | null;
  /** When the answer came, in ms. */
  at: number;
  looking: boolean;
  problem: BrowserProblem | null;
  /** Why there is nothing any more, when there was something. */
  gone: "left" | "changed" | null;
}

/** `chat` as a list or a page gives it. In a page, `node` is JSON text with an empty id for a chat that came back. */
export function runsElsewhere(chat: Pick<Chat, "origin" | "mirror" | "node">): boolean {
  if (chat.mirror || (chat.origin ?? "").startsWith("mirror:")) return true;
  if (!chat.node) return false;
  try { const n: unknown = JSON.parse(chat.node); return !isObject(n) || n.id !== ""; } catch { return true; }
}

const isId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
/**
 * `row`: the `session` of the opened chat's page (GET sessions/<id>), whose `parent_session` is null or the
 * parent's id. A list's row leaves the field out, and then it isn't known. `titleOf`: the title of a chat this app
 * knows on the same desktop, or null.
 */
export function tabsOf(row: unknown, titleOf: (chatId: string) => string | null): TabsOf {
  const parent = isObject(row) ? row.parent_session : undefined;
  if (parent === null) return { k: "own" };
  const title = isId(parent) ? titleOf(parent) : null;
  return isId(parent) && title !== null ? { k: "parent", id: parent, title } : { k: "unknown" };
}

/** The desktop's own words stay out of it: they are matched here, and neither kept nor shown. */
function refusal(status: number, body: unknown): BrowserProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, said = line(b.error), message = `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? "signature", message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", why: "missing", message };
  if (status === 409) return { kind: "unavailable", why: "off", message };
  if (status === 400 && /no project folder/i.test(said)) return { kind: "unavailable", why: "folder", message };
  return { kind: status >= 400 && status < 500 ? "invalid" : "desktop", message };
}

const no = (why: Extract<BrowserProblem, { kind: "not_asked" }>["why"]): BrowserProblem => ({ kind: "not_asked", why, message: "" });
/** Why this chat's browser can't be asked about at all. Null: a press may ask. */
export function cantLook(t: BrowserTarget): BrowserProblem | null {
  if (!isId(t.chatId)) return no("invalid");
  if (t.elsewhere) return no("elsewhere");
  if (t.level !== "admin") return no(t.level === null ? "unknown" : "level");
  return t.tabsOf.k === "unknown" ? no("unclear") : null;
}
export const targetKey = (t: BrowserTarget): string => JSON.stringify([t.nodeId, t.chatId, t.level, t.project, t.checkout, t.turn, t.elsewhere, t.tabsOf]);

export interface BrowserLooks {
  get(): BrowserLook;
  /** Whether what `get` gives is about this. A screen that just turned to another chat isn't aimed yet. */
  about(t: BrowserTarget): boolean;
  subscribe(on: () => void): () => void;
  /** What the screen is about, or null when it closes. Another target than before wipes what was seen. Asks nothing. */
  aim(t: BrowserTarget | null): void;
  /** One request for what `aim` named, from a person's press. While one is on its way, a second press does nothing. */
  look(): Promise<void>;
  /** The app left the front: wipe it, and drop an answer still on its way. Coming back asks nothing. */
  leave(): void;
  /** Unpaired, or signed out of that desktop. Null: every desktop. */
  forget(nodeId: string | null): void;
}

export const EMPTY: BrowserLook = { seen: null, at: 0, looking: false, problem: null, gone: null };

/** One for the app. It holds one look at most, writes nothing down and logs nothing. */
export function createBrowserLooks(link: NodeLink, now: () => number = Date.now): BrowserLooks {
  let is = EMPTY, target: BrowserTarget | null = null, round = 0;
  const ears = new Set<() => void>();
  const set = (next: BrowserLook) => { is = next; for (const f of [...ears]) f(); };
  const wipe = (gone: BrowserLook["gone"]) => { round++; if (is !== EMPTY) set({ ...EMPTY, gone: is.seen || is.looking ? gone : is.gone }); };
  return {
    get: () => is,
    about: (t) => target !== null && targetKey(t) === targetKey(target),
    subscribe(on) { ears.add(on); return () => { ears.delete(on); }; },
    aim(t) {
      const same = t && target && targetKey(t) === targetKey(target), kin = t && target && t.nodeId === target.nodeId && t.chatId === target.chatId;
      target = t && { ...t };
      if (same) return;
      round++;
      // Another chat starts clean. The same one says why what was there went.
      if (kin) set({ ...EMPTY, gone: is.seen || is.looking ? "changed" : is.gone }); else if (is !== EMPTY) set(EMPTY);
    },
    async look() {
      if (!target || is.looking) return;
      const t = target, off = cantLook(t), mine = ++round;
      if (off) return set({ ...EMPTY, problem: off });
      set({ ...is, looking: true, problem: null, gone: null });
      let seen: BrowserSeen | null = null, problem: BrowserProblem | null = null;
      try {
        const got = await link.request({ nodeId: t.nodeId, method: "POST", path: "/node/api/chat/design-browser", body: { session_id: t.tabsOf.k === "parent" ? t.tabsOf.id : t.chatId, op: "state" } });
        if (got.status !== 200) problem = refusal(got.status, got.body);
        else if (!(seen = readState(got.body))) problem = { kind: "desktop", message: "an answer this app can't read" };
      } catch (e) {
        problem = { ...problemOf(e, false), message: "" };      // a POST by its method, but it changes nothing: a lost reply is no doubt
      }
      // Left, changed or forgotten meanwhile: nobody sees it. What a live thing was before a failed look isn't kept either.
      if (mine === round) set({ ...EMPTY, seen, problem, at: seen ? now() : 0 });
    },
    leave: () => wipe("left"),
    forget(nodeId) {
      if (!target || (nodeId !== null && target.nodeId !== nodeId)) return;
      round++;
      set({ ...EMPTY, problem: { kind: "not_paired", message: "" } });
    },
  };
}
