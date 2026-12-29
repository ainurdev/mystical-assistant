/**
 * One desktop's provider accounts, over the same `NodeLink` as shared/node: which there are,
 * whether each can work, and turning an added Claude login off or on.
 *
 * Nothing is read before `allow(true)`, a person's own yes: the first read there can save a setting
 * (wire.ts). Before it, only who answers and this phone's access are asked.
 *
 * They are the desktop's, for every project there. A change goes in two steps. `prepare` reads the
 * desktop again and says what would change. `commit` takes that plan with a person's yes, reads who
 * answers, this phone's access and every account once more, and sends one request only when all of it
 * is what the person saw. Then it reads back what the desktop has: its {ok: true} is also given
 * when saving failed (accounts.py _save). A plan works once. No answer is "uncertain" and nothing is
 * ever sent again by itself: `look` only reads.
 *
 * Text from an answer that this file doesn't know is dropped, never shown: it may hold anything.
 *
 * No route takes a version. So a change made there between the last read and the write is not
 * noticed. It names one login and one state, so nothing else is overwritten. Nor does any route a
 * phone may read say which account a login is: another one signed in under the same number, with the
 * same name before the @ or the same given name, looks the same. That is why every change takes a second yes, and
 * why a login without any name can't be turned off or on.
 */
import { problemOf, type ErrorBody, type Method, type NodeInfo, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { BACK, NEEDS_TEST, permit, safeName, withdraw } from "./guard.ts";
import type { SwitchWire } from "./wire.ts";

export type ProvidersProblem =
  | Problem
  /** That desktop doesn't have this. */
  | { kind: "unavailable"; message: string }
  /** It isn't what the person saw any more. Nothing was sent. */
  | { kind: "changed"; message: string }
  /** Nobody agreed yet to the read that can save a setting there. Nothing was asked for. */
  | { kind: "ask"; message: string }
  /** The app or its page was left before it was sent. Nothing was sent. */
  | { kind: "left"; message: string };
export type ProvidersResult<T> = { ok: true; value: T } | { ok: false; problem: ProvidersProblem };

/** `untested`: signed in, and the desktop hasn't seen its read-only mode, which only reviews need. `unknown`: this app can't tell. */
export type AccountState = "ready" | "untested" | "off" | "signed_out" | "spent" | "missing" | "removed" | "unknown";
export interface Account {
  key: string;
  agent: string;
  /** "claude": its number. Null for every other agent. */
  slot: number | null;
  /** Null: the desktop gave no name, as for an agent's own login, or it is `hidden`. */
  label: string | null;
  /** Its name looks like more than a name (guard.ts safeName), so it is kept nowhere. */
  hidden: boolean;
  /** Another Claude login there has the same name. */
  twin: boolean;
  state: AccountState;
  /** When a spent one has room again, by the desktop's clock: "14:30" or "Fri 14:30". */
  back: string | null;
  /** Runs on a saved API key. Only known while it is ready. */
  apiKey: boolean;
  /** Reviews on that desktop use it. */
  reviewer: boolean;
}
export interface Board { nodeId: string; /** The desktop's own name. */ desktop: string; accounts: Account[] }

export interface Change { slot: number; on: boolean }
export interface Plan {
  readonly change: Change;
  readonly nodeId: string; readonly desktop: string;
  /** The login as the person sees it before the change. */
  readonly login: Account;
  /** The other Claude logins that are ready now. */
  readonly others: readonly Account[];
  /** Everything the review rests on. Read anew before sending, it has to be the same. */
  readonly seen: string;
  /** Off, and no other Claude login is known to be ready. */
  readonly last: boolean;
  readonly body: SwitchWire;
}
/** `account`: they agreed that messages can go to another account than they think of (words.ts `second`). */
export interface Yes { confirmed: true; account: true }
/** `kept` null: the desktop said yes, and couldn't be read afterwards. False: it has something else. */
export interface Done { kept: boolean | null; board: Board | null; /** Why it couldn't be read. */ trouble: ProvidersProblem | null }
/** After a lost answer. "as_asked" may be somebody else's doing, and "as_before" may still change: it can arrive late. */
export type Fate = "as_asked" | "as_before" | "other";

export interface ProvidersClient {
  readonly nodeId: string;
  /** A person agreed to the read of the accounts there, or that no longer counts. */
  allow(yes: boolean): void;
  allowed(): boolean;
  open(): Promise<ProvidersResult<Board>>;
  prepare(change: Change): Promise<ProvidersResult<Plan>>;
  /** `still`: asked right before the request goes out. False: the app was left, so it doesn't. */
  commit(plan: Plan, yes: Yes, still?: () => boolean): Promise<ProvidersResult<Done>>;
  /** Only reads. */
  look(plan: Plan): Promise<ProvidersResult<{ fate: Fate; board: Board }>>;
  /** The desktop is no longer paired. Nothing leaves through this client from here on, not even what was being checked. */
  close(): void;
}

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const no = (problem: ProvidersProblem): { ok: false; problem: ProvidersProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

const KEY = /^([a-z][a-z0-9_-]{0,31}):([A-Za-z0-9_-]{0,64})$/;
const STATES: Readonly<Record<string, AccountState>> = {
  "signed in": "ready", "API key": "ready", "turned off in Accounts": "off", "not signed in": "signed_out",
  "not installed": "missing", "account removed": "removed",
};
/** A name goes on the screen: on one line, not without end, and nothing in it can turn the text around. */
const named = (x: string): string | null => [...x.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim()].slice(0, 60).join("") || null;

function accountOf(x: unknown, reviewers: ReadonlySet<unknown>): Account | null {
  if (!isObject(x) || typeof x.key !== "string" || typeof x.agent !== "string" || typeof x.label !== "string" || typeof x.ok !== "boolean" || typeof x.status !== "string") return null;
  const [, agent, id] = KEY.exec(x.key) ?? [];
  if (!agent || id === undefined || agent !== x.agent) return null;
  const slot = agent === "claude" ? (/^[1-9]\d?$/.test(id) ? Number(id) : NaN) : null;
  if (Number.isNaN(slot)) return null;
  const back = BACK.exec(x.status)?.[1] ?? null;
  let state: AccountState = back ? "spent" : NEEDS_TEST.test(x.status) ? "untested" : Object.hasOwn(STATES, x.status) ? STATES[x.status]! : "unknown";
  // Its own yes or no has to say the same as its sentence, or this app misreads it.
  if (x.ok !== (state === "ready")) state = "unknown";
  const hidden = x.hidden === true || !safeName(x.label);
  return { key: x.key, agent, slot, label: hidden ? null : named(x.label), hidden, twin: false, state, back, apiKey: x.status === "API key", reviewer: reviewers.has(x.key) };
}
/** Null: an answer this app can't read. One row it can't read, or two of one key, spoil it all: a gap would go unseen. */
export function readAccounts(b: Obj): Account[] | null {
  if (!Array.isArray(b.accounts) || !Array.isArray(b.reviewers)) return null;
  const on = new Set<unknown>(b.reviewers), all = b.accounts.map((x) => accountOf(x, on));
  if (!all.every((a) => a !== null) || new Set(all.map((a) => a.key)).size !== all.length) return null;
  const same = (a: Account): string => a.label!.normalize("NFKC").toLowerCase(), claude = all.filter((a) => a.slot !== null && a.label !== null);
  for (const a of claude) a.twin = claude.some((b) => b !== a && same(b) === same(a));
  return all;
}

/** Why this phone can't turn it off or on, or null. */
export function fixed(a: Account): "agent" | "default" | "gone" | "unknown" | "hidden" | "unnamed" | "twin" | null {
  return a.slot === null ? "agent" : a.slot === 1 ? "default" : a.state === "removed" ? "gone" : a.state === "unknown" ? "unknown"
    // Nobody can say whose it is, so nobody can agree to it.
    : a.hidden ? "hidden" : !hasName(a) ? "unnamed" : a.twin ? "twin" : null;
}
/** "account 3" is what the desktop calls a login it knows no email or given name of. */
export const hasName = (a: Account): boolean => a.label !== null && a.label !== `account ${a.slot}`;
const isOn = (a: Account): boolean => a.state !== "off";
const othersOf = (all: readonly Account[], slot: number): Account[] => all.filter((a) => a.slot !== null && a.slot !== slot && a.state === "ready");
/** All Claude logins, also those that aren't ready: messages can go from one to another. */
const seenOf = (desktop: string, all: readonly Account[]): string => JSON.stringify([desktop, all.filter((a) => a.slot !== null).map((a) => [a.key, a.label, a.hidden, a.state, a.reviewer])]);

/** As shared/node/client.ts reads a refusal, plus a route that isn't there. The desktop's own words stay out of it. */
function refusal(status: number, body: unknown, write: boolean): ProvidersProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 404) return { kind: "unavailable", message };
  if (status === 409) return { kind: "conflict", message: "the desktop is busy with it" };
  if (status >= 400 && status < 500) return { kind: "invalid", message: "The desktop said no to this. Nothing was changed." };
  return { kind: write ? "uncertain" : "desktop", message };
}

