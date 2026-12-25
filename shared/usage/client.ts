/**
 * Usage on one desktop, over the same `NodeLink` as shared/node: how full a chat's context is, what
 * it spent, the desktop's week, and what its provider accounts have left.
 *
 * Two rules shape this file. A figure the desktop didn't give is null here and never 0, whatever
 * else the answer holds. And `limits` is the one call that can make the desktop ask a provider
 * (wire.ts), so it takes a person's word and nothing else in the app may call it.
 *
 * No price anywhere: the desktop shows none either. What a turn "cost" is the API's list price,
 * which isn't what a subscription is charged (bridge/report.py).
 */
import { problemOf, type ErrorBody, type Level, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";

export type UsageProblem = Problem | { kind: "unavailable"; message: string };
export type UsageResult<T> = { ok: true; value: T } | { ok: false; problem: UsageProblem };

/**
 * What is known of where a chat compacts by itself. The meter's scale is no answer to that.
 * "set": to `point`, and this chat's turns are started with it. "auto": left to Claude by that word. "unset": Claude is told nothing.
 * "agent" and "elsewhere": it runs on another agent or another machine, so no turn uses a point saved here. "unknown": the row doesn't say it plainly.
 */
export type Compacts = "set" | "auto" | "unset" | "agent" | "elsewhere" | "unknown";
export interface Context {
  /** When it was last measured. Null: not yet. */
  tokens: number | null;
  /** What `tokens` may be drawn against: the point when `compacts` is "set", else the desktop's scale for its meter. Null: a number no turn goes by, or none. */
  of: number | null;
  compacts: Compacts;
  /** The number saved for this chat, used or not. */
  point: number | null;
  agent: string | null;
  /** The account it spends, as `Account.account` names it. Null: not known. */
  account: string | null;
}

export interface Tokens { in: number; out: number; cacheWritten: number; cacheRead: number }
export interface Kind { kind: string; tokens: number }
export type Spent =
  /** From Claude Code's own log: every request, helpers included. */
  | {
    from: "log";
    window: number | null; peak: number | null; compactions: number | null;
    total: number | null; fresh: number | null; reread: number | null;
    /** Biggest first. How they share the total is the desktop's estimate. */
    kinds: Kind[];
    helpers: { count: number; running: number; tokens: number | null } | null;
    /** Seconds. */
    time: { claude: number | null; tools: number | null; helpers: number | null; you: number | null; away: number | null };
  }
  /** From the turns the desktop kept, where there is no such log. */
  | { from: "turns"; turns: number; tokens: Tokens | null; seconds: number | null; waiting: number | null }
  /** The desktop has nothing on this chat. */
  | { from: "nothing" };

export interface WeekProject { key: string; seconds: number | null; turns: number | null; chats: number | null }
export interface Week {
  since: number; until: number;
  /** Seconds east of UTC on the desktop: its days and hours aren't the phone's. */
  offset: number;
  chats: number | null; turns: number | null; seconds: number | null;
  /** Null: no turn reported any. Else what was reported. */
  tokens: Tokens | null;
  before: { turns: number | null; seconds: number | null };
  projects: WeekProject[];
  /** By date, "2026-12-25", only days with a turn. Null: not in the answer. */
  days: Record<string, { turns: number; seconds: number }> | null;
  hours: number[][] | null;
  stopped: { code: string; label: string; count: number }[] | null;
}

export interface Window {
  name: string;
  /** Used, 0 to 100. Null: an answer this app can't read. */
  percent: number | null;
  /** Epoch ms. */
  resets: number | null;
  severity: string;
}
export interface Account {
  provider: string; label: string; account: string; who: string;
  state: "read" | "blocked" | "signed_out" | "reading" | "failed" | "none";
  reason: string | null; error: string | null;
  windows: Window[];
  credits: { has: boolean; unlimited: boolean; balance: string | null; currency: string | null; used: number | null; limit: number | null } | null;
  freeResets: number; plan: string | null;
  /** Epoch seconds, by the desktop. */
  readAt: number | null; live: boolean;
  /** A newer reading is on its way there. */
  reading: boolean;
}
export interface Limits { accounts: Account[]; /** Accounts in the answer that this app can't read. */ unreadable: number }

export interface UsageClient {
  readonly nodeId: string;
  /** What this phone may do there now. */
  level(): Promise<UsageResult<Level>>;
  /** Needs work. Null: the desktop doesn't list this chat. */
  context(chatId: string, project: string): Promise<UsageResult<Context | null>>;
  /** Needs work. */
  spent(chatId: string): Promise<UsageResult<Spent>>;
  /** Needs admin. All projects on that desktop. */
  week(which: "this" | "last"): Promise<UsageResult<Week>>;
  /**
   * Needs admin. THE DESKTOP MAY ASK ITS PROVIDERS, with the accounts signed in there. Only for a
   * person's tap on a button that says so. Never on opening, on a timer or as a retry. What
   * comes back can be an older reading while the desktop fetches a new one.
   */
  limits(sure: { asked: true }): Promise<UsageResult<Limits>>;
}

// ── Reading answers ──────────────────────────────────────────────────────────

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const obj = (x: unknown): Body => (isObject(x) ? x : {});
const rows = (x: unknown): Body[] => (Array.isArray(x) ? x.filter(isObject) : []);
/** A count or an amount. Anything else is not known, which is not 0. */
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
/** Text from the desktop: one line to draw as it is, without the marks that reorder what stands around it. */
export const plain = (x: unknown, most = 200): string => {
  if (typeof x !== "string") return "";
  const s = x.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").trim();
  const all = [...s];
  return all.length > most ? `${all.slice(0, most - 1).join("")}…` : s;
};
const word = (x: unknown, most?: number): string | null => plain(x, most) || null;

function tokensOf(x: unknown): Tokens | null {
  if (!isObject(x)) return null;
  const [i, o, w, r] = [num(x.in), num(x.out), num(x.cache_w), num(x.cache_r)];
  return i === null || o === null || w === null || r === null ? null : { in: i, out: o, cacheWritten: w, cacheRead: r };
}

/** What the desktop takes as a point (server.py normalize_autocompact). */
const pointOf = (x: unknown): number | null => { const n = typeof x === "string" && /^[1-9]\d{5,6}$/.test(x) ? Number(x) : 0; return n >= 100_000 && n <= 1_000_000 ? n : null; };
function compactsOf(row: Body, point: number | null): Compacts {
  const from = typeof row.origin === "string" ? row.origin : "", raw = row.autocompact;
  if (row.device || row.team || /^(team|device-run):/.test(from)) return "unknown";
  if (row.node || isObject(row.mirror) || from.startsWith("mirror:") || (typeof row.project === "string" && row.project.startsWith("@"))) return "elsewhere";
  if (row.node !== "" || typeof row.agent !== "string" || !row.agent) return "unknown";
  if (row.agent !== "claude") return "agent";
  // Without a Claude login the turn that runs now is on another agent, whatever the chat's own is.
  if (num(row.slot) === null) return "unknown";
  if (raw === null) return "unset";
  if (raw === "auto") return "auto";
  return point !== null && row.ctx_window === point ? "set" : "unknown";
}

function contextOf(row: Body): Context {
  const agent = word(row.agent, 40), slot = num(row.slot), point = pointOf(row.autocompact), compacts = compactsOf(row, point);
  const scale = row.autocompact === null || row.autocompact === "auto" ? num(row.ctx_window) || null : null;
  return {
    tokens: num(row.ctx_tokens) || null,             // the desktop reads 0 as "not measured" too
    of: compacts === "set" ? point : scale, compacts, point,
    agent, account: agent === "claude" ? (slot === null ? null : String(slot)) : agent && typeof row.account === "string" ? row.account : null,
  };
}

function logOf(b: Body): Spent {
  const s = obj(b.spent), t = obj(b.time), helpers = Array.isArray(b.helpers) ? rows(b.helpers) : null;
  const fill = Array.isArray(b.series) ? b.series.map((p) => num(Array.isArray(p) ? p[1] : null)) : [];
  const each = helpers?.map((h) => num(h.tokens)) ?? [];
  return {
    from: "log",
    window: num(obj(b.window).total), peak: fill.length && fill.every((n) => n !== null) ? fill.reduce((a, n) => Math.max(a, n), 0) : null,
    compactions: Array.isArray(b.compactions) ? b.compactions.length : null,
    total: num(s.total), fresh: num(s.fresh), reread: num(s.reread),
    kinds: Object.entries(obj(s.kinds)).flatMap(([kind, n]) => { const tokens = num(n); return tokens ? [{ kind: plain(kind, 40), tokens }] : []; }).sort((x, y) => y.tokens - x.tokens),
    helpers: helpers && { count: helpers.length, running: helpers.filter((h) => h.running === true).length, tokens: each.every((n) => n !== null) ? each.reduce((a, n) => a + n, 0) : null },
    time: { claude: num(t.claude), tools: num(t.tools), helpers: num(t.helpers), you: num(t.you), away: num(t.away) },
  };
}

const DAY = 86_400, WEEK = 7 * DAY, MONDAY = 4 * DAY;     // 1970-01-05
/** `since` is a Monday's midnight on the desktop, so it says how far its clock is from UTC. */
export function offsetOf(since: number): number {
  const past = (((since - MONDAY) % WEEK) + WEEK) % WEEK;
  return past > WEEK / 2 ? WEEK - past : -past || 0;
}

function weekOf(b: Body): Week | null {
  const since = num(b.since), until = num(b.until), offset = since === null ? NaN : offsetOf(since);
  if (since === null || until === null || until <= since || !isObject(b.totals) || !Array.isArray(b.projects) || !(offset >= -DAY / 2 && offset <= 14 * 3600)) return null;
  const t = b.totals, before = obj(b.prev);
  const days = Array.isArray(b.days) ? rows(b.days).map((d) => ({ day: d.day, turns: num(d.turns), seconds: num(d.elapsed) })) : null;
  const hours = Array.isArray(b.hours) && b.hours.length === 7 && b.hours.every((r) => Array.isArray(r) && r.length === 24 && r.every((n) => num(n) !== null)) ? (b.hours as number[][]) : null;
  return {
    since, until, offset, hours,
    chats: num(t.sessions), turns: num(t.turns), seconds: num(t.elapsed), tokens: tokensOf(t.tokens),
    before: { turns: num(before.turns), seconds: num(before.elapsed) },
    projects: rows(b.projects).map((p) => ({ key: plain(p.project, 400), seconds: num(p.elapsed), turns: num(p.turns), chats: num(p.sessions) })),
    // One day that can't be read makes a day that is missing mean nothing.
    days: days?.every((d) => typeof d.day === "string" && d.turns !== null && d.seconds !== null)
      ? Object.fromEntries(days.map((d) => [d.day, { turns: d.turns!, seconds: d.seconds! }])) : null,
    // "delivered": the answer reached its reader, so the desktop doesn't list it either.
    stopped: Array.isArray(b.failures) ? rows(b.failures).flatMap((f) => { const count = num(f.n); return count && f.code !== "delivered" ? [{ code: plain(f.code, 40), label: plain(f.label, 80), count }] : []; }) : null,
  };
}

function accountOf(m: Body): Account | null {
  if (typeof m.provider !== "string" || !m.provider || typeof m.available !== "boolean" || !Array.isArray(m.windows)) return null;
  const c = isObject(m.credits) ? m.credits : null, error = word(m.error), reading = m.reading === true;
  return {
    provider: plain(m.provider, 40), label: plain(m.label, 40) || plain(m.provider, 40), account: typeof m.account === "string" ? m.account : "", who: plain(m.who, 120),
    state: m.signed_out === true ? "signed_out" : m.blocked === true ? "blocked" : m.available ? "read" : reading ? "reading" : error ? "failed" : "none",
    reason: word(m.reason), error,
    windows: rows(m.windows).map((w) => {
      const p = num(w.percent), at = typeof w.resets_at === "string" ? Date.parse(w.resets_at) : NaN;
      return { name: plain(w.name, 80) || "Limit", percent: p === null ? null : Math.min(100, p), resets: Number.isFinite(at) ? at : null, severity: plain(w.severity, 20) };
    }),
    credits: c && { has: c.has === true, unlimited: c.unlimited === true, balance: typeof c.balance === "number" ? String(c.balance) : word(c.balance, 40), currency: word(c.currency, 12), used: num(c.used), limit: num(c.limit) },
    freeResets: num(m.resets_free) ?? 0, plan: word(m.plan, 40),
    readAt: num(m.read_at) || null, live: m.live === true, reading,
  };
}

// ── The client ───────────────────────────────────────────────────────────────

const no = (problem: UsageProblem): { ok: false; problem: UsageProblem } => ({ ok: false, problem });
const unread = () => no({ kind: "desktop", message: "an answer this app can't read" });
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);

