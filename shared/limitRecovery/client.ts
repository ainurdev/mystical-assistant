/**
 * A chat at a usage limit, and the three answers a phone can give its desktop.
 *
 *  - "wait": stop asking which login to use. The chat goes on by itself after the reset, as it would
 *    have without an answer. Starts nothing and changes no login (server.py `op: limit`, no slot).
 *  - "stay": don't go on by itself. The chat stands still until somebody writes in it (`op: unpark`).
 *  - "next": what it does at its next limit, Ask or Wait only (`sessions/<id>/policy`).
 *
 * Going on with another login right now is NOT here, though the desktop has a route for it. It takes any
 * number, also of a login that is off or doesn't exist; it doesn't look whether the chat still waits, so
 * a late or second request starts another turn; it moves the chat to that login for good; and whose
 * login it is, only GET accounts tells (contract/limitRecovery/answers.json, `rests_on`). No review could
 * hold it to what a person saw. "Auto" isn't offered either: it lets the desktop do the same unasked.
 *
 * Each answer goes in three steps. `review` reads the chat. A person says yes to that. `apply` reads it
 * all again, sends one request only when nothing moved ("stale" otherwise), and reads what is there then.
 * Nothing is sent twice, by itself, or when the app comes back. The desktop is told only which chat, so
 * between that last read and the moment it arrives (up to MAY_ARRIVE_MS) the chat can reach a newer limit.
 * "wait" then takes that one's question away too, and "stay" ends that one's wait. Neither can start a
 * turn, bring a wait back, change a login, a folder or the setting, or touch what waits in the queue.
 *
 * What it needs to know and can't find out counts as a no: the folder and a change of login for "wait",
 * that change for "next", and for all three that this phone has stored that an answer is on its way.
 *
 * Reads: the chat with its last turn, the busy list, its row, its queue. None of them makes the desktop
 * ask a provider. Never asked: accounts, state, acp/agents, profiles.
 */
import { problemOf, removedThere, type ControlProblem, type DesktopClient, type ErrorBody, type NodeLink, type RefusalWhy } from "../node/index.ts";
import { isLimitText, readingOf, type Reading } from "./state.ts";

export type Act = { do: "wait" } | { do: "stay" } | { do: "next"; policy: "ask" | "wait" };
export type LimitProblem =
  | ControlProblem
  /** The desktop's own no, in its words. Nothing changed. */
  | { kind: "declined"; message: string }
  /** This phone can't show what it would do, or it isn't there to do. Nothing was sent. */
  | { kind: "unsafe"; message: string }
  /** An earlier answer to this chat may still arrive there, until `until`. */
  | { kind: "pending"; message: string; until: number }
  /** The page was closed, the app left or the desktop unpaired before the request went out. Nothing was sent. */
  | { kind: "left"; message: string };
export type LimitResult<T> = { ok: true; value: T } | { ok: false; problem: LimitProblem };

/** What #70's `pins.mayRun` answers, as far as it is used here. `folder` null: the project's main checkout. */
export type FolderSeen = { ok: true; folder: string | null; branch: string | null; basis: string; /** The chat takes a prompt now, and a later start in it names no place: "returned", "within". */ later?: string } | { ok: false; why: string };
/** All but `now` are needed. One that is missing or fails is a no, never a "not known" somebody may agree to. */
export interface LimitOptions {
  /** #70's `pins.mayRun`: whether the chat's folder is still what it was. Only a "fresh" answer lets "wait" through. */
  folder: (nodeId: string, chatId: string) => Promise<FolderSeen>;
  /** #74's `holds.blocked`, of `openHolds`: a change of agent or login that isn't settled, here or of a login of that desktop, and #131's for a start without an answer. Then only "stay" can be reviewed. */
  held: (nodeId: string, chatId: string) => unknown;
  /** The phone's storage, one key for each desktop. It holds chat ids and times, no words. */
  store: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };
  now?: () => number;
}
/** `going`: it was on its way when this was stored. Found at a start, the app was closed before it knew the end. */
interface Open { until: number; going: boolean }
export const answersKey = (nodeId: string): string => `mystical.limits.1.${nodeId}`;

export interface Review {
  readonly nodeId: string;
  readonly chatId: string;
  readonly act: Act;
  readonly seen: Reading;
  /** For "wait" only, and fresh. */
  readonly folder: Extract<FolderSeen, { ok: true }> | null;
  /** For "stay" only: a change of login or agent isn't settled, or it isn't known whether one is. */
  readonly moving: boolean;
}
export type Outcome =
  /** Read there afterwards. `heard` false: its answer was lost, and this is how it looks now. Somebody else can have done that, and the request may still arrive. */
  | { state: "done"; now: Reading; heard: boolean }
  /** The chat did something else meanwhile. */
  | { state: "other"; now: Reading; heard: boolean }
  /** Not known. It may still arrive. */
  | { state: "unsure"; now: Reading | null }
  /** Something changed since the review. Nothing was sent. */
  | { state: "stale" }
  | { state: "refused"; problem: LimitProblem };