export function createProvidersClient(link: NodeLink, nodeId: string): ProvidersClient {
  const used = new WeakSet<Plan>();
  let closed = false, agreed = false;

  async function call<T>(method: Method, path: string, read: (b: Obj) => T | null, body?: unknown): Promise<ProvidersResult<T>> {
    const write = method === "POST", gone = no({ kind: "not_paired", message: "this phone isn't paired with that desktop any more" });
    if (closed) return gone;
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (closed && !write) return gone;
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    const value = isObject(got.body) ? read(got.body) : null;
    return value === null ? no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" }) : ok(value);
  }
  /** The right desktop, this phone's access there, and every account. Asked before every write. */
  async function read(): Promise<ProvidersResult<Board>> {
    const info = await call<NodeInfo>("GET", "/node/info", (b) => (typeof b.id === "string" && typeof b.name === "string" && typeof b.level === "string" ? b as unknown as NodeInfo : null));
    if (!info.ok) return info;
    if (info.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    if (info.value.level !== "admin") return no({ kind: "access", message: "not this phone's to see" });
    if (!agreed) return no({ kind: "ask", message: "reading the accounts can save a setting there" });
    const all = await call("GET", "/node/api/council/settings", readAccounts);
    return all.ok ? ok({ nodeId, desktop: named(info.value.name) ?? nodeId.slice(0, 6), accounts: all.value }) : all;
  }
  const moved = no({ kind: "changed", message: "It was changed there meanwhile. Nothing was sent." });

  return {
    nodeId,
    allow(yes) { agreed = yes; },
    allowed: () => agreed,
    open: read,
    async prepare({ slot, on }) {
      if (!Number.isInteger(slot) || typeof on !== "boolean") return bad("Which login, and on or off?");
      if (slot === 1) return bad("The desktop's own login can't be turned off.");
      const got = await read();
      if (!got.ok) return got;
      const { desktop, accounts } = got.value, login = accounts.find((a) => a.slot === slot);
      if (!login || fixed(login) === "gone") return no({ kind: "changed", message: "That login isn't there any more." });
      if (["hidden", "unnamed", "twin"].includes(fixed(login) ?? "")) return no({ kind: "unavailable", message: "nobody can say for certain which login that is" });
      if (fixed(login)) return no({ kind: "unavailable", message: "this app can't tell how that login stands" });
      if (isOn(login) === on) return moved;
      const others = othersOf(accounts, slot);
      return ok(Object.freeze({
        change: Object.freeze({ slot, on }), nodeId, desktop, login, others, seen: seenOf(desktop, accounts),
        last: !on && others.length === 0, body: Object.freeze({ action: on ? "enable" : "disable", slot }),
      } satisfies Plan));
    },
    async commit(p, yes, still = () => true) {
      if (p.nodeId !== nodeId) return bad("This is about another desktop.");
      if (yes.confirmed !== true) return bad("Nobody confirmed this.");
      if (yes.account !== true) return bad("Messages can go to another account. That needs its own yes.");
      if (used.has(p)) return bad("This was sent once already.");
      used.add(p);
      const { slot, on } = p.change, so = await read();
      if (!so.ok) return so;
      if (seenOf(so.value.desktop, so.value.accounts) !== p.seen) return moved;
      if (!still()) return no({ kind: "left", message: "The app was left before it was sent. Nothing was sent." });
      // The app's connection lets this one body through, once (guard.ts).
      permit(nodeId, p.body);
      const got = await call("POST", "/node/api/accounts", (b) => (b.ok === true ? true : null), p.body);
      withdraw(p.body);
      if (!got.ok) return got;
      const after = await read(), row = after.ok ? after.value.accounts.find((a) => a.slot === slot) : undefined;
      return ok(after.ok ? { kept: !!row && !fixed(row) && isOn(row) === on, board: after.value, trouble: null } : { kept: null, board: null, trouble: after.problem });
    },
    async look(p) {
      const got = await read();
      if (!got.ok) return got;
      const a = got.value.accounts.find((x) => x.slot === p.change.slot);
      return ok({ board: got.value, fate: !a || fixed(a) || a.label !== p.login.label ? "other" as const : isOn(a) === p.change.on ? "as_asked" as const : "as_before" as const });
    },
    close() { closed = true; },
  };
}
