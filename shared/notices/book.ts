/**
 * Each paired desktop's bell, as this phone last read it, and the one thing it may change there.
 *
 * One for the app, made outside every screen. In memory only: nothing here is written to the phone.
 * All of it is under its desktop's id, because two desktops both have a notice 7 and may both have
 * the same chat id. It reads when a screen asks, and never by itself.
 *
 * Reading changes nothing there (`GET notices` only selects). Marking read does, for everybody who
 * uses that desktop: its browsers, its app and its menu bar share the one mark, and no route takes
 * it back. So it takes two steps. `review` reads the bell again and lists what would be marked.
 * `send` takes that list once, reads the bell once more, and sends one request with exactly those
 * numbers, or none if one of them changed. No answer is "unsure", and nothing goes out again by
 * itself: `look` only reads. The desktop changes `WHERE read_at IS NULL AND id IN (those)`, and never
 * gives a number twice (AUTOINCREMENT), so nothing outside the reviewed list can be marked. Its
 * other form, `all`, can't be held to a list and is never sent.
 *
 * A notice proves nothing about its chat. A chat opens only when the desktop's own list, read again
 * at the press, has that id once and it is a chat this app can show rightly. A teammate's shared
 * chat and a run hosted for one ("team:…", "device-run:…") are read only there, and this app's chat
 * screen could offer a composer for them (#101), so they never open from here. No team list is read:
 * that read can throw expired shares away.
 */