export interface LimitClient {
  readonly nodeId: string;
  /** `said`: the words this phone's own chat ended with, for a phone that may not read chats. */
  read(chatId: string, said?: string | null): Promise<LimitResult<Reading>>;
  /** Why this can't be done from here, or null. For drawing; `review` looks again. */
  cannot(act: Act["do"], r: Reading): string | null;
  review(chatId: string, act: Act): Promise<LimitResult<Review>>;
  /** Exactly the review a person saw and said yes to. Works once. */
  apply(review: Review, sure: { confirmed: true }): Promise<Outcome>;
  /** An answer to this chat nobody knows the end of. */
  pending(chatId: string): { until: number } | null;
  /** The app or the page was left, or this phone was shut out: what hasn't gone out yet doesn't, and no review from before counts. */
  leave(): void;
  /** Unpaired. */
  forget(): void;
}

/** A desktop takes a signed request within 120 s of its time, on either side of its own clock (node_trust.SIG_WINDOW_S). */
export const MAY_ARRIVE_MS = 240_000;
/** On these a screen drops what it shows: the phone may not see it any more, or it wasn't that desktop. */
export const shutOut = (p: LimitProblem): boolean =>
  p.kind === "access" || p.kind === "not_paired" || p.kind === "wrong_machine" || p.kind === "refused" || p.kind === "not_found";

const no = (problem: LimitProblem): { ok: false; problem: LimitProblem } => ({ ok: false, problem });
const unsafe = (message: string) => no({ kind: "unsafe", message });
const LEFT: LimitProblem = { kind: "left", message: "The app or this page was left before anything went out. Nothing was sent." };
const MOVING = "A change of this chat's agent or login, or of a login of that desktop, or a flow or review started in it, isn't settled, or it couldn't be checked whether one is. Finish that first.";
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** What a yes was about. Without the two times that only say when it was read. */
const print = (r: Review): string => JSON.stringify([{ ...r.seen, readAt: 0, aheadMs: 0 }, r.folder && [r.folder.folder, r.folder.branch], r.moving]);
const isOpen = (x: unknown): x is Open => isObject(x) && typeof x.until === "number" && Number.isFinite(x.until) && typeof x.going === "boolean";

