/**
 * One desktop's automations and waits, and what it sends where, over the same `NodeLink` as shared/node.
 *
 * Everything runs and is scheduled on the desktop; this only reads, and asks. What changes
 * something there goes in two steps. `prepare` reads the desktop again and says exactly what
 * would happen: which automation, project and folder, with what access, and when. `commit` takes
 * that plan with a person's yes, reads once more, and sends one request if nothing it was about
 * has changed. A plan works once. No answer is "uncertain", and nothing is ever sent again by
 * itself: `find` looks at what became of it.
 *
 * The folder matters most. An automation has no worktree of its own: it runs in the project's
 * folder, or, continuing one chat, in that chat's. When that chat's worktree is gone the desktop
 * goes on in the project's main checkout without a word (runner.py _finalize_run_context), and
 * when the chat is gone it starts a new one there. So a folder that can't be found in git's own
 * list stops the plan.
 *
 * Finding it is enough only for what starts now. A schedule starts later, the desktop keeps no
 * folder with it and checks none, and a look today says nothing about that day. So an automation
 * that goes on in a worktree's chat is never made active from here, also while the worktree is
 * there ("unsafe"). It can be edited while it is paused, run once, paused and removed. Even then a
 * moment is left between the last look and the desktop's own start that nobody guards.
 *
 * Run now, a draft's one run, a script's chat and a check start at once or are refused: none of
 * them is queued. Letting a wait go on is the one thing here that is. The desktop puts it in the
 * queue of the chat that waits, without a folder, so it is asked for only when that chat, not the
 * one it waits for, was read just now as working in the main checkout ("held" otherwise). That is
 * the rule of shared/projects/pins.ts for its queue routes, which don't include this one; its
 * `mayQueue` can be handed in as a second say. Ending a wait starts nothing and needs none of it.
 */
import { problemOf, type Chat, type ErrorBody, type Level, type Method, type NodeInfo, type NodeLink, type Problem, type RefusalWhy } from "../node/index.ts";
import { epochOf, measure, noonOf, startsAtOnce, type Zone } from "./clock.ts";
import { ASKS_NOTHING, changed, configOf, faults, toBody, toTrigger, whenFault, type Draft, type Field } from "./draft.ts";
import type { Auto, Listing, Notices, Parsed, Prefs, Tested, Trigger, WaitStatus } from "./wire.ts";

export type AutoProblem =
  | Problem
  /** The desktop's Experimental switch is off, and automations with it. */
  | { kind: "off"; message: string }
  /** That desktop, or this route of it, doesn't have this. */
  | { kind: "unavailable"; message: string }
  /** It isn't what the person saw any more. Nothing was sent. `now` as it is, when it is still there. */
  | { kind: "changed"; message: string; fields: Field[]; now: Auto | null }
  /** Where it would run can't be told for certain. Nothing was sent. */
  | { kind: "folder"; message: string }
  /** On, it would go on in a worktree's chat, and this desktop can't hold it to that worktree. Nothing was sent. */
  | { kind: "unsafe"; message: string; place: Place }
  /** A wait whose own chat isn't known to work in the main checkout, so the desktop's queue could start it elsewhere. Nothing was sent. */
  | { kind: "held"; message: string };
export type AutoResult<T> = { ok: true; value: T } | { ok: false; problem: AutoProblem };

export interface Board {
  nodeId: string;
  /** The desktop's own name. */
  desktop: string;
  listing: Listing;
  names: Record<string, string>;
  /** Null: its clock couldn't be read. */
  zone: Zone | null;
  /** The projects folder there. */
  base: string | null;
  /** By id: where the chat of one that continues a chat works now. One that couldn't be asked is left out. */
  follows: Record<string, Follow>;
}
/** Where a run starts. `strays`: its agent was last seen working in this other tree of the project (`work_cwd`). */
export type Place =
  /** The project's own folder, on whatever branch is there. `path` null: a folder without git. */
  | { kind: "main"; path: string | null; branch: string | null; strays?: string }
  /** Only through a continuing chat that works there. */
  | { kind: "worktree"; path: string; branch: string | null; strays?: string };
export type Follow = { ok: true; place: Place } | { ok: false; message: string };
/** Whether a run depends on a worktree that can go before it starts. */
export const bound = (p: Place): boolean => p.kind === "worktree" || p.strays !== undefined;
/** A moment, and how far the desktop's clock is ahead of UTC on that day. Null: not known. */
export interface Moment { at: number; offset: number | null }
export interface Wait {
  chatId: string; title: string | null; project: string | null; mode: string | null; cwd: string | null;
  /** Another tree its agent was last seen working in. */
  strays: string | null;
  /** It runs on this other machine. */
  node: string | null;
  /** Only a wait for another chat can be ended from outside. */
  kind: "chat" | "checks" | "helpers" | "other";
  label: string; on: string | null; then: string | null; since: number | null;
  /** Why it can't be let go on from here, as far as the list could see. `prepare` looks again whatever this says. */
  held?: string | null;
}
/** `mayQueue` of shared/projects/pins.ts, by its shape. Only a fresh yes for the project's own folder counts. */
export type MayQueue = (nodeId: string, chatId: string) => Promise<{ ok: true; folder: string | null; basis: string } | { ok: false; message: string }>;

