/**
 * Stop one background command of a chat, and say whether the agent hears of it when the wait runs out.
 *
 * What the desktop does at 89bc66d1 (runner.py Job.background, _watchdog, _bg_expired_prompt):
 *  - "stop": it asks the agent's program to end that one task. The agent isn't woken for it. 200 means
 *    asked: the command has ended when `background_done` is there.
 *  - "notice" on or off: kept with the command. Nothing happens now. Once the agent has answered, its
 *    turn waits for what still runs and keeps the chat's slot. When nothing finished for the whole wait
 *    (2 hours, or less if the agent said so), the desktop stops the command either way, and with the
 *    notice on it puts one message of its own in the chat's queue. That starts a turn nobody typed.
 *    A command that ends by itself wakes the agent, notice or not.
 *
 * It is the route of a card's answer with `bg:<task id>`, but no card and never in `pending`. This file
 * sends three fixed bodies and nothing else: no words, no allow for a card, no other id.
 *
 * As #90's client: `review` reads, a person says yes to that, `apply` reads it all again and sends once,
 * only when nothing moved. Nothing is sent twice, by itself, or when the app comes back.
 *
 * What can start a turn needs more: a folder that was looked at just now and that a queue can hold (#70
 * `mayQueue`), and no open change of agent or login (#74). "notice on" does, later. So does stopping the
 * last command that keeps the turn open: the chat gets free, and then a queued prompt starts, or the next
 * step of a goal, a flow or a review, which stands in no queue before that. Reading the queue can't rule
 * it out, and below `admin` it can't even be read, so such a stop always needs both. Stopping one while
 * another still runs frees nothing. Turning the notice off only takes something away.
 *
 * Reads: hello, the chat with its last turn, that turn, and for a stop the queue. At `run` a desktop
 * shows no chat, so there it is only the turn this phone started itself.
 */
import { problemOf, removedThere, type ControlProblem, type DesktopClient, type ErrorBody, type NodeLink, type RefusalWhy } from "../node/index.ts";
import { commandsOf, type Command, type CommandRef } from "./command.ts";

export type Act = { do: "stop" } | { do: "notice"; on: boolean };
export type BackgroundProblem =
  | ControlProblem
  /** The desktop said no. Nothing changed. */
  | { kind: "declined"; message: string }
  /** This phone can't show what it would do, or it isn't there to do. Nothing was sent. */
  | { kind: "unsafe"; message: string }
  /** That turn is over there, and with it every command it started. */
  | { kind: "over"; message: string }
  /** An earlier answer about this command may still arrive there, until `until`. */
  | { kind: "pending"; message: string; until: number }
  /** The page was closed, the app left or the desktop unpaired before the request went out. Nothing was sent. */
  | { kind: "left"; message: string };
export type BackgroundResult<T> = { ok: true; value: T } | { ok: false; problem: BackgroundProblem };

/** What #70's `pins.mayQueue` answers, as far as it is used here. */
export type FolderSeen = { ok: true; folder: string | null; branch: string | null; basis: string } | { ok: false; why: string };
/** All but `now` are needed. One that is missing or fails is a no. */
export interface BackgroundOptions {
  /** This phone's own id, `app.device()`: which chats are its own. */
  deviceId: () => Promise<string>;
  /** The chat this phone made there and its newest turn, as #66 knows it. Null when it made none. For `run`, where no chat can be read. */
  own: (nodeId: string, chatId: string) => Promise<{ project: string; turn: string | null } | null>;
  /** #70's `pins.mayQueue`. */
  folder: (nodeId: string, chatId: string) => Promise<FolderSeen>;
  /** #74's `holds.blocked`. */
  held: (nodeId: string, chatId: string) => unknown;
  /** The phone's storage, one key for each desktop. It holds turn ids, places and times, no words. */
  store: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };
  now?: () => number;
}

