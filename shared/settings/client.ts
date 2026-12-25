/**
 * One desktop's everyday settings, over the same `NodeLink` as shared/node.
 *
 * They are the desktop's, for every project and everybody who uses it; the phone only asks. A
 * change goes in two steps. `prepare` reads the desktop again and says what would change. `commit`
 * takes that plan with a person's yes, reads who answers, this phone's access and the setting once
 * more, and sends one request that names one setting. A plan works once. No answer is "uncertain"
 * and nothing is ever sent again by itself: `look` reads what the setting is now.
 *
 * Only routes that change just the setting they are given are here, and only those that can be
 * read without fetching anything secret, and only what this phone can say the whole effect of. The desktop's System settings can't: that route puts the
 * end of the bot's and the dashboard's token in every answer, to a save too. What is left out and
 * why: ON_DESKTOP in words.ts.
 *
 * No route takes a version. So a change made there between the last read and the write is
 * overwritten, for that one setting; the others are never sent along.
 */
import { problemOf, type ErrorBody, type Method, type NodeInfo, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { EXTRAS, GIT_STAYS, SAVERS } from "./words.ts";
import type { FeatureWire, GitLevel, GitWire, Hours, NoticesWire, SaverMode, SaverWire } from "./wire.ts";

export type SettingsProblem =
  | Problem
  /** That desktop doesn't have this, or this app doesn't know what it means there. */
  | { kind: "unavailable"; message: string }
  /** It isn't what the person saw any more. Nothing was sent. */
  | { kind: "changed"; message: string };
export type SettingsResult<T> = { ok: true; value: T } | { ok: false; problem: SettingsProblem };

export interface Notify { quietOn: boolean; hours: Hours; awayMin: number }
/** `cost` in the desktop's own words. */
export interface Extra { key: string; on: boolean; label: string; cost: string }
/** What holds on that desktop where neither the chat nor its project has a level. Only read: GIT_STAYS in words.ts. */
export interface Git { level: GitLevel; picked: boolean }
export interface Parts { notify: Notify; extras: Extra[]; savers: SaverWire[]; git: Git }
export type PartName = keyof Parts;

export interface Board {
  nodeId: string;
  /** The desktop's own name. */
  desktop: string;
  /** Null: it couldn't be read. It is only shown: the switch itself is the desktop's. */
  experimental: boolean | null;
  /** Each by itself, so one that a desktop lacks doesn't hide the rest. */
  parts: { [K in PartName]: SettingsResult<Parts[K]> };
}

/** One setting, with what the person saw. */
export type Change =
  /** Whether they hold at all. The times are a setting of their own. */
  | { what: "quiet"; from: boolean; to: boolean }
  | { what: "hours"; from: Hours; to: Hours }
  | { what: "away"; from: number; to: number }
  | { what: "extra"; key: string; from: boolean; to: boolean }
  | { what: "saver"; key: string; from: SaverMode; to: SaverMode };

export interface Plan {
  readonly change: Change;
  readonly nodeId: string; readonly desktop: string;
  /** Which setting: nothing else goes out for the same one while its answer is missing. */
  readonly target: string;
  /** The desktop's own word for it, and for its cost. */
  readonly label: string; readonly cost: string;
  readonly experimental: boolean | null;
  /** Of quiet hours: whether they are on there. New times do nothing while they are off. */
  readonly quietOn: boolean | null;
  readonly post: { readonly sub: string; readonly body: Record<string, unknown> };
}
export interface Yes { confirmed: true }
/** `kept` false: the desktop answered, and has something else than was asked. `value`: all of that part, as it is now. */
export interface Done { kept: boolean; value: { [K in PartName]: { part: K; now: Parts[K] } }[PartName] }
/** After a lost answer. "as_asked" may be somebody else's doing, and "as_before" may still change: it can arrive late. */
export type Fate = "as_asked" | "as_before" | "other";

export interface SettingsClient {
  readonly nodeId: string;
  open(): Promise<SettingsResult<Board>>;
  prepare(change: Change): Promise<SettingsResult<Plan>>;
  commit(plan: Plan, yes: Yes): Promise<SettingsResult<Done>>;
  /** Only reads. */
  look(plan: Plan): Promise<SettingsResult<Fate>>;
  /** What was reviewed until now can no longer be sent: this phone lost its access, or somebody else answered. */
  revoke(): void;
  /** The desktop is no longer paired. Nothing leaves through this client from here on, not even what was being checked. */
  close(): void;
}

export const GIT_LEVELS: readonly GitLevel[] = ["off", "ask", "commit", "push"];
export const SAVER_MODES: readonly SaverMode[] = ["off", "trial", "on"];
export const AWAY_MAX = 120;
/** The switches of the desktop's flows. Turning one on there can start waiting work at once, so they stay there. */
export const FLOW_SWITCHES: ReadonlySet<string> = new Set(["router", "autopick", "nextstep", "ticketruns", "ticketapprove", "mergereview", "smartzone"]);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (problem: SettingsProblem): { ok: false; problem: SettingsProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
/** Its words go on this phone's screen, on one line and not without end. */
const said = (x: unknown): string => (typeof x === "string" ? [...x.replace(/\s+/g, " ").trim()].slice(0, 200).join("") : "");

const readHours = (q: unknown): Hours | null =>
  isObject(q) && typeof q.from === "string" && TIME.test(q.from) && typeof q.to === "string" && TIME.test(q.to) && typeof q.needs === "boolean" ? { from: q.from, to: q.to, needs: q.needs } : null;

/** How each part is asked for and read. Null: an answer this app can't read. The answer to a write reads the same way. */
const PARTS: { [K in PartName]: { sub: string; read: (b: Obj) => Parts[K] | null } } = {
  notify: { sub: "notices", read(b) {
    const p = (b as unknown as Partial<NoticesWire>).prefs, hours = readHours(p?.quiet);
    return p && hours && typeof p.quiet.on === "boolean" && typeof p.away_min === "number" ? { quietOn: p.quiet.on, hours, awayMin: p.away_min } : null;
  } },
  extras: { sub: "aifeatures", read: ({ features: f }) => (Array.isArray(f) && f.every((x) => isObject(x) && typeof x.key === "string" && typeof x.enabled === "boolean")
    ? (f as FeatureWire[]).filter((x) => !x.parent && !FLOW_SWITCHES.has(x.key)).map((x) => ({ key: x.key, on: x.enabled, label: said(x.label) || x.key, cost: said(x.cost) })) : null) },
  savers: { sub: "savers", read: ({ savers: s }) => (Array.isArray(s) && s.every((x) => isObject(x) && typeof x.key === "string" && SAVER_MODES.includes(x.mode as SaverMode))
    ? (s as SaverWire[]).map((x) => ({ key: x.key, label: said(x.label) || x.key, hint: said(x.hint), mode: x.mode, target: x.target, trial: isObject(x.trial) ? { n: x.trial.n, tokens: x.trial.tokens, tools: x.trial.tools, errors_on: x.trial.errors_on, errors_off: x.trial.errors_off } : null })) : null) },
  git: { sub: "git-level", read(b) {
    const g = b as unknown as GitWire, level = g.machine ?? g.default;
    return "machine" in b && GIT_LEVELS.includes(level as GitLevel) ? { level: level as GitLevel, picked: g.machine !== null } : null;
  } },
};
const PART_OF: Record<Change["what"], PartName> = { quiet: "notify", hours: "notify", away: "notify", extra: "extras", saver: "savers" };

/** What the setting of this change is in a part just read. Undefined: it isn't there. */
function valueIn(c: Change, now: Parts[PartName]): Change["from"] | undefined {
  switch (c.what) {
    case "quiet": return (now as Notify).quietOn;
    case "hours": return (now as Notify).hours;
    case "away": return (now as Notify).awayMin;
    case "extra": return (now as Extra[]).find((x) => x.key === c.key)?.on;
    case "saver": return (now as SaverWire[]).find((x) => x.key === c.key)?.mode;
  }
}
const same = (a: unknown, b: unknown): boolean => (isObject(a) && isObject(b) ? ["from", "to", "needs"].every((k) => a[k] === b[k]) : a === b);

/** Why this can't be asked for, or null. The desktop drops some of these without a word, with a 200. */
export function fault(c: Change): string | null {
  // Not only a type: an older screen or a saved change could still ask for it.
  if (!Object.hasOwn(PART_OF, c.what)) return (c.what as string) === "git" ? GIT_STAYS : "This app can't change that.";
  if (same(c.from, c.to)) return "That is what it is already.";
  switch (c.what) {
    case "quiet": return typeof c.to !== "boolean" ? "on or off" : null;
    case "hours":
      if (!TIME.test(c.to.from) || !TIME.test(c.to.to)) return "Write both times as hours and minutes, such as 22:00.";
      return c.to.from === c.to.to ? "The two times are the same, so it would never be quiet." : null;
    case "away": return Number.isInteger(c.to) && c.to >= 1 && c.to <= AWAY_MAX ? null : `Give a whole number of minutes, from 1 to ${AWAY_MAX}.`;
    case "extra": return typeof c.to !== "boolean" ? "on or off" : FLOW_SWITCHES.has(c.key) ? "That switch belongs to the desktop's flows. Change it there." : null;
    case "saver": return SAVER_MODES.includes(c.to) ? null : "off, trial or on";
  }
}
function postOf(c: Change): Plan["post"] {
  switch (c.what) {
    case "quiet": return { sub: "notices", body: { op: "prefs", patch: { quiet: { on: c.to } } } };
    case "hours": return { sub: "notices", body: { op: "prefs", patch: { quiet: { from: c.to.from, to: c.to.to, needs: c.to.needs } } } };
    case "away": return { sub: "notices", body: { op: "prefs", patch: { away_min: c.to } } };
    // `enabled` has to be there and a boolean: without it the desktop drops the saved choice, and any text counts as on.
    case "extra": return { sub: "aifeatures", body: { key: c.key, enabled: c.to } };
    case "saver": return { sub: "savers", body: { key: c.key, mode: c.to } };
  }
}
/** A review is what the person said yes to, so nothing in it changes afterwards. */
function fixed<T>(x: T): T {
  if (typeof x === "object" && x !== null) { Object.values(x).forEach(fixed); Object.freeze(x); }
  return x;
}
export const targetOf = (c: Change): string => ("key" in c ? `${c.what}:${c.key}` : c.what);

/** As shared/node/client.ts reads a refusal, plus a route that isn't there. */
function refusal(status: number, body: unknown, write: boolean): SettingsProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", message: "this desktop doesn't have that" };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createSettingsClient(link: NodeLink, nodeId: string): SettingsClient {
  /** The reviews made here and not sent yet. Nothing else can be sent: not one of an earlier pairing, nor one put together elsewhere. */
  let live = new WeakSet<Plan>();
  let closed = false;

  async function call<T>(method: Method, path: string, read: (b: Obj) => T | null, body?: unknown): Promise<SettingsResult<T>> {
    const write = method === "POST";
    if (closed) return no({ kind: "not_paired", message: "this phone isn't paired with that desktop any more" });
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    const value = isObject(got.body) ? read(got.body) : null;
    return value === null ? no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" }) : ok(value);
  }
  const part = <K extends PartName>(k: K) => call<Parts[K]>("GET", `/node/api/${PARTS[k].sub}`, PARTS[k].read);
  const switched = async (): Promise<boolean | null> => {
    const got = await call("GET", "/node/api/experimental", (b) => (typeof b.enabled === "boolean" ? { on: b.enabled } : null));
    return got.ok ? got.value.on : null;
  };
  /** The right desktop, and this phone may still change its settings. Asked before every read and write. */
  async function who(): Promise<SettingsResult<NodeInfo>> {
    const got = await call<NodeInfo>("GET", "/node/info", (b) => (typeof b.id === "string" && typeof b.name === "string" && typeof b.level === "string" ? b as unknown as NodeInfo : null));
    if (!got.ok) return got;
    if (got.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    return got.value.level === "admin" ? got : no({ kind: "access", message: `this phone's access there is "${got.value.level}"` });
  }
  async function current(c: Change): Promise<SettingsResult<{ info: NodeInfo; now: Parts[PartName]; value: Change["from"] }>> {
    const info = await who();
    if (!info.ok) return info;
    const got = await part(PART_OF[c.what]);
    if (!got.ok) return got;
    const value = valueIn(c, got.value);
    return value === undefined ? no({ kind: "unavailable", message: "this desktop doesn't have that setting" }) : ok({ info: info.value, now: got.value, value });
  }
  const moved = no({ kind: "changed", message: "It was changed there meanwhile. Nothing was sent." });

  return {
    nodeId,
    async open() {
      const info = await who();
      if (!info.ok) return info;
      const [notify, extras, savers, git, experimental] = await Promise.all([part("notify"), part("extras"), part("savers"), part("git"), switched()]);
      return ok({ nodeId, desktop: info.value.name, experimental, parts: { notify, extras, savers, git } });
    },
    async prepare(asked) {
      const c = JSON.parse(JSON.stringify(asked)) as Change, wrong = fault(c), made = live; // a copy: a form goes on being typed in
      if (wrong) return bad(wrong);
      // One from a newer desktop: nobody here can say what it would do, so there is nothing to confirm.
      if ((c.what === "extra" && !Object.hasOwn(EXTRAS, c.key)) || (c.what === "saver" && !Object.hasOwn(SAVERS, c.key))) return no({ kind: "unavailable", message: "this app doesn't know that setting" });
      const got = await current(c);
      if (!got.ok) return got;
      if (!same(got.value.value, c.from)) return moved;
      const row = c.what === "extra" ? (got.value.now as Extra[]).find((x) => x.key === c.key) : c.what === "saver" ? (got.value.now as SaverWire[]).find((x) => x.key === c.key) : undefined;
      const plan: Plan = fixed({
        change: c, nodeId, desktop: got.value.info.name, target: targetOf(c), label: row?.label ?? "", cost: row && "cost" in row ? row.cost : "",
        experimental: c.what === "extra" ? await switched() : null, quietOn: c.what === "hours" ? (got.value.now as Notify).quietOn : null, post: postOf(c),
      });
      if (made !== live) return moved;
      live.add(plan);
      return ok(plan);
    },
    async commit(p, yes) {
      if (p.nodeId !== nodeId) return bad("This is about another desktop.");
      if (yes.confirmed !== true) return bad("Nobody confirmed this.");
      const wrong = fault(p.change), mine = live;
      if (wrong) return bad(wrong);
      if (!mine.delete(p)) return bad("This was sent already, or isn't up to date any more. Look at it as it is now.");
      const c = p.change, k = PART_OF[c.what], so = await current(c);
      if (!so.ok) return so;
      if (mine !== live || !same(so.value.value, c.from)) return moved;
      const got = await call<Parts[PartName]>("POST", `/node/api/${p.post.sub}`, PARTS[k].read, p.post.body);
      return got.ok ? ok({ kept: same(valueIn(c, got.value), c.to), value: { part: k, now: got.value } as Done["value"] }) : got;
    },
    async look(p) {
      const wrong = fault(p.change);
      if (wrong) return bad(wrong);
      const got = await current(p.change);
      if (!got.ok) return got;
      return ok(same(got.value.value, p.change.to) ? "as_asked" : same(got.value.value, p.change.from) ? "as_before" : "other");
    },
    revoke() { live = new WeakSet(); },
    close() { closed = true; },
  };
}