import { createDesktopClient, problemOf, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { isObject, readFeed, stateOf, type Feed, type Notice } from "./feed.ts";

/** How long a read counts as how it is now. After that a person asks again. */
export const FRESH_MS = 120_000;

export type NoticeProblem = Problem
  /** That desktop has no bell this app can read. */
  | { kind: "unavailable"; message: string }
  /** What the person saw isn't so any more. Nothing was sent. */
  | { kind: "changed"; message: string }
  /** The app left the screen, or the desktop was unpaired, before anything was sent. */
  | { kind: "stopped"; message: string }
  | { kind: "nothing"; message: string };
export type NoticeResult<T> = { ok: true; value: T } | { ok: false; problem: NoticeProblem };

export interface Shown {
  /** Null: never read, or this phone may not see it any more. */
  feed: Feed | null;
  /** When `feed` was read, ms. */
  at: number;
  /** Why the last read failed. With a feed, that one is as it was last known. */
  problem: NoticeProblem | null;
  loading: boolean;
}
/** Without the chat's title, which is the app's own list's to show. */
export interface OpenChat { machine: string; id: string; project?: string }
/** "read_only": a teammate's. "gone": not in the desktop's list. "unclear": there twice. "later": the list isn't read, or is old. */
export type NoChat = "none" | "read_only" | "gone" | "unclear" | "later";
export type Way = { chat: OpenChat } | { why: NoChat };

export interface Plan { readonly nodeId: string; readonly rows: readonly Notice[] }
/** Numbers only: how a request ended outlives a lost access, and the notices don't. */
export type Act = { readonly nodeId: string; readonly ids: readonly number[] } & (
  | { phase: "sending" }
  /** `n`: how many the desktop changed. Fewer than asked: somebody else read the rest first. */
  | { phase: "done"; n: number }
  /** Nothing was changed. */
  | { phase: "failed"; problem: NoticeProblem }
  /** Sent, and no answer. `left`: how many the last look still found unread. Null: not looked, or it couldn't. */
  | { phase: "unsure"; looking: boolean; left: number | null });

export interface NoticesBook {
  subscribe(f: () => void): () => void;
  /** Goes up with every change. */
  version(): number;
  get(nodeId: string): Shown;
  /** Whether what is shown was read just now, and nothing has gone wrong since. */
  fresh(nodeId: string): boolean;
  /** Reads the bell, and the desktop's list of chats if a notice names one. */
  open(nodeId: string): Promise<void>;
  way(nodeId: string, n: Notice): Way;
  /** A press on a notice: reads the desktop's chats again. Null: a second press, or overtaken. Then nothing opens. */
  visit(nodeId: string, n: Notice): Promise<Way | { problem: NoticeProblem } | null>;
  review(nodeId: string): Promise<NoticeResult<Plan>>;
  /** Null: this list isn't one `review` gave, or went out before, or an earlier one isn't settled. */
  send(plan: Plan, yes: { confirmed: true }): Promise<Act> | null;
  act(nodeId: string): Act | null;
  look(nodeId: string): Promise<void>;
  /** The person has seen how it ended, or takes an unknown end for what it is. */
  settle(nodeId: string): void;
  /** The bell's own mark, over these desktops. `fresh` false: one of the counted ones is an older copy. */
  count(nodeIds: readonly string[]): { unread: number; fresh: boolean; known: boolean };
  /** The app went to the background: what is on its way counts for nothing, and what is shown is a copy from before. */
  rest(): void;
  /** Another part of the app heard that this phone may not see it now: as if a request here had. Only numbers of an open request stay. */
  shut(nodeId: string, problem: NoticeProblem): void;
  /** The desktop was unpaired or paired anew. */
  forget(nodeId: string): void;
  forgetAll(): void;
}

interface Listed { project: string; readOnly: boolean; times: number }
interface Entry extends Shown { chats: Map<string, Listed> | null; turn: number; aged: boolean; visiting: boolean; act: Act | null; /** Goes up when access is lost. */ losses: number }
const NOTHING: Shown = { feed: null, at: 0, problem: null, loading: false };
/** After these, what was read before isn't this phone's to show. */
const LOCKED: ReadonlySet<string> = new Set(["access", "refused", "not_paired", "wrong_machine", "address"]);
const no = (kind: "changed" | "stopped" | "nothing" | "unavailable" | "conflict", message: string): { ok: false; problem: NoticeProblem } => ({ ok: false, problem: { kind, message } });
const same = (a: Notice, b: Notice | undefined): boolean => !!b && a.kind === b.kind && a.subject === b.subject && a.at === b.at && JSON.stringify(a.fact) === JSON.stringify(b.fact);

export function createNoticesBook(link: NodeLink, now: () => number = Date.now): NoticesBook {
  const all = new Map<string, Entry>(), subs = new Set<() => void>(), given = new WeakSet<Plan>();
  let version = 0, rests = 0;
  const told = (): void => { version++; for (const f of [...subs]) f(); };
  const of = (id: string): Entry => {
    let e = all.get(id);
    if (!e) all.set(id, e = { ...NOTHING, chats: null, turn: 0, aged: false, visiting: false, act: null, losses: 0 });
    return e;
  };

  async function ask(id: string, body?: object): Promise<NoticeResult<Record<string, unknown>>> {
    const write = body !== undefined;
    let got;
    try { got = await link.request({ nodeId: id, method: write ? "POST" : "GET", path: "/node/api/notices", ...(write ? { body } : {}) }); }
    catch (e) { return { ok: false, problem: problemOf(e, write) }; }
    const said = isObject(got.body) ? got.body : null, message = `HTTP ${got.status}`, bad = (problem: NoticeProblem) => ({ ok: false as const, problem });
    if (got.status === 200) return said ? { ok: true, value: said } : bad({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    if (got.status === 401) return bad({ kind: "refused", why: (["unpaired", "network", "clock"] as RefusalWhy[]).find((w) => w === said?.why) ?? "signature", message });
    if (got.status === 403) return bad({ kind: "access", message });
    if (got.status === 404) return bad({ kind: "unavailable", message });
    if (got.status >= 400 && got.status < 500) return bad({ kind: "invalid", message });
    return bad({ kind: write ? "uncertain" : "desktop", message });
  }
  async function readBell(id: string): Promise<NoticeResult<Feed>> {
    const got = await ask(id);
    if (!got.ok) return got;
    const feed = readFeed(got.value);
    return feed ? { ok: true, value: feed } : { ok: false, problem: { kind: "desktop", message: "an answer this app can't read" } };
  }
  /** Null in `value`: only the list its last run left behind, while it makes the real one. */
  async function readChats(id: string): Promise<NoticeResult<Map<string, Listed> | null>> {
    const got = await createDesktopClient(link, id).chats();
    if (!got.ok) return got;
    if (got.value.stale) return { ok: true, value: null };
    const list = new Map<string, Listed>();
    for (const c of got.value.sessions as unknown[]) {
      if (!isObject(c) || typeof c.id !== "string") continue;
      const from = isObject(c.mirror) ? c.mirror.origin : null, had = list.get(c.id);
      list.set(c.id, {
        project: typeof c.project === "string" ? c.project : "", times: (had?.times ?? 0) + 1,
        readOnly: [c.origin, from].some((o) => typeof o === "string" && /^(?:team|device-run):/.test(o)),
      });
    }
    return { ok: true, value: list };
  }
  /** A refusal met on any way says the same: what was read goes. */
  function heard(e: Entry, p: NoticeProblem): void {
    if (LOCKED.has(p.kind)) { e.turn++; e.losses++; Object.assign(e, { feed: null, chats: null, problem: p, loading: false }); }
  }
  const put = (e: Entry, feed: Feed): void => { Object.assign(e, { feed, at: now(), problem: null, aged: false }); };
  const isFresh = (e: Entry): boolean => !!e.feed && !e.problem && !e.aged && now() - e.at < FRESH_MS;

  async function open(id: string): Promise<void> {
    const e = of(id), mine = ++e.turn, here = () => all.get(id) === e && e.turn === mine;
    e.loading = true; told();
    const got = await readBell(id);
    if (!here()) return;
    if (!got.ok) { Object.assign(e, { problem: got.problem, loading: false }); heard(e, got.problem); return told(); }
    // The list of chats only says which rows lead somewhere. Without it the notices still stand.
    const chats = got.value.rows.some((n) => n.chat) ? await readChats(id) : null;
    if (!here()) return;
    put(e, got.value);
    e.chats = chats?.ok ? chats.value : null; e.loading = false;
    if (chats && !chats.ok) heard(e, chats.problem);
    told();
  }
  function wayIn(id: string, chats: Map<string, Listed> | null, n: Notice): Way {
    if (n.kind === "team_in" && n.chat) return { why: "read_only" };
    if (!n.chat) return { why: "none" };
    if (!chats) return { why: "later" };
    const c = chats.get(n.chat);
    if (!c) return { why: "gone" };
    if (c.times > 1) return { why: "unclear" };
    if (c.readOnly) return { why: "read_only" };
    return { chat: { machine: id, id: n.chat, ...(c.project ? { project: c.project } : {}) } };
  }
  const stands = (e: Entry, n: Notice): boolean => {
    const s = stateOf(n, now() / 1000);
    return s !== "expired" && s !== "unknown" && !!e.feed?.rows.some((r) => r.id === n.id && same(n, r));
  };
  const unsettled = (a: Act | null): boolean => a?.phase === "sending" || a?.phase === "unsure";
  const drop = (id: string): void => { const e = all.get(id); if (e) { e.turn++; all.delete(id); } };

  return {
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
    version: () => version,
    get(id) { const e = all.get(id); return e ? { feed: e.feed, at: e.at, problem: e.problem, loading: e.loading } : NOTHING; },
    fresh: (id) => { const e = all.get(id); return !!e && isFresh(e); },
    open,
    way(id, n) { const e = all.get(id); return e && isFresh(e) && stands(e, n) ? wayIn(id, e.chats, n) : n.chat ? { why: "later" } : { why: "none" }; },
    async visit(id, n) {
      const e = all.get(id), at = rests, lost = e?.losses;
      if (!e || e.visiting) return null;
      if (!isFresh(e) || !stands(e, n)) return { why: "later" };
      e.visiting = true;
      const got = await readChats(id);
      e.visiting = false;
      if (all.get(id) !== e || rests !== at || e.losses !== lost) return null;
      if (!got.ok) { heard(e, got.problem); told(); return { problem: got.problem }; }
      e.chats = got.value; told();
      // The bell may have been read anew meanwhile: the notice still has to be there, as it was pressed.
      return stands(e, n) ? wayIn(id, got.value, n) : { why: "later" };
    },
    async review(id) {
      const e = of(id), at = rests;
      if (unsettled(e.act)) return no("conflict", "an earlier one has no answer yet");
      await open(id);
      if (all.get(id) !== e || rests !== at) return no("stopped", "left meanwhile");
      if (e.problem) return { ok: false, problem: e.problem };
      if (!isFresh(e)) return no("stopped", "not read to its end");
      const rows = (e.feed?.rows ?? []).filter((n) => stateOf(n, now() / 1000) === "new");
      if (!rows.length) return no("nothing", "nothing is unread");
      const value: Plan = Object.freeze({ nodeId: id, rows: Object.freeze(rows.map((n) => Object.freeze({ ...n }))) });
      given.add(value);
      return { ok: true, value };
    },
    send(plan, yes) {
      const id = plan.nodeId, e = all.get(id), at = rests, lost = e?.losses;
      if (!e || yes?.confirmed !== true || unsettled(e.act) || !given.delete(plan)) return null;
      const mine = { nodeId: id, ids: Object.freeze(plan.rows.map((n) => n.id)) };
      const set = (a: Act): Act => { if (all.get(id) === e) { e.act = a; told(); } return a; };
      const failed = (problem: NoticeProblem): Act => { if (all.get(id) === e) heard(e, problem); return set({ phase: "failed", ...mine, problem }); };
      set({ phase: "sending", ...mine });
      return (async () => {
        const got = await readBell(id);
        // Last look before it leaves: the app is still open, and it is still the same pairing.
        if (all.get(id) !== e || rests !== at || e.losses !== lost) return set({ phase: "failed", ...mine, problem: no("stopped", "left meanwhile").problem });
        if (!got.ok) return failed(got.problem);
        e.turn++; e.loading = false; put(e, got.value);
        const unread = new Map(got.value.rows.filter((n) => stateOf(n, now() / 1000) === "new").map((n) => [n.id, n]));
        if (!plan.rows.every((n) => same(n, unread.get(n.id)))) return failed(no("changed", "the bell changed").problem);
        const sent = await ask(id, { op: "read", ids: mine.ids });
        if (!sent.ok) return sent.problem.kind === "uncertain" ? set({ phase: "unsure", ...mine, looking: false, left: null }) : failed(sent.problem);
        const n = sent.value.n;
        if (sent.value.ok !== true || !Number.isSafeInteger(n) || (n as number) < 0) return set({ phase: "unsure", ...mine, looking: false, left: null });
        const a = set({ phase: "done", ...mine, n: n as number });
        if (all.get(id) === e && rests === at && e.losses === lost) void open(id);
        return a;
      })();
    },
    act: (id) => all.get(id)?.act ?? null,
    async look(id) {
      const e = all.get(id), a = e?.act, lost = e?.losses;
      if (!e || a?.phase !== "unsure" || a.looking) return;
      const looks: Act = { ...a, looking: true };
      e.act = looks; told();
      const got = await readBell(id);
      if (all.get(id) !== e || e.act !== looks) return;
      if (got.ok) { if (e.losses === lost) { e.turn++; e.loading = false; put(e, got.value); } } else heard(e, got.problem);
      e.act = { ...a, looking: false, left: got.ok ? a.ids.filter((n) => got.value.marks.has(n) && got.value.marks.get(n) !== true).length : null };
      told();
    },
    settle(id) { const e = all.get(id); if (e?.act && e.act.phase !== "sending") { e.act = null; told(); } },
    count(ids) {
      const seen = ids.flatMap((id) => all.get(id) ?? []).filter((e) => e.feed), t = now() / 1000;
      return { unread: seen.reduce((sum, e) => sum + e.feed!.rows.filter((n) => stateOf(n, t) === "new").length, 0), fresh: seen.every(isFresh), known: seen.length > 0 };
    },
    rest() { rests++; for (const e of all.values()) { e.turn++; e.loading = false; e.aged = true; } told(); },
    shut(id, problem) {
      const e = all.get(id);
      if (!e || !LOCKED.has(problem.kind) || (!e.feed && !e.loading && e.problem?.kind === problem.kind)) return;
      heard(e, problem); told();
    },
    forget(id) { drop(id); told(); },
    forgetAll() { for (const id of [...all.keys()]) drop(id); told(); },
  };
}