/** What the app adds before an agent may start there. Left out, the client's own checks stand alone. */
export interface Gates {
  mayQueue?: MayQueue;
  /** `mayRun` of the same pins: a run in a chat it goes on in needs that chat in the folder and on the branch it was last seen in. */
  mayRun?: MayQueue;
  /** Why nothing may start in that chat now, or in a new one without `chatId`: its agent or login is being changed from here. */
  blocked?: (nodeId: string, chatId?: string) => string | null;
}

/** What a person asked for, with the thing as they saw it. */
export type Ask =
  | { do: "create"; draft: Draft; on: boolean }
  | { do: "save"; base: Auto; draft: Draft }
  | { do: "run" | "pause" | "resume" | "remove"; seen: Auto }
  /** Run a draft once, in a chat of its own, without keeping it. */
  | { do: "try"; draft: Draft }
  /** Really run a timer's command or script, once. */
  | { do: "test"; draft: Draft }
  /** Start a chat in which an agent writes the timer's script. */
  | { do: "script"; draft: Draft; wanted: string }
  | { do: "wake" | "unwait"; wait: Wait };

export interface Plan {
  readonly ask: Ask;
  readonly nodeId: string; readonly desktop: string;
  /** What it acts on: an automation's id, "new", or "wait:<chat>". */
  readonly target: string;
  /** As it is there now. */
  readonly row: Auto | null;
  /** What changed there since the person saw it. Say so. */
  readonly moved: readonly Field[];
  readonly place: Place | null;
  readonly projectName: string | null;
  /** What an agent would run with, or null when none would. `mode` null: the desktop doesn't say. */
  readonly run: { prompt: string; mode: string | null; model: string; trigger: Trigger } | null;
  /** Why the folder isn't known, for a save that stays paused all the same. */
  readonly astray: string | null;
  /** The next times it would run by itself. */
  readonly next: readonly Moment[];
  readonly zone: Zone | null; readonly now: number;
  /** A save that makes it start within seconds. */
  readonly atOnce: boolean | "unknown";
  /** It may do anything without asking, or nobody knows its mode: that takes its own yes. */
  readonly needsFree: boolean;
  /** Others on this desktop with the same name. */
  readonly twins: number;
  readonly seal: string;
  readonly post: { sub: string; body: Record<string, unknown> };
  /** What was there before, to know what is new after a lost answer. */
  readonly before: { ids: readonly string[]; runs: readonly number[]; chats: readonly string[] };
}
export interface Yes { confirmed: true; free?: boolean }
export interface Done {
  row: Auto | null;
  /** The chat a run started in. */
  chatId: string | null;
  tested: Tested | null;
  /** What came out otherwise than asked. Show every one. */
  notes: string[];
}
/** What a look found after a lost answer. Even "looks_done" may be somebody else's doing. */
export type Fate = { state: "looks_done"; row: Auto | null; chatId: string | null } | { state: "not_seen" } | { state: "unknown"; message: string };

export interface AutomationsClient {
  readonly nodeId: string;
  open(): Promise<AutoResult<Board>>;
  /** Only the list, for looking again now and then. */
  refresh(board: Board): Promise<AutoResult<Board>>;
  /** The next times a draft would run. Saves nothing. */
  preview(draft: Draft): Promise<AutoResult<Moment[]>>;
  /** A sentence into a draft. Saves nothing, but may ask a small model on the desktop once. */
  parse(text: string, project: string): Promise<AutoResult<Parsed>>;
  waits(): Promise<AutoResult<Wait[]>>;
  /** What that desktop sends where. The notices themselves come in the same answer and end here: shared/notices reads them, and marks them. */
  sends(): Promise<AutoResult<Sends>>;
  /** One setting, if it still is what the person saw. */
  setPref(change: PrefChange): Promise<AutoResult<Prefs>>;
  prepare(ask: Ask): Promise<AutoResult<Plan>>;
  commit(plan: Plan, yes: Yes): Promise<AutoResult<Done>>;
  /** Only reads. */
  find(plan: Plan): Promise<Fate>;
}
export type Sends = Pick<Notices, "prefs" | "quiet" | "telegram">;
export type PrefChange =
  | { what: "tg"; group: string; from: string; to: "off" | "away" | "always" }
  | { what: "pop"; group: string; from: boolean; to: boolean }
  | { what: "quiet"; from: boolean; to: boolean };