export interface Reading {
  readonly ref: CommandRef;
  /** The chat's title, or "" where it can't be read. */
  readonly title: string;
  readonly readAt: number;
  readonly command: Command;
  /** Others of this turn that still run, without those this phone asked to stop: these keep the turn open. */
  readonly others: number;
  /** "working": the agent is at work. "waiting": it has answered, and the turn waits for what still runs. "closing": answered, and about to end. */
  readonly turn: "working" | "waiting" | "closing";
  readonly waitMin: number;
  /** Prompts that start when the chat is free. Null: not read, or this phone may not. */
  readonly queued: number | null;
  /** This phone's access there shows it no chats. */
  readonly blindToChat: boolean;
}
export interface Review {
  readonly ref: CommandRef;
  readonly act: Act;
  readonly seen: Reading;
}
export type Outcome =
  /** Read there afterwards. `heard` false: its answer was lost and this is how it looks now, so somebody else can have done it. */
  | { state: "done"; now: Reading; heard: boolean }
  /** The desktop took a stop, and the command hasn't ended yet. */
  | { state: "asked"; now: Reading | null }
  /** It went another way meanwhile: it ended first, or somebody set the notice after this. */
  | { state: "other"; now: Reading | null }
  /** Not known. It may still arrive. */
  | { state: "unsure"; now: Reading | null }
  /** Something changed since the review. Nothing was sent. */
  | { state: "stale" }
  | { state: "refused"; problem: BackgroundProblem };

export interface BackgroundClient {
  readonly nodeId: string;
  read(ref: CommandRef): Promise<BackgroundResult<Reading>>;
  /** Why this can't be done from here, or null. For drawing; `review` looks again. */
  cannot(act: Act, r: Reading): string | null;
  review(ref: CommandRef, act: Act): Promise<BackgroundResult<Review>>;
  /** Exactly the review a person saw and said yes to. Works once. */
  apply(review: Review, sure: { confirmed: true }): Promise<Outcome>;
  /** An answer about this command nobody knows the end of. */
  pending(ref: CommandRef, act: Act["do"]): { until: number } | null;
  /** The desktop took a stop from this phone, since the app started. */
  asked(ref: CommandRef): boolean;
  /** The app or the page was left: what hasn't gone out yet doesn't. */
  leave(): void;
  /** Unpaired. */
  forget(): void;
}

/** A desktop takes a signed request within 120 s of its time, on either side of its own clock (node_trust.SIG_WINDOW_S). */
export const MAY_ARRIVE_MS = 240_000;
export const storeKey = (nodeId: string): string => `mystical.background.1.${nodeId}`;
/** On these a screen drops what it shows: the phone may not see it any more, or it wasn't that desktop. */
export const shutOut = (p: BackgroundProblem): boolean => ["access", "not_paired", "wrong_machine", "refused", "not_found"].includes(p.kind);

/** `going`: it was on its way when this was stored. Found at a start, the app was closed before it knew the end. */
interface Open { until: number; going: boolean }
type Seen = Pick<BackgroundOptions, "folder" | "held">;

const no = (problem: BackgroundProblem): { ok: false; problem: BackgroundProblem } => ({ ok: false, problem });
const unsafe = (message: string) => no({ kind: "unsafe", message });
const OVER = no({ kind: "over", message: "That turn is over, and its background commands with it. There is nothing left to change." });
const LEFT: BackgroundProblem = { kind: "left", message: "The app or this page was left before anything went out. Nothing was sent." };
const PENDING = "An earlier answer about this command may still arrive there.";
const isId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
/** The node port takes a turn's id in this form only. */
const isJob = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8,64}$/.test(s);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isOpen = (x: unknown): x is Open => isObject(x) && typeof x.until === "number" && Number.isFinite(x.until) && typeof x.going === "boolean";
const keyOf = (ref: CommandRef, what: Act["do"]): string => `${ref.jobId}/${ref.place}/${what}`;
/** Stopping it leaves nothing that is known to keep the turn open. Then the chat gets free, and something can start there. */
export const frees = (r: Reading): boolean => r.others === 0;
/** What a yes was about, without the time it was read. */
const same = (a: Reading, b: Reading): boolean => JSON.stringify({ ...a, readAt: 0 }) === JSON.stringify({ ...b, readAt: 0 });
/** The three things this file can say to a desktop. */
const bodyOf = (ref: CommandRef, act: Act): object => (act.do === "stop" ? { request_id: `bg:${ref.taskId}`, behavior: "deny" }
  : { request_id: `bg:${ref.taskId}`, behavior: "allow", answers: [{ header: "notify", labels: act.on ? ["on"] : [] }] });