/** As shared/node/client.ts reads a refusal, for reads only. */
function refusal(status: number, body: unknown): UsageProblem {
  const b = obj(body) as ErrorBody, message = plain(b.error) || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  return { kind: status >= 400 && status < 500 ? "invalid" : "desktop", message };
}

export function createUsageClient(link: NodeLink, nodeId: string): UsageClient {
  async function get(path: string): Promise<UsageResult<Body>> {
    let got;
    try {
      got = await link.request({ nodeId, method: "GET", path });
    } catch (e) {
      return no(problemOf(e, false));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body));
    return isObject(got.body) ? { ok: true, value: got.body } : unread();
  }
  /** A route with no chat in its name is only "not found" on a desktop without it. */
  const whole = async (path: string) => {
    const got = await get(path);
    return !got.ok && got.problem.kind === "not_found" ? no({ kind: "unavailable", message: "this desktop doesn't have that" }) : got;
  };

  return {
    nodeId,
    async level() {
      const got = await get("/node/info");
      if (!got.ok) return got;
      const { id, level } = got.value;
      if (id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
      return level === "run" || level === "work" || level === "admin" ? { ok: true, value: level } : unread();
    },
    async context(chatId, project) {
      const got = await whole(`/node/api/sessions?project=${encodeURIComponent(project)}`);
      if (!got.ok) return got;
      if (!Array.isArray(got.value.sessions)) return unread();
      const row = rows(got.value.sessions).find((r) => r.id === chatId);
      return { ok: true, value: row ? contextOf(row) : null };
    },
    async spent(chatId) {
      if (!isId(chatId)) return no({ kind: "invalid", message: "not a chat id" });
      const log = await get(`/node/api/sessions/${chatId}/meter`);
      if (!log.ok) return log;
      if (isObject(log.value.spent) && isObject(log.value.window)) return { ok: true, value: logOf(log.value) };
      // A desktop without the route reads it as the chat itself, and answers with the transcript.
      if (Array.isArray(log.value.events)) return no({ kind: "unavailable", message: "this desktop doesn't have that" });
      if (Object.keys(log.value).length) return unread();
      const kept = await get(`/node/api/sessions/${chatId}/breakdown`);
      if (!kept.ok) return kept;
      const turns = num(kept.value.turns);
      if (turns === null) return unread();
      // It answers all zeros when it fails, so no turns says nothing about the chat.
      return { ok: true, value: turns === 0 ? { from: "nothing" } : { from: "turns", turns, tokens: tokensOf(kept.value.tokens), seconds: num(kept.value.wall), waiting: num(kept.value.waiting_s) } };
    },
    async week(which) {
      const got = await whole(`/node/api/report${which === "last" ? "?back=1" : ""}`);
      if (!got.ok) return got;
      const value = weekOf(got.value);
      return value ? { ok: true, value } : unread();
    },
    async limits(sure) {
      if (sure?.asked !== true) return no({ kind: "invalid", message: "reading the limits needs a person's tap" });
      // Without `fresh`: that would make the desktop ask again for readings it just got.
      const got = await whole("/node/api/provider-usage");
      if (!got.ok) return got;
      if (!Array.isArray(got.value.providers)) return unread();
      const all = got.value.providers.map((m) => (isObject(m) ? accountOf(m) : null)), accounts = all.filter((a) => a !== null);
      return { ok: true, value: { accounts, unreadable: all.length - accounts.length } };
    },
  };
}