/** A chat's modes with a limit this app can explain. Any other, another agent's own too, takes a yes of its own. */
export const KNOWN_LIMITS: readonly string[] = ["plan", "acceptEdits", "default", "auto"];
const RUN_WHY = "you pressed Run now";
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = (problem: AutoProblem): { ok: false; problem: AutoProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const isListing = (b: Record<string, unknown>): boolean =>
  Array.isArray(b.automations) && b.automations.every((a) => isObject(a) && typeof a.id === "string" && isObject(a.trigger) && Array.isArray(a.runs) && typeof a.enabled === "boolean")
  && [b.projects, b.modes, b.kinds, b.models].every(Array.isArray) && typeof b.now === "number";

/** As shared/node/client.ts reads a refusal, plus what these routes say in their own way. */
function refusal(status: number, body: unknown, write: boolean): AutoProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 409 && message.startsWith("The experimental features are off")) return { kind: "off", message };
  if (status === 404) return /^(not found|No such route\.)$/.test(message) ? { kind: "unavailable", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (message === "No such automation.") return { kind: "not_found", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

type Tree = { path: string; branch: string; is_main: boolean };
type Row = Chat & { cwd?: string | null; work_cwd?: string | null; node?: string | null };
interface Fresh { info: NodeInfo; listing: Listing; names: Record<string, string>; base: string | null }

export function createAutomationsClient(link: NodeLink, nodeId: string, { mayQueue, mayRun, blocked }: Gates = {}): AutomationsClient {
  const used = new WeakSet<Plan>();
  let zone: { zone: Zone; until: number } | null = null, lastBase: string | null = null;

  /** `reads`: a POST that changes nothing there, so a lost answer leaves no doubt. */
  async function call<T>(method: Method, path: string, check: (b: Record<string, unknown>) => boolean, body?: unknown, reads = method === "GET"): Promise<AutoResult<T>> {
    let got;
    try {
      got = await link.request({ nodeId, method, path, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, !reads));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, !reads));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: reads ? "desktop" : "uncertain", message: "an answer this app can't read" });
    return ok(got.body as T);
  }
  const get = <T>(sub: string, check: (b: Record<string, unknown>) => boolean) => call<T>("GET", `/node/api/${sub}`, check);
  const ask = <T>(sub: string, body: unknown, check: (b: Record<string, unknown>) => boolean) => call<T>("POST", `/node/api/${sub}`, check, body, true);

  const list = () => get<Listing>("automations", isListing);
  async function info(): Promise<AutoResult<NodeInfo>> {
    const got = await call<NodeInfo>("GET", "/node/info", (b) => typeof b.id === "string" && typeof b.name === "string" && typeof b.level === "string");
    if (!got.ok) return got;
    if (got.value.id !== nodeId) return no({ kind: "wrong_machine", message: "another desktop answered" });
    return got.value.level === ("admin" satisfies Level) ? got : no({ kind: "access", message: `this phone's access there is "${got.value.level}"` });
  }
  async function fresh(): Promise<AutoResult<Fresh>> {
    const who = await info();
    if (!who.ok) return who;
    const [listing, projects] = [await list(), await get<{ names?: Record<string, string>; base?: string }>("projects", (b) => Array.isArray(b.projects))];
    if (!listing.ok) return listing;
    if (!projects.ok) return projects;
    lastBase = projects.value.base ?? null;
    return ok({ info: who.value, listing: listing.value, names: projects.value.names ?? {}, base: projects.value.base ?? null });
  }
  const nextOf = (trigger: Trigger, project = "") => ask<{ next: number[]; now: number }>("automations/preview", { project, trigger }, (b) => Array.isArray(b.next) && typeof b.now === "number");
  async function zoneNow(now: number): Promise<Zone | null> {
    if (zone && now < zone.until) return zone.zone;
    const got = await measure(now, async (t) => { const r = await nextOf(t); return r.ok ? r.value.next[0] ?? null : null; });
    zone = got && { zone: got, until: now + (got.shifting ? 600 : 3600) };
    return got;
  }

  const treesOf = async (project: string): Promise<AutoResult<Tree[]>> => {
    const got = await get<{ worktrees: Tree[] }>(`git/worktrees?project=${encodeURIComponent(project)}`, (b) => Array.isArray(b.worktrees));
    return got.ok ? ok(got.value.worktrees) : got;
  };
  /** Each time with the offset of its own day: a time after the clocks change isn't shown an hour off. */
  async function moments(times: readonly number[], now: number, z: Zone | null): Promise<Moment[]> {
    const last = times.at(-1);
    if (last === undefined || !z || (!z.shifting && last < now + 8 * 86400)) return times.map((at) => ({ at, offset: z?.offset ?? null }));
    const out: Moment[] = [];
    for (const at of times) {
      const day = noonOf(at, z), got = await nextOf({ kind: "once", at: day }), noon = got.ok ? got.value.next[0] : undefined;
      out.push({ at, offset: noon === undefined ? null : Math.round((epochOf(day, { offset: 0, shifting: false })! - noon) / 60) });
    }
    return out;
  }
  const folder = (message: string) => no({ kind: "folder", message });
  /** The folder a chat works in, if it is one of its project's checkouts now. */
  async function placeOfChat(project: string, chat: Pick<Row, "cwd" | "work_cwd" | "node">, base: string | null, trees = treesOf): Promise<AutoResult<Place>> {
    const { cwd } = chat, stray = chat.work_cwd && chat.work_cwd !== cwd ? { strays: chat.work_cwd } : {};
    if (chat.node) return folder("That chat runs on another machine, so its folder can't be looked up from here.");
    if (!cwd) return folder("The desktop doesn't say which folder this chat works in.");
    const all = await trees(project);
    if (!all.ok) return all;
    const there = all.value.find((t) => t.path === cwd);
    if (there) return ok({ kind: there.is_main ? "main" : "worktree", path: there.path, branch: there.branch || null, ...stray });
    if (!all.value.length && base !== null && cwd === base + project) return ok({ kind: "main", path: cwd, branch: null, ...stray });
    return folder(`That chat worked in ${cwd}, which isn't a checkout of this project now. The desktop could go on in the main checkout without saying so.`);
  }
  async function placeOf(a: Pick<Auto, "project" | "chat" | "session_id">, f: Fresh, trees = treesOf): Promise<AutoResult<Place>> {
    if (!f.listing.projects.includes(a.project)) return folder(`${f.info.name} doesn't list ${a.project || "this project"}. It may be a worktree, or gone.`);
    if (a.chat === "same" && a.session_id) {
      if (!isId(a.session_id)) return folder("Its chat has an id this app can't read.");
      const got = await get<{ session: Row }>(`sessions/${a.session_id}?tail=1`, (b) => isObject(b.session));
      if (!got.ok) return got.problem.kind === "not_found" || got.problem.kind === "unavailable" ? folder("The chat it continues is gone. The desktop would start a new one in the project's main checkout.") : got;
      return placeOfChat(a.project, got.value.session, f.base, trees);
    }
    const all = await trees(a.project);
    if (!all.ok) return all;
    const main = all.value.find((t) => t.is_main);
    if (!main && all.value.length) return folder("Git there names no main checkout for this project.");
    const path = main?.path ?? (f.base === null ? null : f.base + a.project);
    return path === null ? folder("The desktop doesn't say which folder this project is in.") : ok({ kind: "main", path, branch: main?.branch || null });
  }
  /** The chat an agent starts in when this goes out, undefined for a new one. Null: nothing starts by it. */
  function startsIn(q: Ask, row: Auto | null): string | undefined | null {
    if (q.do === "wake") return q.wait.chatId;
    if (q.do === "try" || q.do === "script") return undefined;
    if (q.do === "run" || q.do === "resume" || (q.do === "create" && q.on) || (q.do === "save" && row?.enabled)) {
      const a = "draft" in q ? { chat: q.draft.chat, session_id: row?.session_id } : row;
      return (a?.chat === "same" && a.session_id) || undefined;
    }
    return null;
  }
  const heldBack = (q: Ask, row: Auto | null): string | null => { const chat = startsIn(q, row); return chat === null ? null : blocked?.(nodeId, chat) ?? null; };
  /** A second say on the folder of a chat it goes on in: only a fresh yes for the very folder that was just read counts. */
  async function sameFolder(row: Auto, place: Place): Promise<AutoResult<null>> {
    if (!mayRun || row.chat !== "same" || !row.session_id) return ok(null);
    const said = await mayRun(nodeId, row.session_id).catch(() => null);
    if (!said) return folder("Where the chat it continues works couldn't be checked a second time.");
    if (!said.ok) return folder(`${said.message} Open that chat first.`);
    return said.basis === "fresh" && said.folder === (place.kind === "main" ? null : place.path) ? ok(null) : folder("Where the chat it continues works isn't confirmed by the desktop just now.");
  }

  /** For the list: what each one that continues a chat depends on. Only reads. */
  async function followsOf(f: Fresh): Promise<Board["follows"]> {
    const known = new Map<string, ReturnType<typeof treesOf>>(), out: Board["follows"] = {};
    const once = (p: string) => { const had = known.get(p) ?? treesOf(p); known.set(p, had); return had; };
    await Promise.all(f.listing.automations.filter((a) => a.chat === "same" && a.session_id).map(async (a) => {
      const got = await placeOf(a, f, once);
      if (got.ok) out[a.id] = { ok: true, place: got.value }; else if (got.problem.kind === "folder") out[a.id] = { ok: false, message: got.problem.message };
    }));
    return out;
  }
  const unsafe = (place: Place) => no({ kind: "unsafe", place, message: `The chat it continues ${place.kind === "worktree" ? "works in" : "last worked in"} a worktree, ${place.kind === "worktree" ? place.path : place.strays}. This desktop doesn't hold an automation to it: if that worktree is gone when its time comes, the run goes on in the main checkout without saying so.` });

  async function readWaits(): Promise<AutoResult<Wait[]>> {
    const run = await get<{ status: Record<string, WaitStatus> }>("running", (b) => isObject(b.status));
    if (!run.ok) return run;
    const rows = Object.entries(run.value.status).filter(([, s]) => s.state === "waiting");
    if (!rows.length) return ok([]);
    const chats = await get<{ sessions: Row[] }>("sessions", (b) => Array.isArray(b.sessions));
    if (!chats.ok) return chats;
    return ok(rows.map(([chatId, s]): Wait => {
      const c = chats.value.sessions.find((x) => x.id === chatId);
      return { chatId, title: c?.title ?? null, project: c?.project ?? null, mode: c?.permission_mode ?? null, cwd: c?.cwd ?? null, strays: c?.work_cwd ?? null, node: c?.node ?? null,
        kind: s.on ? "chat" : Array.isArray(s.checks) ? "checks" : s.agents ? "helpers" : "other",
        label: s.label, on: s.on ?? null, then: s.then ?? null, since: s.since ?? null };
    }));
  }
  const held = (message: string) => no({ kind: "held", message });
  /** The chat that gets the prompt when this wait goes on: the one that waits. Ok only when it works in main now. */
  async function receiver(chatId: string, trees = treesOf): Promise<AutoResult<{ chat: Row; place: Place }>> {
    const got = await get<{ session: Row }>(`sessions/${chatId}?tail=1`, (b) => isObject(b.session));
    if (!got.ok) return got.problem.kind === "not_found" || got.problem.kind === "unavailable" ? held("The desktop doesn't have this chat any more, so its folder isn't known.") : got;
    const chat = got.value.session;
    if (chat.id !== chatId || !chat.project) return held("The desktop doesn't say which folder this chat works in.");
    const projects = await get<{ base?: string }>("projects", (b) => Array.isArray(b.projects));
    if (!projects.ok) return projects;
    const place = await placeOfChat(chat.project, chat, projects.value.base ?? null, trees);
    if (!place.ok) return place.problem.kind === "folder" ? held(place.problem.message) : place;
    if (place.value.kind === "worktree") return held(`This chat works in a worktree, ${place.value.path}.`);
    if (place.value.strays) return held(`This chat belongs to the main checkout, but its agent last worked in ${place.value.strays}.`);
    return ok({ chat, place: place.value });
  }
  async function seenWaits(): Promise<AutoResult<Wait[]>> {
    const got = await readWaits();
    if (!got.ok) return got;
    const known = new Map<string, ReturnType<typeof treesOf>>(), once = (p: string) => { const had = known.get(p) ?? treesOf(p); known.set(p, had); return had; };
    return ok(await Promise.all(got.value.map(async (w) => {
      if (w.kind !== "chat" || !isId(w.chatId)) return w;
      const r = await receiver(w.chatId, once);
      return { ...w, held: r.ok ? null : r.problem.kind === "held" ? r.problem.message : "Where this chat works couldn't be read." };
    })));
  }
  const chatIds = async (): Promise<AutoResult<string[]>> => {
    const got = await get<{ sessions: Row[] }>("sessions", (b) => Array.isArray(b.sessions));
    return got.ok ? ok(got.value.sessions.map((s) => s.id)) : got;
  };

  const sealOf = (row: Auto | null, place: Place | null, more: unknown = null): string =>
    JSON.stringify([row && [row.id, configOf(row), row.enabled, row.session_id ?? null, row.spent ?? null], place && [place.kind, place.path, place.branch, place.strays ?? null], more]);

  async function prepare(q: Ask): Promise<AutoResult<Plan>> {
    if ("wait" in q) return prepareWait(q);
    const got = await fresh();
    if (!got.ok) return got;
    const f = got.value, l = f.listing, z = await zoneNow(l.now);
    const plan = (p: Pick<Plan, "target" | "row" | "place" | "run" | "post"> & Partial<Plan>): AutoResult<Plan> => {
      const name = p.row?.name, project = "draft" in q ? q.draft.project : q.seen.project;
      return ok(Object.freeze({
        ask: structured(q), nodeId, desktop: f.info.name, moved: [], projectName: f.names[project] ?? null, astray: null, next: [], zone: z, now: l.now, atOnce: false,
        needsFree: p.run !== null && p.run.mode === ASKS_NOTHING, twins: name === undefined ? 0 : l.automations.filter((a) => a.name === name && a.id !== p.row!.id).length,
        seal: sealOf(p.row, p.place), before: { ids: l.automations.map((a) => a.id), runs: p.row?.runs.map((r) => r.at) ?? [], chats: [] }, ...p,
      }));
    };

    if ("draft" in q) {
      const d = q.draft, b = toBody(d);
      if (q.do === "test" || q.do === "script") {
        if (!l.projects.includes(d.project)) return bad("Pick a project.");
        const place = await placeOf({ project: d.project, chat: "new" }, f);
        if (!place.ok) return place;
        if (q.do === "test") {
          const t = toTrigger(d);
          if (t.kind !== "timer" || t.check.kind === "none") return bad("There is no check to run.");
          const wrong = faults(d, l).find((x) => x.field === "check" || x.field === "when");
          return wrong ? bad(wrong.message) : plan({ target: "test", row: null, place: place.value, run: null, post: { sub: "automations/test", body: { project: d.project, trigger: t } } });
        }
        const wanted = q.wanted.trim(), path = d.script.trim();
        if (!wanted || wanted.length > 2000) return bad(wanted ? "Say it in at most 2,000 characters." : "Say what the script should check.");
        if (!path) return bad("Say where to save it.");
        const chats = await chatIds();
        if (!chats.ok) return chats;
        return plan({ target: "script", row: null, place: place.value, run: { prompt: wanted, mode: "acceptEdits", model: "", trigger: toTrigger(d) },
          post: { sub: "automations/script", body: { project: d.project, description: wanted, path } }, before: { ids: [], runs: [], chats: chats.value } });
      }
      const row = q.do === "save" ? l.automations.find((a) => a.id === q.base.id) ?? null : null;
      if (q.do === "save") {
        if (!row) return no({ kind: "changed", message: "It was removed on the desktop.", fields: [], now: null });
        const fields = changed(q.base, row);
        if (fields.length) return no({ kind: "changed", message: "It was changed there since you opened it.", fields, now: row });
      }
      const wrong = faults(d, l)[0];
      if (wrong) return bad(wrong.message);
      if (b.trigger.kind === "telegram") {
        const t = b.trigger, other = l.automations.find((a) => a.trigger.kind === "telegram" && a.trigger.command === t.command && a.id !== row?.id);
        if (other) return bad(`Another automation already uses /${t.command}.`);
      }
      const retimed = !row || changed({ ...row, trigger: b.trigger }, row).length > 0;
      // A new time also turns on a one-time run that was spent.
      const active = q.do === "create" ? q.on : !!row && (row.enabled || (!!row.spent && retimed && b.trigger.kind === "once"));
      const place = await placeOf({ project: b.project, chat: q.do === "try" ? "new" : b.chat, session_id: row?.session_id }, f);
      // Text can be saved to one that stays off, wherever its chat went: nothing runs by it.
      const astray = !place.ok && q.do === "save" && !active && place.problem.kind === "folder" ? place.problem.message : null;
      if (!place.ok && astray === null) return place;
      if (place.ok && active && b.chat === "same" && bound(place.value)) return unsafe(place.value);
      const next = await nextOf(b.trigger, b.project);
      if (!next.ok) return next;
      if (b.trigger.kind === "once" && q.do !== "try" && retimed && !next.value.next.length) return bad("That time has already gone by there. Pick a later one.");
      const run = { prompt: b.prompt, mode: b.mode, model: b.model, trigger: b.trigger };
      if (q.do === "try") {
        const chats = await chatIds();
        return chats.ok ? plan({ target: "try", row: null, place: place.ok ? place.value : null, run, post: { sub: "automations/try", body: { ...b } }, before: { ids: [], runs: [], chats: chats.value } }) : chats;
      }
      return plan({
        target: row?.id ?? "new", row, place: place.ok ? place.value : null, astray, run, next: await moments(next.value.next, l.now, z),
        atOnce: row?.enabled && retimed ? startsAtOnce(b.trigger, { fire: row.last_fire, check: row.last_check }, l.now, z) : false,
        twins: l.automations.filter((a) => a.name === b.name && a.id !== row?.id).length,
        post: { sub: "automations/save", body: { ...(row ? { id: row.id } : {}), ...b, enabled: q.do === "create" && q.on } },
      });
    }

    const row = l.automations.find((a) => a.id === q.seen.id);
    if (!row) return no({ kind: "changed", message: "It was removed on the desktop.", fields: [], now: null });
    const moved = changed(q.seen, row), same = { target: row.id, row, moved };
    if (q.do === "pause") return row.enabled ? plan({ ...same, place: null, run: null, post: { sub: "automations/toggle", body: { id: row.id, on: false } } }) : no({ kind: "conflict", message: "It is off already." });
    if (q.do === "remove") return plan({ ...same, place: null, run: null, post: { sub: "automations/delete", body: { id: row.id } } });
    // From here on an agent will run with it, so nothing about it may be a guess.
    if (!l.modes.includes(row.mode)) return bad(`This app doesn't know what "${row.mode}" lets it do.`);
    if (!l.kinds.includes(row.trigger.kind)) return bad("This app doesn't know this kind of schedule.");
    if (q.do === "run" && row.running) return no({ kind: "conflict", message: "It is running already." });
    if (q.do === "resume" && row.enabled) return no({ kind: "conflict", message: "It is on already." });
    const place = await placeOf(row, f);
    if (!place.ok) return place;
    const agreed = await sameFolder(row, place.value);
    if (!agreed.ok) return agreed;
    const run = { prompt: row.prompt, mode: row.mode, model: row.model ?? "", trigger: row.trigger };
    if (q.do === "run") return plan({ ...same, place: place.value, run, post: { sub: "automations/run", body: { id: row.id } } });
    if (row.chat === "same" && bound(place.value)) return unsafe(place.value);
    const next = await nextOf(row.trigger, row.project);
    if (!next.ok) return next;
    if (row.trigger.kind === "once" && !next.value.next.length) return bad("Its time has gone by there. Pick a later one, which also turns it on.");
    return plan({ ...same, place: place.value, run, next: await moments(next.value.next, l.now, z), post: { sub: "automations/toggle", body: { id: row.id, on: true } } });
  }

  async function prepareWait(q: Extract<Ask, { wait: Wait }>): Promise<AutoResult<Plan>> {
    if (q.wait.kind !== "chat") return no({ kind: "unavailable", message: "the desktop ends only a wait for another chat this way" });
    if (!isId(q.wait.chatId)) return bad("not a chat id");
    // Not `fresh`: a wait needs no Experimental switch, and ending one no folder.
    const who = await info();
    if (!who.ok) return who;
    const all = await readWaits();
    if (!all.ok) return all;
    const w = all.value.find((x) => x.chatId === q.wait.chatId);
    if (!w || w.on !== q.wait.on || w.since !== q.wait.since) return no({ kind: "changed", message: "It doesn't wait for that any more.", fields: [], now: null });
    const names = await get<{ names?: Record<string, string> }>("projects", (b) => Array.isArray(b.projects)), projectName = (names.ok && w.project && names.value.names?.[w.project]) || null;
    // The folder last: nothing is read between it and the request.
    let place: Place | null = null, mode = w.mode || null;
    if (q.do === "wake") {
      const got = await receiver(w.chatId);
      if (!got.ok) return got;
      place = got.value.place; mode = got.value.chat.permission_mode || null;
      if (mayQueue) {
        const said = await mayQueue(nodeId, w.chatId).catch(() => null);
        if (!said) return held("Where this chat works couldn't be checked a second time.");
        if (!said.ok) return held(said.message);
        if (said.folder !== null || said.basis !== "fresh") return held("Where this chat works isn't confirmed by the desktop just now.");
      }
    }
    return ok(Object.freeze({
      ask: { do: q.do, wait: { ...w, mode } }, nodeId, desktop: who.value.name, target: `wait:${w.chatId}`, row: null, moved: [], place,
      projectName, run: null, astray: null, next: [], zone: null, now: Date.now() / 1000, atOnce: false,
      needsFree: q.do === "wake" && (mode === null || !KNOWN_LIMITS.includes(mode)), twins: 0, seal: sealOf(null, place, [w.on, w.since, w.then, mode]),
      post: { sub: `sessions/${w.chatId}/wait`, body: { action: q.do === "wake" ? "resume" : "cancel" } }, before: { ids: [], runs: [], chats: [] },
    } satisfies Plan));
  }

  /** After a write: somebody may have made it one this app wouldn't turn on. Too late to stop, so it is said. */
  async function seeUnsafe(done: Done): Promise<void> {
    const a = done.row;
    if (!a?.enabled || a.chat !== "same" || !a.session_id) return;
    const got = await get<{ session: Row }>(`sessions/${encodeURIComponent(a.session_id)}?tail=1`, (b) => isObject(b.session));
    const place = got.ok ? await placeOfChat(a.project, got.value.session, lastBase) : null;
    if (!place || (place.ok ? bound(place.value) : place.problem.kind === "folder")) done.notes.push("It is on, and where the chat it continues works isn't certain or is a worktree. A later run could go on in the main checkout. Pause it, or let it use a new chat each time.");
  }

  /** What the plan was about, as it is now. */
  async function stillSo(p: Plan): Promise<AutoResult<null>> {
    const again = await prepare(p.ask);
    if (!again.ok) return again;
    const q = again.value;
    if (q.seal !== p.seal) return no({ kind: "changed", message: "It changed there while you were looking. Look again first.", fields: q.row && p.row ? changed(p.row, q.row) : [], now: q.row });
    if (q.atOnce !== p.atOnce) return no({ kind: "changed", message: "Saving it would start it at another moment now. Look again first.", fields: [], now: q.row });
    return ok(null);
  }

  return {
    nodeId,
    async open() {
      const f = await fresh();
      return f.ok ? ok({ nodeId, desktop: f.value.info.name, listing: f.value.listing, names: f.value.names, base: f.value.base, zone: await zoneNow(f.value.listing.now), follows: await followsOf(f.value) }) : f;
    },
    async refresh(board) {
      const l = await list();
      if (!l.ok) return l;
      const info = { id: nodeId, name: board.desktop } as NodeInfo;
      return ok({ ...board, listing: l.value, zone: await zoneNow(l.value.now), follows: await followsOf({ info, listing: l.value, names: board.names, base: board.base }) });
    },
    async preview(d) {
      const wrong = whenFault(d);
      if (wrong) return bad(wrong);
      // A check isn't part of when, and an unfinished one would be refused.
      const t = toTrigger(d), got = await nextOf(t.kind === "timer" ? { ...t, check: { kind: "none" } } : t, d.project);
      return got.ok ? ok(await moments(got.value.next, got.value.now, await zoneNow(got.value.now))) : got;
    },
    async parse(text, project) {
      if (!text.trim() || text.trim().length > 4000) return bad(text.trim() ? "Say it in at most 4,000 characters." : "Say what should run, and when.");
      return ask<Parsed>("automations/parse", { text: text.trim(), project }, (b) => isObject(b.draft) && typeof b.draft.prompt === "string" && Array.isArray(b.unparsed) && Array.isArray(b.found));
    },
    waits: seenWaits,
    async sends() {
      const got = await get<Notices>("notices", isNotices);
      return got.ok ? ok({ prefs: got.value.prefs, quiet: got.value.quiet, telegram: got.value.telegram }) : got;
    },
    async setPref(c) {
      const got = await get<Notices>("notices", isNotices);
      if (!got.ok) return got;
      const p = got.value.prefs, now = c.what === "quiet" ? p.quiet.on : p.events[c.group]?.[c.what];
      if (now !== c.from) return no({ kind: "changed", message: "That was changed there meanwhile. Look again first.", fields: [], now: null });
      const patch = c.what === "quiet" ? { quiet: { on: c.to } } : { events: { [c.group]: { [c.what]: c.to } } };
      const sent = await call<{ prefs: Prefs }>("POST", "/node/api/notices", (b) => isObject(b.prefs) && isObject(b.prefs.events) && isObject(b.prefs.quiet), { op: "prefs", patch });
      return sent.ok ? ok(sent.value.prefs) : sent;
    },
    async prepare(q) {
      const got = await prepare(q), why = got.ok ? heldBack(got.value.ask, got.value.row) : null;
      return why === null ? got : bad(why);
    },
    async commit(p, yes) {
      if (p.nodeId !== nodeId) return bad("This plan is for another desktop.");
      if (yes.confirmed !== true) return bad("Nobody confirmed this.");
      if (p.needsFree && yes.free !== true) return bad("It may do anything there without asking. That needs its own yes.");
      if (used.has(p)) return bad("This was sent once already.");
      used.add(p);
      const so = await stillSo(p);
      if (!so.ok) return so;
      // The last word before it leaves: a change of agent may have begun while this was read.
      const why = heldBack(p.ask, p.row);
      if (why !== null) return bad(why);
      const { sub, body } = p.post, what = p.ask.do;
      const check = (b: Record<string, unknown>): boolean =>
        what === "test" ? typeof b.go === "boolean" && typeof b.why === "string"
          : what === "try" || what === "script" ? typeof b.session_id === "string"
            : what === "wake" || what === "unwait" ? typeof b.ok === "boolean"
              : isListing(b) && (what !== "run" || typeof b.session_id === "string") && ((what !== "create" && what !== "save") || (isObject(b.automation) && typeof b.automation.id === "string"));
      const got = await call<Listing & { automation?: Auto; session_id?: string; ok?: boolean } & Tested>("POST", `/node/api/${sub}`, check, body);
      if (!got.ok) return got;
      const v = got.value, done: Done = { row: null, chatId: v.session_id ?? null, tested: what === "test" ? v : null, notes: [] };
      if (what === "wake" || what === "unwait") return v.ok ? ok(done) : no({ kind: "conflict", message: "It had stopped waiting already. Nothing was done." });
      if (what === "test" || what === "try" || what === "script") return ok(done);
      if (what === "create" || what === "save") {
        const row = done.row = v.automation!;
        if (p.row && row.id !== p.row.id) done.notes.push(`It had just been removed there, so the desktop made a new one from your text. That one is ${row.enabled ? "on" : "paused"}. Remove it if you don't want it.`);
        const off = changed(row, p.post.body as unknown as Auto);
        if (off.length) done.notes.push(`The desktop saved this otherwise than you wrote it: ${off.join(", ")}. Look at it.`);
        if (what === "create" && row.enabled !== body.enabled) done.notes.push(row.enabled ? "It is on, though you made it paused." : "It is off, though you asked for it on.");
        if (p.row && row.id === p.row.id && row.enabled !== p.row.enabled) done.notes.push(!row.enabled ? "It is off now." : p.row.spent ? "It is on again, because it has a new time." : "It is on now: someone turned it on meanwhile.");
        await seeUnsafe(done);
        return ok(done);
      }
      done.row = v.automations.find((a) => a.id === p.target) ?? null;
      if (what === "remove") { if (done.row) done.notes.push("It is still listed there."); return ok(done); }
      if (!done.row) done.notes.push("It was removed there meanwhile.");
      else if (what !== "run" && done.row.enabled !== (what === "resume")) done.notes.push(done.row.note || (done.row.enabled ? "It is on again: someone turned it on meanwhile." : "It stayed off."));
      // The desktop acts on what is there at that moment, not on what was read just before.
      if (done.row && p.row && (what === "run" || what === "resume")) {
        const other = changed(p.row, done.row);
        if (other.length) done.notes.push(`Someone changed it there at the last moment, after the review: ${other.join(", ")}. Look at it.`);
      }
      if (what === "resume") await seeUnsafe(done);
      return ok(done);
    },
    async find(p) {
      const what = p.ask.do, fail = (x: AutoProblem): Fate => ({ state: "unknown", message: x.message });
      if (what === "test") return { state: "unknown", message: "The desktop keeps no record of a check that was run by hand. The command may have run." };
      if (what === "wake" || what === "unwait") {
        const got = await readWaits();
        if (!got.ok) return fail(got.problem);
        const w = got.value.find((x) => `wait:${x.chatId}` === p.target), was = p.ask as Extract<Ask, { wait: Wait }>;
        return w && w.on === was.wait.on && w.since === was.wait.since ? { state: "not_seen" } : { state: "looks_done", row: null, chatId: was.wait.chatId };
      }
      if (what === "try" || what === "script") {
        const got = await get<{ sessions: Row[] }>("sessions", (b) => Array.isArray(b.sessions));
        if (!got.ok) return fail(got.problem);
        const q = p.ask as Extract<Ask, { do: "try" | "script" }>, title = q.do === "try" ? `⏱ ${toBody(q.draft).name}` : `⏱ Script: ${[...q.wanted.trim()].slice(0, 40).join("")}`;
        const c = got.value.sessions.find((s) => !p.before.chats.includes(s.id) && s.title === title);
        return c ? { state: "looks_done", row: null, chatId: c.id } : { state: "not_seen" };
      }
      const got = await list();
      if (!got.ok) return fail(got.problem);
      const rows = got.value.automations, row = rows.find((a) => a.id === p.target) ?? null, seen = (r: Auto | null, chatId: string | null = null): Fate => ({ state: "looks_done", row: r, chatId });
      if (what === "remove") return row ? { state: "not_seen" } : seen(null);
      if (what === "create") {
        const made = rows.find((a) => !p.before.ids.includes(a.id) && !changed(a, p.post.body as unknown as Auto).length);
        return made ? seen(made) : { state: "not_seen" };
      }
      if (!row) return { state: "unknown", message: "It isn't listed there any more." };
      if (what === "save") return changed(row, p.post.body as unknown as Auto).length ? { state: "not_seen" } : seen(row);
      if (what === "run") {
        const r = row.runs.find((x) => !p.before.runs.includes(x.at) && x.why === RUN_WHY);
        return r ? seen(row, r.session_id) : { state: "not_seen" };
      }
      return row.enabled === (what === "resume") ? seen(row) : { state: "not_seen" };
    },
  };
}
const isNotices = (b: Record<string, unknown>): boolean => Array.isArray(b.notices) && isObject(b.prefs) && isObject(b.prefs.events) && isObject(b.prefs.quiet);
/** A copy: a draft goes on being typed in while its plan is looked at. */
const structured = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