export function createBackgroundClient(link: NodeLink, desktop: DesktopClient, o: BackgroundOptions): BackgroundClient {
  const nodeId = desktop.nodeId, now = o.now ?? Date.now, open = new Map<string, Open>(), given = new WeakSet<Review>(), sending = new Set<string>(), stops = new Set<string>();
  /** `blind`: what was stored couldn't be read, so an answer about any command may be on its way until then. */
  let age = 0, gone = false, blind = 0, writing: Promise<unknown> = Promise.resolve();
  /** Resolves once it is stored, and rejects when it couldn't be. In the order of the calls. */
  const save = (): Promise<unknown> => {
    const text = JSON.stringify(Object.fromEntries(open)), mine = writing.catch(() => {}).then(() => o.store.setItem(storeKey(nodeId), text));
    writing = mine; mine.catch(() => {});
    return mine;
  };
  const ready = (async () => {
    try {
      const got: unknown = JSON.parse(await o.store.getItem(storeKey(nodeId)) ?? "{}");
      if (!isObject(got) || !Object.values(got).every(isOpen)) throw new Error("unreadable");
      if (gone) return;
      let news = false;
      for (const [k, a] of Object.entries(got as Record<string, Open>)) {
        // How long before the app was closed it left isn't known. Stored as such, so a second start doesn't begin the wait again.
        if (a.going) open.set(k, { until: now() + MAY_ARRIVE_MS, going: false }); else if (a.until > now()) open.set(k, a);
        news ||= a.going || a.until <= now();
      }
      if (news) void save();
    } catch { if (!gone) blind = now() + MAY_ARRIVE_MS; }
  })();
  const until = (key: string): number => {
    const most = now() + MAY_ARRIVE_MS, a = open.get(key);
    // The phone's clock was put back: no wait is longer than this one.
    if (a && a.until > most) a.until = most;
    blind = Math.min(blind, most);
    if (a && !a.going && a.until <= now()) { open.delete(key); void save(); }
    return Math.max(open.get(key)?.until ?? 0, blind);
  };
  /** A lost notice doesn't stand in the way of a stop. A lost stop does in the way of a notice. */
  const pending = (ref: CommandRef, what: Act["do"]): { until: number } | null => {
    const at = Math.max(until(keyOf(ref, "stop")), what === "notice" ? until(keyOf(ref, "notice")) : 0);
    return at > now() ? { until: at } : null;
  };
  /** Whether a change of agent or login may stand in the way. What can't be asked does. */
  const moving = (chatId: string): boolean => { try { return typeof o.held !== "function" || !!o.held(nodeId, chatId); } catch { return true; } };

  /** A stop of it is on its way, or was taken and hasn't ended it yet. */
  const stopping = (ref: CommandRef): boolean => stops.has(keyOf(ref, "stop")) || until(keyOf(ref, "stop")) > now();
  const mine = async (origin: string): Promise<boolean> => { try { const id = await o.deviceId(); return !!id && origin === `node:${id}`; } catch { return false; } };

  async function read(ref: CommandRef, withQueue = false): Promise<BackgroundResult<Reading>> {
    if (ref.nodeId !== nodeId || !isId(ref.chatId) || !isJob(ref.jobId)) return no({ kind: "invalid", message: "That command isn't one of this desktop's." });
    const who = await desktop.connect();
    if (!who.ok) return who;
    if (who.value.info.id !== nodeId) return no({ kind: "wrong_machine", message: "Another machine answered." });
    const { level, readChats } = who.value.rights, readAt = now();
    let title = "", queued: number | null = null;
    if (readChats) {
      const page = await desktop.chat(ref.chatId, { tail: 1 });
      if (!page.ok) return page;
      const s = page.value.session, origin = s.origin ?? "";
      if (s.id !== ref.chatId) return no({ kind: "desktop", message: "It answered about another chat." });
      if (s.project !== ref.project) return unsafe("This chat belongs to another project now. Open it again from there.");
      if (s.mirror || origin.startsWith("mirror:") || s.node) return unsafe("This chat's turns run on another machine. This desktop only passes an answer on, and can't tell a lost one from a refused one. Use the chat on the machine that runs it, or in Mystical on this desktop.");
      if (level !== "admin" && !(await mine(origin))) return no({ kind: "access", message: "This phone may only read that chat." });
      // A turn holds its chat until it is over, so one that isn't the newest is.
      if (page.value.turns.at(-1)?.id !== ref.jobId) return OVER;
      title = s.title ?? "";
      if (withQueue && level === "admin") {
        const q = await desktop.controls.queue(s);
        if (!q.ok && removedThere(q.problem)) return q;
        if (q.ok) queued = q.value.paused ? 0 : q.value.items.filter((x) => x.status === "queued").length;
      }
    } else {
      const own = await Promise.resolve().then(() => o.own(nodeId, ref.chatId)).catch(() => null);
      if (!own || own.project !== ref.project) return no({ kind: "access", message: "This phone didn't make that chat, so it may not see it." });
      if (own.turn !== ref.jobId) return OVER;
    }
    const run = await desktop.run(ref.jobId, 0);
    // Known here a moment ago, and a desktop drops a turn only when it is over or after a restart.
    if (!run.ok) return run.problem.kind === "not_found" ? OVER : run;
    if (run.value.exited) return OVER;
    const { list, waitMin } = commandsOf(run.value.events), command = list.find((c) => c.place === ref.place);
    if (!command || command.taskId !== ref.taskId || command.print !== ref.print) return unsafe("This desktop's list of the turn isn't the one this row came from, as after a restart. Which command this is can't be told for certain, so nothing can be changed from here.");
    return { ok: true, value: { ref, title, readAt, command, others: list.filter((c) => c.state === "running" && c !== command && !stopping({ ...ref, place: c.place })).length,
      turn: run.value.status === "running" ? "working" : run.value.waiting ? "waiting" : "closing", waitMin, queued, blindToChat: !readChats } };
  }

  function cannot(act: Act, r: Reading): string | null {
    if (r.command.state === "replaced") return "Its number on the desktop belongs to a newer command now, so an answer would reach that one.";
    if (r.command.state === "ended") return "It has ended.";
    if (act.do === "stop") return r.blindToChat && frees(r) ? "It is the last one that keeps this turn open, so a prompt could start in this chat after a stop. This phone's access there doesn't let it check in which folder. Stop it on the desktop." : null;
    if (r.command.notice === act.on) return act.on ? "The message is on already." : "The message is off already.";
    return act.on && r.blindToChat ? "The message would start a turn later, and this phone's access there doesn't let it check in which folder." : null;
  }

  /** What has to hold for anything that can start a turn there. Null when it does. */
  async function starts(chatId: string, seen: Seen): Promise<string | null> {
    if (moving(chatId)) return "A change of this chat's agent or login isn't settled, or it couldn't be checked whether one is. Finish that first.";
    let f: FolderSeen;
    try { f = await seen.folder(nodeId, chatId); } catch { f = { ok: false, why: "unverified" }; }
    if (f.ok) return f.basis === "fresh" ? null : "It couldn't be checked just now which folder this chat works in.";
    return f.why === "queue" ? "This chat works in its own worktree, and that desktop's queue can't hold on to a folder. A turn it starts could end up in the project's main checkout."
      : f.why === "unverified" ? "It couldn't be checked which folder this chat works in." : "This chat's folder isn't what it was. Look at it first.";
  }

  async function look(ref: CommandRef, act: Act): Promise<BackgroundResult<Review>> {
    const got = await read(ref, act.do === "stop");
    if (!got.ok) return got;
    const seen = got.value, why = cannot(act, seen);
    if (why) return unsafe(why);
    if (act.do === "notice" && act.on) {
      const stop = await starts(ref.chatId, o);
      if (stop) return unsafe(`${stop} The desktop's message would start a turn there later, so it can't be turned on from here now.`);
    }
    if (act.do === "stop" && frees(seen)) {
      const stop = await starts(ref.chatId, o);
      if (stop) return unsafe(`${stop} Nothing else keeps this turn open, so a prompt could start in this chat after the stop. Stop it on the desktop instead.`);
    }
    return { ok: true, value: { ref, act, seen } };
  }

  /** The one request. "unsure" when nobody can tell whether it was taken. */
  async function send(r: Review): Promise<{ state: "yes" | "gone" | "unsure" } | { state: "refused"; problem: BackgroundProblem }> {
    let got;
    try {
      got = await link.request({ nodeId, method: "POST", path: `/node/api/run/${r.ref.jobId}/respond`, body: bodyOf(r.ref, r.act) });
    } catch (e) {
      const p = problemOf(e, true);
      return p.kind === "uncertain" ? { state: "unsure" } : { state: "refused", problem: p };
    }
    const b = (isObject(got.body) ? got.body : {}) as ErrorBody, message = b.error || `HTTP ${got.status}`;
    if (got.status === 200) return { state: Array.isArray((b as Record<string, unknown>).events) ? "yes" : "unsure" };
    if (got.status === 401) return { state: "refused", problem: { kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === b.why) ?? "signature", message } };
    if (got.status === 403) return { state: "refused", problem: { kind: "access", message } };
    if (got.status === 404) return { state: "refused", problem: OVER.problem };
    // The desktop doesn't have it any more. Where the chat can't be read, a third machine may run it, and then a 409 is also a lost reply.
    if (got.status === 409) return { state: r.seen.blindToChat ? "unsure" : "gone" };
    return got.status >= 400 && got.status < 500 ? { state: "refused", problem: { kind: "declined", message } } : { state: "unsure" };
  }

  const reached = (act: Act, c: Command): boolean => (act.do === "stop" ? c.state === "ended" && c.end === "stopped" : c.state === "running" && c.notice === act.on);

  return {
    nodeId, read: (ref) => read(ref), cannot, pending,
    asked: (ref) => stops.has(keyOf(ref, "stop")),
    async review(ref, act) {
      const mine = age;
      await ready;
      if (gone || mine !== age) return no(LEFT);
      const p = pending(ref, act.do);
      if (p) return no({ kind: "pending", message: PENDING, until: p.until });
      const got = await look({ ...ref }, act.do === "stop" ? { do: "stop" } : { do: "notice", on: act.on === true });
      if (mine !== age) return no(LEFT);
      if (got.ok) given.add(got.value);
      return got;
    },
    async apply(r, sure) {
      const refused = (problem: BackgroundProblem): Outcome => ({ state: "refused", problem });
      if (sure.confirmed !== true || !given.delete(r)) return refused({ kind: "invalid", message: "Look at it again first. Nothing was sent." });
      const key = keyOf(r.ref, r.act.do), p = pending(r.ref, r.act.do);
      if (p || sending.has(key)) return refused({ kind: "pending", message: PENDING, until: p?.until ?? now() + MAY_ARRIVE_MS });
      sending.add(key);
      const drop = () => { open.delete(key); void save(); };
      try {
        const mine = age;
        // Stored before anything leaves, and before the last read, so that nothing comes between that and the request.
        open.set(key, { until: now() + MAY_ARRIVE_MS, going: true });
        try { await save(); } catch { drop(); return refused({ kind: "unsafe", message: "This phone couldn't store that an answer is on its way, so nothing was sent." }); }
        const again = await look(r.ref, r.act);
        if (mine !== age || gone) { drop(); return refused(LEFT); }
        // What couldn't be done now could at the review, so that changed too.
        if (!again.ok) { drop(); return again.problem.kind === "unsafe" ? { state: "stale" } : refused(again.problem); }
        const mayStart = r.act.do === "notice" ? r.act.on : frees(r.seen);
        if (!same(again.value.seen, r.seen) || (mayStart && moving(r.ref.chatId))) { drop(); return { state: "stale" }; }
        const got = await send(r);
        // Without a reply the wait starts now. What is read below doesn't end it: somebody else can have done the same there.
        if (got.state !== "unsure") drop(); else if (!gone) { open.set(key, { until: now() + MAY_ARRIVE_MS, going: false }); void save(); }
        if (got.state === "refused") return refused(got.problem);
        if (got.state === "yes" && r.act.do === "stop" && !gone) stops.add(key);
        const after = await read(r.ref), there = after.ok ? after.value : null;
        if (got.state !== "gone" && there && reached(r.act, there.command)) return { state: "done", now: there, heard: got.state === "yes" };
        if (got.state === "unsure") return { state: "unsure", now: there };
        if (got.state === "gone") return there?.command.state === "running" ? refused({ kind: "declined", message: "The desktop couldn't pass that on. Nothing changed." }) : { state: "other", now: there };
        // Taken. A stop takes a moment, and the turn itself may be over by now.
        if (r.act.do === "stop" && (!there || there.command.state === "running")) return { state: "asked", now: there };
        return { state: there ? "other" : "unsure", now: there };
      } finally { sending.delete(key); }
    },
    leave() { age++; },
    forget() { age++; gone = true; blind = 0; open.clear(); stops.clear(); void ready.then(() => { open.clear(); void save(); }); },
  };
}
