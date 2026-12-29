/**
 * The terminals of one desktop, over the same `NodeLink` as shared/node: list, open, close.
 * Showing and typing is attach.ts.
 *
 * Nothing here makes a terminal but `create`, and that takes a `Target`: a folder the desktop just
 * listed as a checkout of the project. The folder itself is sent, not only its branch, because a
 * desktop asked for a branch whose worktree is gone opens in the main checkout and says ok. The
 * answer has to name the same folder, and after it the checkout is looked at once more, and where the
 * new shell really is: a desktop that can't enter the folder starts it somewhere else and says ok.
 *
 * Every write leaves once. A lost answer to `create` leaves an `Unsettled`: until a person looked at
 * what the desktop lists now, this desktop gets no other `create`. The list can't say which terminal
 * is ours (a desktop's own look the same to an admin phone), so `look` shows what is new there and
 * the person says.
 */
import { problemOf, type ErrorBody, type Method, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import type { TerminalStreams } from "./stream.ts";
import { TERMINALS_V, type CheckoutsWire, type ClosedWire, type CreatedWire, type CreateWire, type TerminalsWire, type TerminalWire } from "./wire.ts";

export type TerminalProblem =
  | Problem
  /** That desktop, or this app, doesn't have it. Trying again won't help. */
  | { kind: "unavailable"; message: string }
  /** The checkout isn't what it was. Nothing was opened. */
  | { kind: "moved"; message: string }
  /** The desktop looked and said no. Nothing was done. */
  | { kind: "declined"; message: string }
  /** An earlier `create` has no known end yet: `unsettled()`. Nothing was sent. */
  | { kind: "unsettled"; message: string };
export type TerminalResult<T> = { ok: true; value: T } | { ok: false; problem: TerminalProblem };

export type Terminal = TerminalWire & { nodeId: string };
export interface Checkout {
  k: "checkout"; nodeId: string; project: string;
  /** Its folder there. This names it: a branch can move to another. */
  path: string;
  rel: string;
  /** Null: on no branch. */
  branch: string | null;
  main: boolean;
}
export type Target = Checkout | { k: "home"; nodeId: string };
export interface Size { cols: number; rows: number }

export interface Made {
  id: string;
  shell: string;
  /** Where the desktop says it started. */
  cwd: string;
  /** Set when that isn't surely what was asked for. Say it, and take no key, until a person went on. */
  doubt: string | null;
}
/** A `create` whose answer was lost. */
export interface Unsettled {
  target: Target;
  /** What was listed just before, so what is new can be told apart. */
  before: readonly string[];
}

export interface TerminalsClient {
  readonly nodeId: string;
  /** Null: this app can't show a terminal yet. Then it opens none either. */
  readonly streams: TerminalStreams | null;
  /** Oldest first. Needs work. */
  list(): Promise<TerminalResult<Terminal[]>>;
  /** The checkout in this folder, as the desktop lists it now. `folder` is the desktop's own word (a chat's `cwd`), never a guess. */
  target(project: string, folder: string): Promise<TerminalResult<Checkout>>;
  /** One tap, one terminal. */
  create(target: Target, size: Size, sure: { confirmed: true }): Promise<TerminalResult<Made>>;
  unsettled(): Unsettled | null;
  /**
   * What is new there since, wherever it started: `isAt` says whether that is the place asked for. It
   * may be somebody else's. An empty list isn't proof either: a slow request may still arrive.
   */
  look(): Promise<TerminalResult<Terminal[]>>;
  /** A person looked. `create` works again. */
  settle(): void;
  /** Ends the shell and what runs in it. "gone": it wasn't there any more, or isn't this phone's now. */
  close(terminal: Pick<Terminal, "nodeId" | "id">, sure: { confirmed: true }): Promise<TerminalResult<"closed" | "gone">>;
  subscribe(fn: () => void): () => void;
}

export const isTerminalId = (s: string): boolean => /^[0-9a-f]{6,32}$/.test(s);
export const sameTarget = (a: Target, b: Target): boolean =>
  a.nodeId === b.nodeId && (a.k === "home" ? b.k === "home" : b.k === "checkout" && a.project === b.project && a.path === b.path && a.branch === b.branch);
/** Whether it was opened for this place. Where its shell went since is `where`. */
export const inTarget = (t: Terminal, at: Target): boolean => t.nodeId === at.nodeId && (at.k === "home" ? t.home : !t.home && t.cwd === at.path);

/** Whether a path as a list shows it (~ for home) is this folder. */
const isPath = (where: string, path: string): boolean => (where.startsWith("~/") ? path.endsWith(where.slice(1)) : where === path);
/** Whether its shell is in this place now, and was opened for it. */
export const isAt = (t: Terminal, at: Target): boolean => inTarget(t, at) && (at.k === "home" ? t.where === "~" : isPath(t.where, at.path));

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (problem: TerminalProblem): { ok: false; problem: TerminalProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const isRow = (t: unknown): t is TerminalWire => isObject(t) && typeof t.id === "string" && isTerminalId(t.id)
  && ["cwd", "where", "title", "project", "branch", "by"].every((k) => typeof t[k] === "string") && ["cols", "rows", "created", "attached"].every((k) => typeof t[k] === "number");

/** As shared/node/client.ts reads a refusal. A 5xx to a write is no answer: the node port says 502 when its dashboard went quiet. */
export function refusalOf(status: number, body: unknown, write: boolean): TerminalProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return message === "not found" ? { kind: "unavailable", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createTerminalsClient(link: NodeLink, nodeId: string, streams: TerminalStreams | null = null): TerminalsClient {
  let open: Unsettled | null = null, making = false;
  const heard = new Set<() => void>();
  const set = (u: Unsettled | null) => { open = u; for (const fn of [...heard]) fn(); };

  async function ask<T>(method: Method, sub: string, check: (b: Record<string, unknown>) => boolean, body?: unknown): Promise<TerminalResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: sub === "node/info" ? "/node/info" : `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusalOf(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return { ok: true, value: got.body as T };
  }

  async function list(): Promise<TerminalResult<Terminal[]>> {
    const got = await ask<TerminalsWire>("GET", "terminals", (b) => Array.isArray(b.terminals));
    if (!got.ok) return got;
    if ((got.value.v ?? 1) < TERMINALS_V) return no({ kind: "unavailable", message: "its Mystical is older than these terminals" });
    if (!got.value.terminals.every(isRow)) return no({ kind: "desktop", message: "an answer this app can't read" });
    return { ok: true, value: got.value.terminals.map((t) => ({ ...t, nodeId })) };
  }

  async function target(project: string, folder: string): Promise<TerminalResult<Checkout>> {
    const got = await ask<CheckoutsWire>("GET", `git/worktrees?project=${encodeURIComponent(project)}`, (b) => Array.isArray(b.worktrees));
    if (!got.ok) return got.problem.kind === "invalid" ? no({ kind: "moved", message: "That project isn't there any more." }) : got;
    if (!got.value.worktrees.length) return no({ kind: "declined", message: "That desktop lists no checkouts for this project. It has no git, or git didn't answer. So this folder can't be checked." });
    const [w, twin] = got.value.worktrees.filter((x) => x.path === folder);
    if (twin) return no({ kind: "declined", message: "That desktop lists this folder twice, so it isn't sure which checkout it is." });
    if (!w) return no({ kind: "moved", message: `${folder} isn't one of this project's checkouts now. It may have been removed.` });
    if (!w.rel) return no({ kind: "declined", message: "That desktop doesn't let this phone work in that folder." });
    return { ok: true, value: { k: "checkout", nodeId, project, path: w.path, rel: w.rel, branch: w.detached || !w.branch ? null : w.branch, main: w.is_main } };
  }
  /** Null when it is as it was picked. */
  async function off(t: Target): Promise<{ ok: false; problem: TerminalProblem } | null> {
    if (t.k === "home") return null;
    const now = await target(t.project, t.path);
    if (!now.ok) return now;
    return sameTarget(now.value, t) ? null : no({ kind: "moved", message: `${t.path} is on ${now.value.branch ?? "no branch"} now, not on ${t.branch ?? "no branch"}.` });
  }

  async function make(t: Target, { cols, rows }: Size): Promise<TerminalResult<Made>> {
    // Who answers there, and what this phone may do now.
    const who = await ask<{ id: string; level: string }>("GET", "node/info", (b) => typeof b.id === "string" && typeof b.level === "string");
    if (!who.ok) return who;
    if (who.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    if (who.value.level === "run") return no({ kind: "access", message: "this phone may only run chats there" });
    const had = await list();
    if (!had.ok) return had;
    const wrong = await off(t);
    if (wrong) return wrong;
    const body: CreateWire = t.k === "home" ? { home: true, cols, rows } : { project: t.project, branch: t.branch ?? "", cwd_rel: t.rel, cols, rows };
    const got = await ask<CreatedWire>("POST", "terminals", (b) => typeof b.error === "string" || (typeof b.id === "string" && isTerminalId(b.id) && typeof b.cwd === "string"), body);
    if (!got.ok) {
      if (got.problem.kind === "uncertain") set({ target: t, before: had.value.map((x) => x.id) });
      return got.problem.kind === "invalid" ? no({ kind: "moved", message: `${t.k === "home" ? "The home folder" : t.path} can't be opened there now.` }) : got;
    }
    const m = got.value;
    if ("error" in m) return no({ kind: "declined", message: m.error });
    let doubt: string | null = null;
    if (t.k === "home" ? m.home !== true : m.cwd !== t.path) doubt = `It started in ${m.cwd}, which isn't the folder you asked for.`;
    else {
      // The folder may have changed hands between the look and the start.
      const after = await off(t);
      if (after) doubt = after.problem.kind === "moved" ? `The checkout changed while this opened. ${after.problem.message}` : "The checkout couldn't be looked at again after this opened.";
    }
    if (!doubt) {
      const now = await list(), row = now.ok ? now.value.find((x) => x.id === m.id) : undefined;
      if (had.value.some((x) => x.id === m.id)) doubt = "It was there before you asked, so it isn't a new one.";
      else if (!row) doubt = "It couldn't be found in that desktop's list after this opened.";
      else if (!isAt(row, t)) doubt = `Its shell is in ${row.where}, which isn't the folder you asked for.`;
    }
    return { ok: true, value: { id: m.id, shell: m.shell || "shell", cwd: m.cwd, doubt } };
  }

  return {
    nodeId, streams, list, target,
    async create(t, size, sure) {
      if (sure?.confirmed !== true) return bad("opening a terminal needs a person's yes");
      if (t.nodeId !== nodeId) return bad("that folder is on another desktop");
      if (!streams) return no({ kind: "unavailable", message: "this app can't show a terminal yet" });
      if (open) return no({ kind: "unsettled", message: "look at the last one first" });
      if (making) return bad("one is being opened already");
      making = true;
      try { return await make(t, size); } finally { making = false; }
    },
    unsettled: () => open,
    async look() {
      const was = open, got = await list();
      if (!got.ok || !was) return got.ok ? { ok: true, value: [] } : got;
      return { ok: true, value: got.value.filter((t) => !was.before.includes(t.id) && !t.by) };
    },
    settle() { set(null); },
    async close(t, sure) {
      if (sure?.confirmed !== true) return bad("closing a terminal needs a person's yes");
      if (t.nodeId !== nodeId || !isTerminalId(t.id)) return bad("that terminal is on another desktop");
      const got = await ask<ClosedWire>("POST", `terminals/${t.id}/close`, (b) => typeof b.ok === "boolean", {});
      if (!got.ok) return got;
      if (got.value.ok) return { ok: true, value: "closed" };
      return got.value.error === "no such terminal" ? { ok: true, value: "gone" } : no({ kind: "declined", message: got.value.error || "it said no" });
    },
    subscribe(fn) { heard.add(fn); return () => { heard.delete(fn); }; },
  };
}