export function createLimitClient(link: NodeLink, desktop: DesktopClient, o: LimitOptions): LimitClient {
  const nodeId = desktop.nodeId, now = o.now ?? Date.now, open = new Map<string, Open>(), given = new WeakMap<Review, number>(), sending = new Set<string>();
  /** `blind`: what was stored couldn't be read, so an answer to any chat may be on its way until then. */
  let age = 0, gone = false, blind = 0, writing: Promise<unknown> = Promise.resolve();
  /** Resolves once it is stored, and rejects when it couldn't be. In the order of the calls. */
  const save = (): Promise<unknown> => {
    const text = JSON.stringify(Object.fromEntries(open)), mine = writing.catch(() => {}).then(() => o.store.setItem(answersKey(nodeId), text));
    writing = mine; mine.catch(() => {});
    return mine;
  };
  const ready = (async () => {
    try {
      const got: unknown = JSON.parse(await o.store.getItem(answersKey(nodeId)) ?? "{}");
      if (!isObject(got) || !Object.values(got).every(isOpen)) throw new Error("unreadable");
      if (gone) return;
      let news = false;
      // How long before the app was closed it left isn't known. Stored as such, so a second start doesn't begin the wait again.
      for (const [id, a] of Object.entries(got as Record<string, Open>)) { open.set(id, a.going ? { until: now() + MAY_ARRIVE_MS, going: false } : a); news ||= a.going; }
      if (news) void save();
    } catch { if (!gone) blind = now() + MAY_ARRIVE_MS; }
  })();
  const pending = (chatId: string): { until: number } | null => {
    const most = now() + MAY_ARRIVE_MS, a = open.get(chatId);
    // The phone's clock was put back: no wait is longer than this one.
    if (a && a.until > most) a.until = most;
    blind = Math.min(blind, most);
    if (a && !a.going && a.until <= now()) { open.delete(chatId); void save(); }
    const until = Math.max(open.get(chatId)?.until ?? 0, blind);
    return until > now() ? { until } : null;
  };
  /** Whether a change of login or agent may stand in the way. What can't be asked does. */
  const moving = (chatId: string): boolean => { try { return typeof o.held !== "function" || !!o.held(nodeId, chatId); } catch { return true; } };

  async function read(chatId: string, said?: string | null): Promise<LimitResult<Reading>> {
    if (!isId(chatId)) return no({ kind: "invalid", message: "no such chat" });
    await ready;
    const who = await desktop.connect();
    if (!who.ok) return who;
    if (who.value.info.id !== nodeId) return no({ kind: "wrong_machine", message: "Another machine answered." });
    const { level } = who.value.rights, readAt = now();
    if (level === "run") {
      if (!isLimitText(said)) return no({ kind: "access", message: "This phone may not read that chat's state there." });
      // Its own chat, the only kind it can have words of. None of those waits.
      return { ok: true, value: { nodeId, chatId, title: "", readAt, aheadMs: 0, state: { k: "stopped", never: "paired" }, carried: null, next: "unknown", agent: null, goesOn: null, folder: null, waits: null, elsewhere: false, paired: true } };
    }
    const admin = level === "admin";
    // The busy list first: a turn that starts between the two then shows as one that runs, not as a limit nobody waits for.
    const live = admin ? await desktop.running() : null;
    if (live && !live.ok) return live;
    const page = await desktop.chat(chatId, { tail: 1 });
    if (!page.ok) return page;
    if (page.value.session.id !== chatId) return no({ kind: "desktop", message: "It answered about another chat." });
    const [list, queue] = await Promise.all([desktop.chats(page.value.session.project), admin ? desktop.controls.queue(page.value.session) : null]);
    // The row and the queue only add to it: without them a reading says "not known" there.
    const lost = [list, queue].find((x) => x && !x.ok && removedThere(x.problem));
    if (lost && !lost.ok) return lost;
    return { ok: true, value: readingOf(nodeId, page.value, live?.value ?? null, list.ok ? list.value : null, queue?.ok ? queue.value : null, readAt) };
  }

  function cannot(act: Act["do"], r: Reading): string | null {
    const s = r.state;
    if (r.elsewhere) return "This chat runs on another machine. Answer it there.";
    if (s.k === "unseen" || r.next === "unknown") return "This phone's access to that desktop doesn't include it.";
    if (act === "next") {
      if (r.paired) return "A paired device made this chat, or the one it was copied from. That desktop never goes on after a limit in it, so this setting would change nothing.";
      if (r.agent === null) return "It isn't known which agent runs this chat, and only Claude has this setting.";
      return r.agent === "claude" ? null : "Only Claude has this setting.";
    }
    if (s.k !== "waiting") return "The desktop isn't waiting for a reset in this chat.";
    if (s.since === null || s.at === null) return "That desktop runs an older Mystical that doesn't say what it waits for.";
    if (act === "wait" && !s.offers.length) return "Nothing to answer: it waits already.";
    return null;
  }

  async function look(chatId: string, act: Act): Promise<LimitResult<Review>> {
    const who = await desktop.connect();
    if (!who.ok) return who;
    if (who.value.rights.level !== "admin") return no({ kind: "access", message: "This phone's access to that desktop doesn't include it." });
    if (act.do !== "stay" && moving(chatId)) return unsafe(MOVING);
    const got = await read(chatId);
    if (!got.ok) return got;
    const why = cannot(act.do, got.value);
    if (why) return unsafe(why);
    if (act.do === "next" && got.value.next === act.policy) return unsafe("It is set like that already.");
    let folder: Review["folder"] = null;
    if (act.do === "wait") {
      let f: FolderSeen;
      try { f = await o.folder(nodeId, chatId); } catch { f = { ok: false, why: "unverified" }; }
      if (f.ok ? f.basis !== "fresh" : f.why === "unverified") return unsafe("It couldn't be checked which folder this chat works in, so this phone can't say where it would go on.");
      if (!f.ok || (f.folder !== null && f.folder !== got.value.folder)) return unsafe("This chat's folder isn't what it was. If the desktop goes on by itself, that can be in the project's main checkout. Look at the folder on the desktop first, or keep the chat stopped.");
      // The answer only says that it is all right: the desktop goes on at the reset with or without it, and only "stay" ends that.
      if (f.later) return unsafe(`${f.later === "returned" ? "This chat has worked on another machine before" : "This chat works in a folder inside its project"}, and at the reset the desktop goes on wherever the chat is by then. It does that without your answer too. Keep the chat stopped if it shouldn't, or answer on the desktop.`);
      folder = f;
    }
    return { ok: true, value: { nodeId, chatId, act, seen: got.value, folder, moving: act.do === "stay" && moving(chatId) } };
  }

  /** The one request. "unsure" when nobody can tell whether it was done. */
  async function send(r: Review): Promise<{ state: "yes" | "no" | "unsure" } | { state: "refused"; problem: LimitProblem }> {
    const [path, body] = r.act.do === "next" ? [`sessions/${r.chatId}/policy`, { policy: r.act.policy }]
      : ["notices", { op: r.act.do === "wait" ? "limit" : "unpark", session: r.chatId }];
    let got;
    try {
      got = await link.request({ nodeId, method: "POST", path: `/node/api/${path}`, body });
    } catch (e) {
      const p = problemOf(e, true);
      return p.kind === "uncertain" ? { state: "unsure" } : { state: "refused", problem: p };
    }
    const b = (isObject(got.body) ? got.body : {}) as ErrorBody & { ok?: unknown }, message = b.error || `HTTP ${got.status}`;
    if (got.status === 200) return { state: b.ok === true ? "yes" : b.ok === false ? "no" : "unsure" };
    if (got.status === 401) return { state: "refused", problem: { kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === b.why) ?? "signature", message } };
    if (got.status === 403) return { state: "refused", problem: { kind: "access", message } };
    if (got.status === 404) return { state: "refused", problem: { kind: "not_found", message } };
    if (got.status >= 400 && got.status < 500) return { state: "refused", problem: { kind: "declined", message: /op must/.test(message) ? "That desktop runs an older Mystical that can't do this. Nothing changed." : message } };
    return { state: "unsure" };
  }

  function reached(r: Review, a: Reading): boolean {
    if (r.act.do === "next") return a.next === r.act.policy;
    if (r.act.do === "stay") return a.state.k === "stopped";
    return a.state.k === "waiting" && r.seen.state.k === "waiting" && a.state.since === r.seen.state.since && !a.state.offers.length;
  }

  return {
    nodeId, read, cannot, pending,
    async review(chatId, act) {
      const mine = age;
      await ready;
      if (gone || mine !== age) return no(LEFT);
      const p = pending(chatId);
      if (p) return no({ kind: "pending", message: "An earlier answer may still arrive there.", until: p.until });
      const got = await look(chatId, act);
      if (mine !== age) return no(LEFT);
      if (got.ok) given.set(got.value, mine);
      return got;
    },
    async apply(r, sure) {
      const refused = (problem: LimitProblem): Outcome => ({ state: "refused", problem });
      if (r.nodeId !== nodeId) return refused({ kind: "invalid", message: "That review is of another desktop." });
      const since = given.get(r);
      if (sure.confirmed !== true || since === undefined) return refused({ kind: "invalid", message: "Look at it again first. Nothing was sent." });
      given.delete(r);
      // Made before the app was left, or before this phone was shut out there: the yes has to be to a newer one.
      if (since !== age || gone) return refused(LEFT);
      const p = pending(r.chatId);
      if (p || sending.has(r.chatId)) return refused({ kind: "pending", message: "An earlier answer may still arrive there.", until: p?.until ?? now() + MAY_ARRIVE_MS });
      sending.add(r.chatId);
      const drop = () => { open.delete(r.chatId); void save(); };
      try {
        const mine = age;
        // Stored before anything leaves, and before the last read, so that nothing comes between that and the request.
        open.set(r.chatId, { until: now() + MAY_ARRIVE_MS, going: true });
        try { await save(); } catch { drop(); return refused({ kind: "unsafe", message: "This phone couldn't store that an answer is on its way, so nothing was sent." }); }
        const again = await look(r.chatId, r.act);
        if (mine !== age || gone) { drop(); return refused(LEFT); }
        // What couldn't be done now could at the review, so that changed too.
        if (!again.ok) { drop(); return again.problem.kind === "unsafe" ? { state: "stale" } : refused(again.problem); }
        if (print(again.value) !== print(r) || (r.act.do !== "stay" && moving(r.chatId))) { drop(); return { state: "stale" }; }
        const got = await send(r), heard = got.state !== "unsure";
        // Without a reply the wait starts now. What is read below doesn't end it: somebody else can have done the same there.
        if (heard) drop(); else if (!gone) { open.set(r.chatId, { until: now() + MAY_ARRIVE_MS, going: false }); void save(); }
        if (got.state === "refused") return refused(got.problem);
        const after = await read(r.chatId);
        if (!after.ok) return { state: "unsure", now: null };
        if (got.state !== "no" && reached(r, after.value)) return { state: "done", now: after.value, heard };
        return heard ? { state: "other", now: after.value, heard } : { state: "unsure", now: after.value };
      } finally { sending.delete(r.chatId); }
    },
    leave() { age++; },
    forget() { age++; gone = true; blind = 0; open.clear(); void ready.then(() => { open.clear(); void save(); }); },
  };
}
