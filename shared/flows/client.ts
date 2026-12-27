/**
 * One desktop's flows, parts, council, goals, plans, work list and spin-offs, over shared/node.
 *
 * Everything runs on the desktop. What changes something there goes in two steps. `prepare` reads
 * the desktop again, compares the thing with what the person saw, and says exactly what would
 * happen: which chat, which agents would work, in which mode and Git level, and what else that sets
 * off. `commit` takes that plan with a person's yes, prepares it once more, and sends one request
 * if nothing it was about has changed. A plan works once. No answer is "uncertain", nothing is
 * ever sent again by itself, and `find` only looks at what became of it.
 *
 * Why so careful for a work list: an edit can start an agent. The desktop looks through the list
 * after every update and starts each task whose Start was pressed before and whose blockers are
 * done (worklist.sync). So those are `wakes`, and they take the same yes as a Start.
 *
 * The desktop starts most of this itself, so no prompt of the app's passes its guard. That is what
 * `guard` is for: whatever has `runs` or `wakes` asks it, when it is read and again right before the
 * one request, and without it nothing starts. What would start work nobody can read or list here
 * (parts, switches that let every project's waiting parts go) is refused as `desktop_only`.
 *
 * A 200 to a prompt says that a turn began, not that its flow did: flows switched off in that moment
 * leave an ordinary prompt, in the preset's mode all the same. So that has a yes of its own
 * (`fallback`), and the chat's flow is read after a start. A lost prompt is found by its key alone.
 * Without one it stays "unknown": a turn with the same words may be somebody else's, and none that
 * shows may still arrive. What was seen is said, and never that it isn't there.
 *
 * A prompt never leaves from here: a flow and an offered review go to the app's own session path
 * (session.ts). What the desktop doesn't say is said, not guessed: a chat it makes for a task gets
 * the project's Claude profile, and without one a mode no route tells, so `mode` is null and takes
 * the yes that Bypass takes.
 */
import { WORK } from "../sessions/session.ts";
import { CLAUDE_MODES, problemOf, type DesktopClient, type ErrorBody, type Method, type NodeLink, type Profile, type RefusalWhy } from "../node/index.ts";
import type { As, Ask, At, Board, Done, Fallback, Fate, FlowProblem, FlowResult, Plan, Runs, SettingChange, Wake, Yes } from "./ask.ts";
import { held, keeps, limited, type SendOutcome, type SessionPort, type StartGuard } from "./session.ts";
import { readSuggestion, suggestFits, type SuggestReview, type Suggestion } from "./suggest.ts";
import { DETAIL_MAX, GOAL_MAX, SAY_MAX, TASK_KINDS, TITLE_MAX, type ChatBrief, type ChatPlan, type Council, type Finding, type Flow, type FlowAnswer, type FlowSetting, type FlowSettings, type GitSays, type Goal, type Offer, type PartSet, type SpinCard, type SpinOffs, type SpinRow, type Task, type WorkList } from "./wire.ts";

export interface FlowsClient {
  readonly nodeId: string;
  /** What this app can send at all. A screen draws the rest as off, with why. */
  readonly can: { flow: boolean; prompt: boolean };
  open(at: At): Promise<FlowResult<Board>>;
  prepare(at: At, ask: Ask): Promise<FlowResult<Plan>>;
  commit(plan: Plan, yes: Yes): Promise<FlowResult<Done>>;
  /** Only reads. */
  find(plan: Plan): Promise<Fate>;
  /** Which command fits the reviewed words, by that desktop's rules (suggest.ts). Null: none. It starts nothing, so it asks no guard. */
  suggest(review: SuggestReview, yes: { confirmed: true }): Promise<FlowResult<Suggestion | null>>;
}

type Body = Record<string, unknown>;
const isObject = (x: unknown): x is Body => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const no = (problem: FlowProblem): { ok: false; problem: FlowProblem } => ({ ok: false, problem });
const bad = (message: string) => no({ kind: "invalid", message });
const clash = (message: string) => no({ kind: "conflict", message });
const there = (message: string) => no({ kind: "desktop_only", message });
const moved = (message: string) => no({ kind: "changed", message });
const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const s = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

/** As shared/node reads a refusal, plus the Experimental switch. */
function refusal(status: number, body: unknown, write: boolean): FlowProblem {
  const b = (isObject(body) ? body : {}) as ErrorBody, message = b.error || `HTTP ${status}`;
  if (status === 401) return { kind: "refused", why: (["unpaired", "network", "clock"] as const).find((w) => w === b.why) ?? ("signature" satisfies RefusalWhy), message };
  if (status === 403) return { kind: "access", message };
  if (status === 409 && message.startsWith("The experimental features are off")) return { kind: "off", message };
  if (status === 404) return message === "No such route." ? { kind: "unavailable", why: "desktop", message: "this desktop doesn't have that" } : { kind: "not_found", message };
  if (status === 409) return { kind: "conflict", message };
  if (status >= 400 && status < 500) return { kind: "invalid", message };
  return { kind: write ? "uncertain" : "desktop", message };
}

// ── What makes a thing the one the person saw ────────────────────────────────
// A task's id is its own for good; a finding's is only its file and line, and a flow, a goal and a set are replaced in place.
const flowSeal = (f: Flow | null) => f && [f.path, f.at, f.end, f.done, f.skipped, f.next && [f.next.station, f.next.started], f.auto, f.stations.map((x) => x[0])];
const goalSeal = (g: Goal | null) => g && [g.objective, g.since, g.state];
const setSeal = (t: PartSet) => [t.folder, t.flow_at, t.status, t.feature_branch, Object.entries(t.tickets).map(([n, p]) => [n, p.status, p.title, p.blocked_by, p.session_id])];
const councilSeal = (c: Council) => [c.status, c.round, c.max_rounds, c.reason, c.advice_sent, c.to_fix.map((f) => [f.id, f.title, f.state])];
const planSeal = (p: ChatPlan) => [p.steps.map((x) => [x.id, x.title, x.status]), p.pending.map((x) => x.at)];
const stepSeal = (p: ChatPlan, id: string) => p.steps.filter((x) => x.id === id).map((x) => [x.id, x.title, x.status, x.detail ?? "", x.substeps ?? []]);
const taskSeal = (t: Task) => [t.id, t.title, t.detail, t.state, !!t.armed, t.depends_on, t.session_id ?? null, t.kind ?? null, t.after ?? null, t.then ?? null, t.refine?.messages.length ?? 0];
const rowSeal = (r: SpinRow) => [r.n, r.title, r.brief, r.flow, r.after, r.project, r.clone, r.state, r.session, r.repeat && r.repeat.task];
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const isFlow = (b: Body): boolean => "flow" in b && Array.isArray(b.past) && (b.set === null || (isObject(b.set) && isObject(b.set.tickets))) && (b.flow === null || (isObject(b.flow) && Array.isArray(b.flow.stations) && Array.isArray(b.flow.done)));
const isSettings = (b: Body): boolean => typeof b.on === "boolean" && Array.isArray(b.flows) && b.flows.every((f) => isObject(f) && isObject(f.run) && Array.isArray(f.steps));
const isCouncil = (b: Body): boolean => typeof b.status === "string" && isObject(b.seats) && [b.to_fix, b.fixed, b.answered, b.rounds].every(Array.isArray);
const isList = (b: Body): boolean => Array.isArray(b.items) && b.items.every((i) => isObject(i) && typeof i.id === "string" && typeof i.title === "string" && Array.isArray(i.depends_on)) && typeof b.root === "string";
const isSpin = (b: Body): boolean => Array.isArray(b.cards) && b.cards.every((c) => isObject(c) && typeof c.id === "string" && Array.isArray(c.rows));

export const stepsLeft = (f: Flow): string[] => (f.end ? [] : f.stations.map((x) => x[0]).filter((x) => !f.done.includes(x)));
/** Whether another task keeps it waiting. */
export const waitsFor = (t: Task, items: readonly Task[]): Task[] => t.depends_on.flatMap((d) => items.find((x) => x.id === d && x.state !== "done") ?? []);
/** Armed tasks that the desktop starts the next time it looks through this list. */
function wakesOf(items: readonly Task[], later: boolean): Wake[] {
  return items.filter((t) => t.armed && t.state === "todo").flatMap((t) => {
    const by = waitsFor(t, items);
    if (by.some((x) => x.state !== "review")) return [];
    return [{ id: t.id, title: t.title, kind: t.kind ?? null, maybe: later || by.length > 0 || !!t.after }];
  });
}

/** Its parts are built without a question on that desktop. */
const unasked = (f: FlowSetting | undefined): boolean => !!f?.tickets && f.approve !== true;
/** Why a switch can't be moved from a phone, or null. They hold for every project there. */
export function settingBlock(c: SettingChange): string | null {
  if (c.to && ((c.key === "on" && !("flow" in c)) || c.key === "tickets")) return "Turning it on lets parts that wait go on at once, in every project there. This phone can't list them.";
  if (c.to && c.key === "next") return "Turning it on lets waiting steps start later, in any chat there. This phone can't list them.";
  if (!c.to && c.key === "approve") return "Without it, parts are built that nobody read. This phone can't show their text.";
  return null;
}

/** A flow's id, whichever way it builds. */
const flowOf = (path: string): string => path.replace(/-here$/, "");
/** Whether a turn's stored prompt is these words, or a flow's first step made of them (paths.start_flow, skillflows.text). */
function carries(stored: string, words: string): boolean {
  const p = stored.trim();
  if (p === words) return true;
  return /^(\/|No path for this message\.)/.test(p) && [" ", "\n"].some((x) => p.endsWith(x + words) || p.includes(`${x}${words}\n\n`));
}
/** outputstyles.ATTENDED: only these chats take an output style, and no answer says when one doesn't. */
const STYLED: readonly unknown[] = [null, "dashboard", "miniapp", "bot", "vscode", "terminal", "bridge", "browser", "work"];

interface Parts {
  target: string; project?: string; /** Where it works, when not in the chat's own. */ projects?: string[]; runs?: Runs | null; fallback?: Fallback | null; wakes?: Wake[]; cares?: string[]; seal: unknown;
  send(yes: Yes): Promise<FlowResult<Done>>;
  /** Whether what was asked shows there now. `unknown`: that can't be told, and why. */
  landed(): Promise<FlowResult<{ yes: boolean; chatId?: string; unknown?: string; notes?: string[] }>>;
}

export function createFlowsClient({ link, desktop, session = {}, guard, verifies }: { link: NodeLink; desktop: DesktopClient; session?: SessionPort; /** Asked before anything here starts an agent. */ guard: StartGuard; /** See FlowsOptions: without it no offered review starts. */ verifies?: (() => boolean) | undefined }): FlowsClient {
  const nodeId = desktop.nodeId;
  const inside = new WeakMap<Plan, Parts>(), used = new WeakSet<Plan | SuggestReview>();

  async function call<T>(method: Method, sub: string, check: (b: Body) => boolean, body?: unknown): Promise<FlowResult<T>> {
    const write = method === "POST";
    let got;
    try {
      got = await link.request({ nodeId, method, path: `/node/api/${sub}`, ...(body === undefined ? {} : { body }) });
    } catch (e) {
      return no(problemOf(e, write));
    }
    if (got.status !== 200) return no(refusal(got.status, got.body, write));
    if (!isObject(got.body) || !check(got.body)) return no({ kind: write ? "uncertain" : "desktop", message: "an answer this app can't read" });
    return ok(got.body as T);
  }
  const get = <T>(sub: string, check: (b: Body) => boolean) => call<T>("GET", sub, check);
  const of = (sub: string, chatId: string) => `${sub}?session=${chatId}`;
  const readFlow = (id: string) => get<FlowAnswer>(of("flow", id), isFlow);
  const readSettings = () => get<FlowSettings>("flows", isSettings);
  const readCouncil = (id: string) => get<Council>(`council/${id}?full=1`, isCouncil);
  const readList = (id: string) => get<WorkList>(of("worklist", id), isList);
  const readSpin = (id: string) => get<SpinOffs>(of("spinoffs", id), isSpin);
  async function readBrief(id: string): Promise<FlowResult<ChatBrief>> {
    const got = await get<{ session: ChatBrief }>(of("session/brief", id), (b) => isObject(b.session) && b.session.id === id && typeof b.session.agent === "string");
    return got.ok ? ok(got.value.session) : got;
  }
  const readGit = async (where: string): Promise<FlowResult<GitSays>> => {
    const got = await get<GitSays>(`git-level?${where}`, (b) => typeof b.level === "string");
    return got.ok ? ok({ level: got.value.level, source: got.value.source }) : got;
  };
  async function readBusy(id: string): Promise<boolean | null> {
    const got = await desktop.running();
    if (!got.ok) return null;
    return got.value.jobs.some((j) => j.session_id === id) || got.value.awaiting.some((a) => a.session_id === id) || ["working", "running", "asking"].includes(got.value.status[id]?.state ?? "");
  }
  async function lastTurn(id: string): Promise<FlowResult<{ seq: number; offer: Offer | null; origin: string | null | undefined }>> {
    const got = await desktop.chat(id, { tail: 1 });
    if (!got.ok) return got;
    const t = got.value.turns.at(-1);
    // Only the newest turn's, once it ended: any later prompt takes the offer away.
    const e = t?.status === "done" ? got.value.events.filter((x) => x.type === "offer" && x.turn_id === t.id).at(-1) as (Offer & { seq: number }) | undefined : undefined;
    const offer = t && e && typeof e.prompt === "string" && e.prompt ? { turnId: t.id, seq: e.seq, kind: String(e.kind), title: String(e.title ?? ""), detail: String(e.detail ?? ""), rounds: Number(e.rounds) || 1, prompt: e.prompt } : null;
    return ok({ seq: t?.seq ?? -1, offer, origin: got.value.session.origin });
  }

  async function base(at: At): Promise<FlowResult<{ name: string; chat: ChatBrief; busy: boolean | null; experimental: boolean }>> {
    if (!isId(at.chatId)) return bad("not a chat id");
    const who = await desktop.connect();
    if (!who.ok) return who;
    if (who.value.info.level !== "admin") return no({ kind: "access", message: `this phone's access there is "${who.value.info.level}"` });
    const [chat, busy, exp] = await Promise.all([readBrief(at.chatId), readBusy(at.chatId), get<{ enabled: boolean }>("experimental", (b) => typeof b.enabled === "boolean")]);
    if (!chat.ok) return chat;
    if (!exp.ok) return exp;
    return ok({ name: who.value.info.name, chat: chat.value, busy, experimental: exp.value.enabled });
  }

  /** What a chat the desktop makes for this project runs as. A mode it doesn't say is null. */
  async function newRun(project: string): Promise<{ mode: string | null; as: As | null }> {
    const all = await desktop.controls.profiles();
    if (!all.ok) return { mode: null, as: null };
    const id = all.value.project_defaults[project] ?? all.value.default, p: Profile | undefined = all.value.profiles.find((x) => x.id === id);
    if (id && !p) return { mode: null, as: null };
    // An agent's own profile is passed over for a flow, which is Claude's.
    if (!p || p.agent !== "claude") return { mode: null, as: { agent: "claude", profile: null, account: "" } };
    const as: As = { agent: "claude", profile: p.name, account: p.account };
    if (p.mode) return { mode: p.mode, as };
    const c = await desktop.controls.choices({ agent: "claude", account: p.account });
    return { mode: c.ok ? c.value.defaultMode : null, as };
  }
  async function chatAs(c: ChatBrief): Promise<As | null> {
    if (!c.profile_id) return { agent: c.agent, profile: null, account: c.account ?? null };
    const all = await desktop.controls.profiles(), p = all.ok ? all.value.profiles.find((x) => x.id === c.profile_id) : undefined;
    return p ? { agent: c.agent, profile: p.name, account: c.account ?? null } : null;
  }
  const gitOf = async (where: string) => { const g = await readGit(where); return g.ok ? g.value : null; };
  const fresh = async (project: string, count: number | null, when: Runs["when"]): Promise<Runs> =>
    ({ where: "new", count, ...(await newRun(project)), git: await gitOf(`project=${encodeURIComponent(project)}`), when });

  async function prepare(at: At, input: Ask): Promise<FlowResult<Plan>> {
    const ask = JSON.parse(JSON.stringify(input)) as Ask;
    const got = await base(at);
    if (!got.ok) return got;
    const b = got.value;
    if (b.chat.node || b.chat.mirror) return clash(`This chat's turns run on another machine, so ${b.name} can't steer its flow, goal or lists. Open it on that machine.`);
    const made = await parts(at.chatId, ask, b);
    if (!made.ok) return made;
    const p = made.value, runs = p.runs ?? null, wakes = p.wakes ?? [];
    // Last, so that in `commit` nothing comes between this and the one request.
    const why = runs || wakes.length ? held(guard, { nodeId, chatId: at.chatId, act: ask.do, where: runs?.where ?? "new", projects: p.projects ?? [b.chat.project], mode: runs?.mode ?? null }) : null;
    if (why !== null) return typeof guard === "function" ? clash(why) : no({ kind: "unavailable", why: "app", message: "nothing in this build checks whether work may start" });
    const plan: Plan = Object.freeze({
      at: { chatId: at.chatId }, ask, nodeId, desktop: b.name, chat: b.chat, project: p.project ?? b.chat.project.split("/").pop() ?? "", target: p.target, runs, wakes, cares: p.cares ?? [],
      needsFree: runs !== null && (!!runs.unread || !limited(runs.mode)),
      fallback: p.fallback ?? null,
      seal: JSON.stringify([p.seal, p.fallback ?? null, runs, wakes, b.chat.agent, b.chat.project, b.chat.permission_mode]),
    });
    inside.set(plan, p);
    return ok(plan);
  }

  type Base = { name: string; chat: ChatBrief; busy: boolean | null; experimental: boolean };
  async function parts(id: string, ask: Ask, b: Base): Promise<FlowResult<Parts>> {
    const { chat, busy } = b, claude = chat.agent === "claude";
    const when: Runs["when"] = busy === false ? "now" : busy ? "after-turn" : "maybe";
    const here = async (w: Runs["when"] = when): Promise<Runs> => ({ where: "chat", count: 1, mode: chat.permission_mode, as: await chatAs(chat), git: await gitOf(`session=${id}`), when: w });
    const UNREAD = `On ${b.name} its parts are built without asking, each in a chat of its own. This phone can't show what they say.`;
    const done = (chatId: string | null = id, notes: string[] = []) => ok<Done>({ chatId, notes });
    const post = async <T>(sub: string, body: unknown, check: (x: Body) => boolean, then: (v: T) => FlowResult<Done> = () => done()): Promise<FlowResult<Done>> => {
      const r = await call<T>("POST", sub, check, body);
      return r.ok ? then(r.value) : r;
    };
    const look = async <T>(r: Promise<FlowResult<T>>, yes: (v: T) => boolean | string): Promise<FlowResult<{ yes: boolean; chatId?: string }>> => {
      const x = await r;
      if (!x.ok) return x;
      const y = yes(x.value);
      return ok(typeof y === "string" ? { yes: true, chatId: y } : { yes: y });
    };

    switch (ask.do) {
      case "flow": case "offer": {
        const text = ask.do === "flow" ? ask.prompt.trim() : ask.seen.prompt;
        const last = await lastTurn(id);
        if (!last.ok) return last;
        if (busy !== false) return clash(busy ? "A turn is running in this chat. Start it when that has ended." : "Nobody can say whether a turn runs in this chat, so nothing is started.");
        let mode = chat.permission_mode, seal: unknown, send: (yes: Yes) => Promise<SendOutcome>, fallback: Fallback | null = null, cares: string[] = [], runs = await here("now"), key: string | undefined, turnId: string | undefined;
        // Why the flow can't be called begun, or null when it shows. An offered review has none.
        let began = async (): Promise<string | null> => null;
        if (ask.do === "offer") {
          if (!last.value.offer || !same(last.value.offer, ask.seen)) return moved("The agent's offer isn't open any more. Nothing was started.");
          if (verifies?.() !== true) return there(`${b.name} can't check yet, as it starts a review, that the offer and the chat's settings are still what you see here. Nothing was sent. Start it on ${b.name}.`);
          if (!claude || !keeps(mode)) return there(`${b.name} can't hold this review to the mode you see here if somebody changes the chat's mode meanwhile. So from here it starts only in a Claude chat in Plan. Nothing was sent. Start it on ${b.name}.`);
          const port = session.prompt;
          if (!port) return no({ kind: "unavailable", why: "app", message: "this build has no way to send it" });
          seal = ask.seen;
          send = () => port({ nodeId, chatId: id, project: chat.project, prompt: text, mode });
        } else {
          const [all, now] = [await readSettings(), await readFlow(id)];
          if (!all.ok) return all;
          if (!now.ok) return now;
          const f = all.value.flows.find((x) => x.id === ask.flow);
          if (!all.value.on) return clash(`Flows are switched off on ${b.name}.`);
          if (!f) return moved(`${b.name} doesn't have that flow any more.`);
          if (!f.on) return clash("That flow is switched off there.");
          if (!claude) return clash("Flows are Claude's. This chat runs another agent.");
          if (!text) return bad("Say what it should work on.");
          if (text.startsWith("/")) return bad("A flow can't start with a / command.");
          if (ask.bold && (ask.flow !== "design" || !now.value.pack)) return bad("Bold goes with Design only, where the design pack is on.");
          const open = now.value.flow && !now.value.flow.end ? now.value.flow : null;
          if (!same(flowSeal(open), flowSeal(ask.replaces))) return moved("The flow in this chat moved on since you looked.");
          const was = now.value.flow;
          // The desktop's own rule for "it runs already": the words would go on with it, and nothing would start.
          if (was && flowOf(was.path) === ask.flow && was.stations.some(([x]) => !was.done.includes(x))) return clash("That flow is open in this chat already, so it can't start again. Write in the chat to go on with it.");
          const port = session.flow;
          if (!port) return no({ kind: "unavailable", why: "app", message: "this build can't start a flow yet" });
          const run = ask.preset ? { ...f.run } : null;
          mode = run?.mode || chat.permission_mode;
          const later = chat.permission_mode;
          // Without the flow the words run alone in that mode. What nobody can put into words, nobody can say yes to.
          if (mode === null || later === null || ![mode, later].every((x) => CLAUDE_MODES.some((m) => m.id === x))) return there(`Nobody can say here what an agent may do in this chat's mode or the flow's. Start it on ${b.name}.`);
          fallback = { words: text, first: mode, later, elevated: !limited(mode) || (mode !== later && mode !== "plan") };
          runs = { ...runs, mode };
          if (open) cares.push(`This ends the flow that is open here, with ${s(stepsLeft(open).length, "step")} left.`);
          if (run) {
            const own = [run.model && `model ${run.model}`, run.effort && `effort ${run.effort}`, run.trim && `ponytail ${run.trim}`, run.style && `style “${run.style}”`].filter(Boolean).join(", ");
            if (own) cares.push(`Only for this one prompt: ${own}.${f.steps.length > 1 ? " Later steps run as this chat does." : ""}`);
            if (run.style && !STYLED.includes(last.value.origin)) cares.push(`The style isn't used in this chat: ${b.name} gives none to a chat like this one, and its answer doesn't say so.`);
            if (run.trim) cares.push(`Without the ponytail plugin ${b.name} leaves “${run.trim}” out, and its answer doesn't say so.`);
          }
          if (mode !== chat.permission_mode && f.steps.length > 1) {
            cares.push(`Only the first prompt runs in that mode. Later steps run in this chat's own mode${limited(chat.permission_mode) ? "" : ", where the agent may do anything without asking"}.`);
            if (!limited(chat.permission_mode)) runs = { ...runs, mode: chat.permission_mode };
          }
          if (unasked(f)) { cares.push(UNREAD); runs = { ...runs, unread: true }; }
          seal = [f, now.value.pack, flowSeal(open), was?.at ?? null, last.value.origin ?? null];
          began = async () => {
            if (f.skill !== undefined) return `${b.name} keeps no record of a skill's flow. Look in the chat whether it began.`;
            const after = await readFlow(id);
            if (!after.ok) return "Whether the flow began couldn't be read. Look in the chat before you send anything again.";
            // Its own start time tells a new one from the one before. Another may have followed already.
            const x = [...(after.value.flow ? [after.value.flow] : []), ...after.value.past].find((y) => y.at > (was?.at ?? 0) && flowOf(y.path) === ask.flow);
            if (!x) return "No such flow shows in this chat. If flows were switched off in that moment, your words went as an ordinary prompt. Look in the chat before you send anything again.";
            return ask.bold && "bold" in x && !x.bold ? "The flow began, but not as Bold." : null;
          };
          send = (yes) => port({ nodeId, chatId: id, project: chat.project, prompt: text, mode, flow: ask.flow, by: "you", ...(ask.bold ? { bold: true as const } : {}), run, ...(yes.plain === true ? { plainOk: true as const } : {}) });
        }
        return ok({
          target: `send:${id}`, runs, fallback, cares, seal: [seal, last.value.seq],
          async send(yes) {
            let o: SendOutcome;
            // Nobody knows how far it got.
            try { o = await send(yes); } catch (e) { return no({ kind: "uncertain", message: String((e as { message?: unknown } | null)?.message ?? e) }); }
            if (o.state === "started") {
              if (o.chatId !== id) return done(o.chatId, ["It started in another chat."]);
              const why = await began();
              return done(id, why === null ? [] : [why]);
            }
            if (o.state === "unsure") ({ key, turnId } = o);
            if (o.state === "held") return clash(`Nothing was started: ${b.name} thinks this belongs in another chat. ${o.reason}`);
            return no({ kind: o.state === "unsure" ? "uncertain" : "invalid", message: o.message });
          },
          async landed() {
            if (turnId !== undefined) {
              const run = await desktop.run(turnId, 0);
              if (!run.ok) return run;
              if (run.value.status === "done" || run.value.events.some((e) => WORK.has(e.type))) return ok({ yes: true });
              return ok({ yes: false, unknown: run.value.status === "error" ? `${b.name} took it, and then didn't start it. Look in the chat for why.` : `${b.name} took it, but doesn't show yet that the work began.` });
            }
            const kept = key === undefined ? null : await desktop.findKey(key), page = await desktop.chat(id, { tail: 10 });
            if (!page.ok) return page;
            const why = await began(), notes = why === null ? [] : [why];
            if (kept?.ok && kept.value.found) return ok({ yes: true, notes });
            const later = page.value.turns.filter((t) => t.seq > last.value.seq), hits = later.filter((t) => (ask.do === "flow" ? carries(t.prompt, text) : t.prompt.trim() === text.trim()));
            return ok({ yes: false, unknown: hits.length > 1 ? "More than one turn with these words began since."
              : hits.length ? `A turn with these words began since. It may be this one, or somebody there sent the same words.${ask.do === "offer" ? "" : why === null ? " A flow like it began too." : ` ${why}`}`
              : later.length ? "Something else began in this chat since, and it may or may not be yours." : "Nothing new shows in this chat yet, and that doesn't mean that it didn't arrive." });
          },
        });
      }

      case "step": case "next": case "pass-review": {
        const now = await readFlow(id);
        if (!now.ok) return now;
        const f = now.value.flow;
        if (!f || !same(flowSeal(f), flowSeal(ask.seen))) return moved("The flow moved on since you looked.");
        if (f.end) return clash("This flow has ended.");
        const all = await readSettings();
        if (!all.ok) return all;
        // "build" is the step in parts; one that builds in this chat is "build-here".
        const mine = all.value.flows.find((x) => x.id === f.path), unread = (from: string) => unasked(mine) && stepsLeft(f).slice(Math.max(0, stepsLeft(f).indexOf(from))).includes("build");
        const PARTS_THERE = `That builds or merges parts, and this phone can't show what they say. Do it on ${b.name}.`;
        const left = stepsLeft(f), target = `flow:${id}`, seal = [flowSeal(f), all.value.on, mine?.tickets, mine?.approve], change = (yes: (x: Flow | null) => boolean) => () => look(readFlow(id), (v) => v.flow?.at === f.at && yes(v.flow));
        if (ask.do === "next") {
          if (f.auto === ask.on) return clash("It is set that way already.");
          if (ask.on && f.next?.station === "build" && !f.next.started) return there(PARTS_THERE);
          const blind = ask.on && unread(left[0] ?? "");
          return ok({ target, seal, runs: ask.on ? { ...(await here(f.next && !f.next.started ? when : "maybe")), ...(blind ? { unread: true as const } : {}) } : null, cares: ask.on ? ["From now on its next steps start by themselves.", ...(blind ? [UNREAD] : [])] : [],
            send: () => post("flow/auto", { session: id, on: ask.on }, (x) => x.ok === true), landed: change((x) => x?.auto === ask.on) });
        }
        if (ask.do === "pass-review") {
          if (f.next?.station !== "review" && left[0] !== "review") return clash("This flow isn't at its review.");
          return ok({ target, seal, runs: left.length > 1 ? await here("maybe") : null, cares: ["Nobody reads this work before the flow goes on."],
            send: () => post<{ ok: boolean }>("flow/review", { session: id }, (x) => typeof x.ok === "boolean", (v) => (v.ok ? done() : clash("The desktop didn't pass over it: the flow isn't at its review, or the reviewers are at work."))),
            landed: change((x) => !!x && (x.done.includes("review") || x.skipped.includes("review"))) });
        }
        if (ask.to && !left.includes(ask.to)) return moved("That step isn't still to come.");
        if (ask.to === "merge" || ask.to === "build") return there(PARTS_THERE);
        const blind = !!ask.to && f.auto && unread(ask.to), gone = left.slice(busy ? 1 : 0, ask.to ? left.indexOf(ask.to) : left.length);
        if (busy === null) return clash("Nobody can say whether a turn runs in this chat, so no step is passed over.");
        return ok({ target, seal, runs: ask.to ? { ...(await here()), ...(blind ? { unread: true as const } : {}) } : null,
          cares: [gone.length ? `Passed over for good: ${gone.join(", ")}.` : "No step is passed over.", ...(busy ? [`The step the agent works on now, ${left[0]}, goes on.`] : []), ...(blind ? [UNREAD] : [])],
          send: () => post("flow/step", { session: id, to: ask.to }, (x) => x.ok === true),
          landed: change((x) => !!x && gone.every((g) => x.skipped.includes(g)) && (!ask.to || x.next?.station === ask.to || x.done.includes(ask.to))) });
      }

      case "set": {
        const now = await readFlow(id);
        if (!now.ok) return now;
        const t = now.value.set;
        if (!t || t.folder !== ask.seen.folder || t.flow_at !== ask.seen.flow_at) return moved("These parts were replaced by newer ones.");
        if (!same(setSeal(t), setSeal(ask.seen))) return moved("The parts changed since you looked.");
        if (ask.act !== "decline") return there(`This phone can't show what the parts say. Build them on ${b.name}.`);
        if (t.status !== "approve") return clash("The parts don't wait for a yes now.");
        return ok({ target: `set:${id}`, seal: setSeal(t), cares: [`Nothing is built or thrown away. They can still be built later, on ${b.name}.`],
          // This route answers 200 to a refusal too, in words. Only its own word for yes is a yes.
          send: () => post<{ text: string }>("tickets/decline", { folder: t.folder }, (x) => typeof x.text === "string", (v) => (v.text === "Stopped." ? done() : clash(`The desktop said no: ${v.text}`))),
          landed: () => look(readFlow(id), (v) => v.set?.folder === t.folder && v.set.flow_at === t.flow_at && v.set.status === "stopped") });
      }

      case "council": {
        const now = await readCouncil(id);
        if (!now.ok) return now;
        const c = now.value, atWork = c.status === "reviewing" || c.status === "fixing";
        if (!same(councilSeal(c), councilSeal(ask.seen))) return moved("The review moved on since you looked.");
        const target = `council:${id}`, seal = [councilSeal(c), c.material ?? null], send = () => post<Council>(`council/${id}`, { action: ask.act, ...(ask.key ? { key: ask.key } : {}) }, isCouncil, (v) => done(id, ask.act === "stop" && ["reviewing", "fixing"].includes(v.status) ? ["It says it is still at work. Look again."] : []));
        const after = (yes: (x: Council) => boolean) => () => look(readCouncil(id), yes), readers = [...new Set(Object.values(c.seats).filter((x) => x.state !== "out").map((x) => x.label || x.agent || "a reviewer"))];
        const outside = readers.length ? `Who reads this chat's changes: ${readers.join(", ")}. Each gets them through its own account on ${b.name}.` : "";
        const f: Finding | undefined = c.to_fix.find((x) => x.id === ask.key);
        switch (ask.act) {
          case "run":
            if (atWork) return clash("It is reviewing already.");
            if (busy !== false) return clash("A turn is running, or nobody can say so. Review it once that has ended.");
            if (!readers.length) return clash(`No reviewer can read on ${b.name} now. ${Object.values(c.seats).map((x) => x.error).filter(Boolean)[0] ?? "None is set up."}`);
            if (c.material === null) return clash("There is nothing to review.");
            return ok({ target, seal, runs: await here("maybe"), cares: [outside, "What they agree is wrong is fixed in this chat, round after round.", ...(c.rounds.length ? ["The review that is shown now is replaced."] : [])], send, landed: after((x) => x.status !== "idle" && !same(councilSeal(x), councilSeal(c))) });
          case "stop":
            if (!atWork) return clash("Nothing is being reviewed.");
            return ok({ target, seal, cares: ["A fix that already runs in this chat goes on. Stop that turn itself if you want it to end."], send, landed: after((x) => x.status === "stopped") });
          case "more":
            if (c.status !== "stopped" || busy !== false) return clash("It can only go on once it has stopped and no turn runs.");
            return ok({ target, seal, runs: await here(c.to_fix.length ? "now" : "maybe"), cares: ["At most two rounds more.", outside].filter(Boolean), send, landed: after((x) => x.max_rounds > c.max_rounds) });
          case "side": case "fix":
            if (c.status !== "stopped") return clash("That can be decided once the review has stopped.");
            if (!f || !same(f, ask.seen.to_fix.find((x) => x.id === ask.key))) return moved("That finding isn't open any more.");
            return ok({ target, seal, runs: ask.act === "fix" ? await here() : c.to_fix.filter((x) => x.blocking).length < 2 ? await here("maybe") : null,
              cares: ask.act === "side" ? ["The reviewers' finding is put aside. When nothing else blocks, the review passes and the flow goes on."] : ["The agent fixes it, and it is reviewed once more."],
              send, landed: after((x) => (ask.act === "side" ? !x.to_fix.some((y) => y.id === ask.key && y.title === f.title) : x.max_rounds > c.max_rounds)) });
          case "advice":
            if (atWork) return clash("It is still reviewing.");
            if (c.advice_sent) return clash("The advice was sent already.");
            return ok({ target, seal, runs: await here(), cares: ["What didn't block goes to the agent as a prompt."], send, landed: after((x) => x.advice_sent) });
        }
        return bad("no such action");
      }

      case "goal": {
        const g = chat.goal, target = `goal:${id}`, seal = goalSeal(g), again = (yes: (x: Goal | null) => boolean) => () => look(readBrief(id), (v) => yes(v.goal));
        if (!same(goalSeal(g), goalSeal(ask.seen))) return moved(g ? "The goal changed since you looked." : "The goal is gone.");
        const answers = (x: Body) => x.ok === true && "goal" in x, act = (action: string, more: Body = {}) => () => post(`sessions/${id}/goal/act`, { action, ...more }, answers);
        const turns = "Claude goes on by itself after each turn, up to 10 turns, until it is met.";
        if ((ask.act === "set" || ask.act === "keep") && !claude && !b.experimental) return no({ kind: "off", message: "Goals for other agents than Claude need Experimental." });
        if (ask.act === "set" || ask.act === "edit") {
          const text = ask.text.trim();
          if (!text) return bad("Say what has to be true.");
          if (text.length > GOAL_MAX) return bad(`Keep it under ${GOAL_MAX} characters.`);
          if (ask.act === "set") return ok({ target, seal, runs: await here(), cares: [turns, ...(g ? ["The goal that is there now is replaced."] : [])],
            send: () => post(`sessions/${id}/goal`, { objective: text }, answers), landed: again((x) => x?.objective === text && x.since !== g?.since) });
          return ok({ target, seal, runs: g?.state === "active" ? await here("maybe") : null, cares: ["Its count of turns stays."], send: act("edit", { objective: text }), landed: again((x) => x?.objective === text) });
        }
        if (ask.act === "clear") return ok({ target, seal, cares: ["A turn that runs now goes on to its end."], send: () => post(`sessions/${id}/goal`, { objective: "" }, answers), landed: again((x) => x === null) });
        if (ask.act === "done") return g?.state === "complete" ? clash("It is met already.") : ok({ target, seal, cares: ["A turn that runs now goes on to its end."], send: act("done"), landed: again((x) => x?.state === "complete") });
        if (g?.state === "active") return clash("It is being worked on already.");
        return ok({ target, seal, runs: await here(), cares: [turns], send: act("keep"), landed: again((x) => x?.state === "active") });
      }

      case "setting": {
        const now = await readSettings();
        if (!now.ok) return now;
        const c = ask.change, f = "flow" in c ? now.value.flows.find((x) => x.id === c.flow) : null;
        if ("flow" in c && !f) return moved("That flow isn't there any more.");
        const is = (v: FlowSettings): boolean | undefined => {
          if (!("flow" in c)) return v[c.key];
          const y = v.flows.find((x) => x.id === c.flow);
          return c.key === "step" ? y?.steps.find((x) => x.step === c.step)?.on : y?.[c.key];
        };
        if (is(now.value) !== c.from) return moved("That switch was moved since you looked.");
        if (c.key === "step" && f?.steps.find((x) => x.step === c.step)?.fixed) return clash("That step can't be left out.");
        const body = "flow" in c ? { flow: c.flow, key: c.key, value: c.to, ...(c.key === "step" ? { step: c.step } : {}) } : { key: c.key, value: c.to };
        const why = settingBlock(c);
        if (why) return there(`${why} Do it on ${b.name}.`);
        const cares = [`This holds for every chat on ${b.name}.`], off = !c.to;
        let armed: string[] = [];
        if (off && c.key === "on") {
          // Its Start was pressed, and worklist.sync asks no switch: it goes, only without its flow.
          const l = b.experimental ? await readList(id) : null, mine = l?.ok ? l.value.items.filter((t) => t.armed && t.state === "todo" && (!("flow" in c) || t.kind === c.flow)) : [];
          armed = mine.map((t) => t.id);
          cares.push(`${mine.length ? `${mine.map((t) => `“${t.title}”`).join(", ")} still start${mine.length === 1 ? "s" : ""} when what ${mine.length === 1 ? "it waits" : "they wait"} for is done, then without a flow. ` : ""}Tasks on ${l?.ok ? "other projects'" : "the"} work lists can do the same, and this phone can't list those.`);
        }
        if (off && ((c.key === "on" && !("flow" in c)) || c.key === "tickets")) cares.push("Parts at work go on to their end. Those that wait stay until it is on again.");
        if (c.key === "step") cares.push("Flows that are under way follow it from their next step.");
        if (settingBlock({ ...c, from: c.to, to: c.from } as SettingChange)) cares.push(`It can only be turned ${off ? "on" : "off"} again on ${b.name}.`);
        return ok({ target: "settings", seal: [c, now.value.on, f, armed], cares,
          send: () => post<FlowSettings>("flows", body, isSettings, (v) => (is(v) === c.to ? done() : clash("The desktop kept it as it was."))), landed: () => look(readSettings(), (v) => is(v) === c.to) });
      }
    }

    // ── The project's lists: Experimental, all of them ─────────────────────────
    if (!b.experimental) return no({ kind: "off", message: "The experimental features are off." });

    if (ask.do === "spin" || ask.do === "follow") {
      const now = await readSpin(id);
      if (!now.ok) return now;
      const card = now.value.cards.find((c) => c.id === ask.seen.id), target = `spin:${id}:${ask.seen.id}`, key = { session_id: id, card: ask.seen.id };
      if (!card) return moved("That card is gone.");
      if (ask.do === "follow") {
        if (card.follow === ask.on) return clash("It is set that way already.");
        return ok({ target, seal: card.follow, runs: ask.on ? await here("maybe") : null, cares: ask.on ? ["This chat is woken each time one of them stops."] : [], send: () => post("spinoffs/follow", { ...key, on: ask.on }, isSpin), landed: () => look(readSpin(id), (v) => v.cards.find((c) => c.id === card.id)?.follow === ask.on) });
      }
      const ns = [...new Set(ask.rows)].sort((x, y) => x - y), rows = ns.flatMap((n) => card.rows.find((r) => r.n === n) ?? []), start = ask.act === "start";
      if (!ns.length) return bad("Tick at least one.");
      if (rows.length !== ns.length || rows.some((r) => !same(rowSeal(r), rowSeal(ask.seen.rows.find((x) => x.n === r.n)!)))) return moved("The card changed since you looked.");
      for (const r of rows) {
        const before = r.after ? card.rows.find((x) => x.n === r.after) : undefined, why = spinBlock(r, now.value.own) ?? (before && ["open", "failed"].includes(before.state) && !before.repeat && !ns.includes(before.n) ? `it comes after “${before.title}”: tick that too` : null);
        if (why) return clash(`“${r.title}” can't go: ${why}.`);
      }
      const projects = [...new Set(rows.map((r) => r.project))], each = await Promise.all(projects.map(newRun)), modes = new Set(each.map((x) => x.mode));
      const all = await readSettings();
      if (!all.ok) return all;
      const kinds = [...new Set(rows.map((r) => r.flow))].map((k) => all.value.flows.find((f) => f.id === k)), blind = start && kinds.some(unasked);
      if (start && (!all.value.on || kinds.some((f) => !f?.on))) return clash(`${all.value.on ? "A flow they need is" : "Flows are"} switched off on ${b.name}. They would start without one and never move on.`);
      const free = [...modes].find((m) => !limited(m)), at1 = rows.filter((r) => !r.after || ["started"].includes(card.rows.find((x) => x.n === r.after)?.state ?? "")).length;
      return ok({ target, seal: [rows.map(rowSeal), each, kinds], projects, project: projects.map((p) => p.split("/").pop()).join(", "),
        runs: start ? { where: "new", count: rows.length, mode: free !== undefined ? free : [...modes][0] ?? null, as: new Set(each.map((x) => JSON.stringify(x.as))).size === 1 ? each[0]!.as : null, ...(blind ? { unread: true as const } : {}), git: projects.length === 1 ? await gitOf(`project=${encodeURIComponent(projects[0]!)}`) : null, when: at1 ? "now" : "waits" } : null,
        cares: start ? ["Each gets a chat, a branch and a worktree of its own.", ...(at1 < rows.length ? [`${s(rows.length - at1, "one")} may wait for another first, and then start${rows.length - at1 === 1 ? "s" : ""} by itself.`] : []), ...(modes.size > 1 ? ["Their projects run in different modes. The freest one is shown."] : []), ...(blind ? [UNREAD] : [])] : ["They go on their projects' lists, and nothing starts."],
        send: () => post<SpinOffs>(`spinoffs/${ask.act}`, { ...key, rows: rows.map((r) => ({ n: r.n, project: r.project, flow: r.flow })) }, isSpin, (v) => {
          const now2 = ns.flatMap((n) => v.cards.find((c) => c.id === card.id)?.rows.find((r) => r.n === n) ?? []), stuck = now2.filter((r) => ["open", "failed"].includes(r.state));
          return done(now2.find((r) => r.session)?.session ?? id, stuck.map((r) => `“${r.title}” didn't go. ${r.note || (r.repeat ? "It is on a list already." : "")}`.trim()));
        }),
        landed: () => look(readSpin(id), (v) => ns.every((n) => { const r = v.cards.find((c) => c.id === card.id)?.rows.find((x) => x.n === n); return !!r && !["open", "failed"].includes(r.state); })) });
    }

    const got = await readList(id);
    if (!got.ok) return got;
    const l = got.value, project = l.project, key = { session_id: id }, list = (yes: (v: WorkList) => boolean | string) => () => look(readList(id), yes);

    if (ask.do === "plan") {
      const p = l.plan, target = `plan:${id}`, whole = ask.act === "whole", step = whole ? undefined : p?.steps.find((x) => x.id === ask.step);
      if (!p || !same(whole ? planSeal(p) : stepSeal(p, ask.step), whole ? planSeal(ask.seen) : stepSeal(ask.seen, ask.step))) return moved("The agent rewrote its plan since you looked.");
      if (!whole && !step) return moved("That step is gone.");
      const text = "text" in ask ? ask.text.trim() : "", limit = ask.act === "ask" ? 2000 : SAY_MAX;
      if ("text" in ask && (!text || text.length > limit)) return bad(text ? `Keep it under ${limit} characters.` : "Say what you mean.");
      if ((ask.act === "sooner" || ask.act === "skip") && step?.status !== "pending") return clash("That step isn't still to come.");
      const seal = whole ? planSeal(p) : [stepSeal(p, ask.step), p.pending.length];
      if (ask.act === "task") return ok({ target, project, seal, cares: ["A copy goes on the project's work list. The agent isn't told."],
        send: () => post("worklist/plan/task", { ...key, step: ask.step }, (x) => typeof x.task === "string"), landed: list((v) => v.items.some((t) => t.title === step?.title && !l.items.some((o) => o.id === t.id))) });
      return ok({ target, project, seal, runs: await here(), cares: ["The agent owns its plan. This goes to it as a message from you, and the plan changes when it writes it again."],
        send: () => post(`worklist/plan/${ask.act}`, { ...key, ...("step" in ask ? { step: ask.step } : {}), ...(text ? { text } : {}) }, (x) => "plan" in x), landed: list((v) => (v.plan?.pending.length ?? 0) > p.pending.length) });
    }

    const row = "seen" in ask ? l.items.find((t) => t.id === ask.seen.id) : undefined;
    const title = "title" in ask ? ask.title.split(/\s+/).filter(Boolean).join(" ") : "", detail = "detail" in ask ? ask.detail.trim() : "";
    if ("title" in ask && (!title || title.length > TITLE_MAX || detail.length > DETAIL_MAX)) return bad(title ? `Keep the title under ${TITLE_MAX} and the text under ${DETAIL_MAX} characters.` : "Give it a title.");
    if (ask.do === "task-add") {
      return ok({ target: `list:${id}`, project, seal: l.root, cares: l.items.some((t) => t.title === title && !["done", "dropped"].includes(t.state)) ? ["A task with this title is on the list already."] : [],
        send: () => post("worklist/add", { ...key, items: [{ title, detail }] }, isList), landed: list((v) => v.items.some((t) => t.title === title && !l.items.some((o) => o.id === t.id))) });
    }
    if (!row) return moved("That task is gone from the list.");
    if (!same(taskSeal(row), taskSeal(ask.seen))) return moved("That task changed since you looked.");
    const target = `task:${l.root}:${row.id}`, seal = taskSeal(row), live = row.state === "doing" || row.state === "review";
    const twins = l.items.filter((t) => t.title === row.title).length > 1 ? [`Another task here has this title. This is ${row.id}.`] : [];
    const names = (roots: string[]) => [...new Set(roots.map((x) => x.split("/").pop()!))].join(", "), onward = (t: Task) => (t.then ?? []).flatMap((x) => (x.root === l.root ? [] : [x.root]));
    /** What this lets go. `sync`: the desktop looks through the lists at once, also those of other projects behind a finished task. */
    const waking = async (items: Task[], cares: string[], sync = true): Promise<Pick<Parts, "wakes" | "runs" | "cares">> => {
      const wakes = wakesOf(items, !sync), far = sync ? items.filter((t) => t.id !== row.id && ["done", "review"].includes(t.state)).flatMap(onward) : [];
      if (far.length) cares = [...cares, `${b.name} then also looks through the list of ${names(far)}. A task whose Start was pressed there may start, and this phone can't show which.`];
      if (!wakes.length) return { wakes, cares, runs: far.length ? { where: "new", count: null, mode: null, as: null, git: null, when: "maybe" } : null };
      const all = await readSettings(), of = (k: string | null) => (all.ok ? all.value.flows.find((f) => f.id === k) : undefined), blind = wakes.some((w) => unasked(of(w.kind))), bare = wakes.filter((w) => all.ok && (!all.value.on || !of(w.kind)?.on));
      return { wakes, cares: [...cares, ...(bare.length ? [`${bare.map((w) => `“${w.title}”`).join(", ")} would start without a flow, which is switched off on ${b.name}.`] : []), ...(blind ? [UNREAD] : [])],
        runs: { ...(await fresh(chat.project, wakes.length, wakes.every((w) => w.maybe) ? "maybe" : "now")), ...(blind ? { unread: true as const } : {}), ...(far.length ? { count: null, mode: null, as: null } : {}) } };
    };
    const farther = (what: string) => there(`${what} can start a task in ${names(onward(row))}, whose list this phone can't show. Do it on ${b.name}.`);
    const put = (patch: Partial<Task>) => l.items.map((t) => (t.id === row.id ? { ...t, ...patch } : t));
    const saved = (yes: (t: Task) => boolean) => (v: WorkList) => { const t = v.items.find((x) => x.id === row.id); return !!t && yes(t); };
    const update = (patch: Body, yes: (t: Task) => boolean) => ({
      send: () => post<WorkList>("worklist/update", { ...key, items: [{ id: row.id, ...patch }] }, isList, (v) => (saved(yes)(v) ? done() : done(id, ["The list shows it otherwise than asked. Look at the task."]))),
      landed: list(saved(yes)) });
    switch (ask.do) {
      case "task-edit": {
        if (live) return clash("It is being worked on. Say it in its chat.");
        const deps = [...new Set(ask.depends_on)], ghost = deps.find((d) => d === row.id || !l.items.some((t) => t.id === d));
        if (ghost) return moved("A task it should wait for is gone.");
        if (loops(row.id, deps, l.items)) return bad("Those tasks would wait for each other forever.");
        return ok({ target, project, seal, ...(await waking(put({ title, detail, depends_on: deps }), twins)), ...update({ title, detail, depends_on: deps }, (t) => t.title === title && t.detail === detail && same(t.depends_on, deps)) });
      }
      case "task-state": {
        if (live) return clash("Its flow moves it now. Stop it in its chat first.");
        if (row.state === ask.state) return clash("It is there already.");
        if (ask.state === "done" && onward(row).length) return farther("Marking it done");
        const stuck = l.items.filter((t) => t.depends_on.includes(row.id) && t.state === "todo");
        return ok({ target, project, seal, ...(await waking(put({ state: ask.state }), [...twins, ...(ask.state === "dropped" && stuck.length ? [`${stuck.map((t) => `“${t.title}”`).join(", ")} waits for it, and a dropped task never frees one.`] : [])])), ...update({ state: ask.state }, (t) => t.state === ask.state) });
      }
      case "task-remove": {
        if (live) return clash("Its chat works on it. Stop it there first.");
        if (row.state !== "done" && onward(row).length) return farther("Removing it");
        const rest = l.items.filter((t) => t.id !== row.id).map((t) => ({ ...t, depends_on: t.depends_on.filter((d) => d !== row.id) })), gone = (v: WorkList) => !v.items.some((t) => t.id === row.id);
        return ok({ target, project, seal, ...(await waking(rest, [...twins, "It can't be brought back.", ...(row.session_id ? ["Its chat stays."] : [])], false)),
          send: () => post<WorkList>("worklist/remove", { ...key, ids: [row.id] }, isList, (v) => done(id, gone(v) ? [] : ["It is still on the list."])), landed: list(gone) });
      }
      case "task-move": {
        const order = l.items.filter((t) => t.group === "next").map((t) => t.id);
        if (!same([...ask.order].sort(), [...order].sort())) return moved("The list changed since you looked.");
        const is = (v: WorkList) => same(v.items.filter((t) => t.group === "next").map((t) => t.id), ask.order);
        return ok({ target: `list:${id}`, project, seal: order, send: () => post<WorkList>("worklist/reorder", { ...key, ids: ask.order }, isList, (v) => done(id, is(v) ? [] : ["The list stands otherwise than asked."])), landed: list(is) });
      }
      case "task-start": {
        if (row.state !== "todo" || row.session_id) return clash("Only a task nobody has started can be started.");
        if (row.armed) return clash("It was started already, and waits for another task.");
        if (!TASK_KINDS.includes(ask.kind)) return bad("Start it as Build, Fix or Design.");
        const flows = await readSettings();
        if (!flows.ok) return flows;
        // With its flow off the desktop still opens the chat, and the task then stands at "Starting" for good.
        if (!flows.value.on || !flows.value.flows.find((f) => f.id === ask.kind)?.on) return clash(`${flows.value.on ? "That flow is" : "Flows are"} switched off on ${b.name}. The task would start without one and never move on.`);
        const f = flows.value.flows.find((x) => x.id === ask.kind), blind = unasked(f), by = waitsFor(row, l.items), waits = by.length > 0 || !!row.after, dead = by.filter((t) => t.state === "dropped");
        return ok({ target, project, seal: [seal, by.map((t) => [t.id, t.state]), f], runs: { ...(await fresh(chat.project, 1, waits ? "waits" : "now")), ...(blind ? { unread: true as const } : {}) },
          cares: [...twins, ...(by.length ? [`It starts by itself once ${by.map((t) => `“${t.title}”`).join(" and ")} ${by.length > 1 ? "are" : "is"} done.`] : row.after ? ["It waits for a task in another project first, if that isn't done."] : []),
            ...(dead.length ? [`${dead.map((t) => `“${t.title}”`).join(", ")} was dropped, so it would wait forever.`] : []),
            ask.kind === "fix" || row.from ? "It gets a branch and a worktree of its own." : "It begins in the project's main checkout, and moves to a branch when it builds.",
            ...(blind ? [UNREAD] : f?.tickets ? ["If it comes to a single part, that one is built without another question: this Start is its yes."] : [])],
          send: () => post<WorkList>("worklist/start", { ...key, id: row.id, kind: ask.kind }, isList, (v) => {
            const t = v.items.find((x) => x.id === row.id), failed = t?.note.startsWith("Didn't start:") ? [t.note] : [];
            if (t && !t.armed && !t.session_id) return done(null, failed.length ? failed : ["The desktop doesn't show a chat for it. Look at the task."]);
            return done(t?.session_id ?? null, failed);
          }), landed: list((v) => { const t = v.items.find((x) => x.id === row.id); return t?.session_id || !!t?.armed; }) });
      }
      case "refine": {
        const text = ask.text.trim();
        if (row.state !== "todo") return clash("Only a task nobody has started can be refined.");
        if (row.refining) return clash("It is still answering your last message.");
        if (!text || text.length > SAY_MAX) return bad(text ? `Keep it under ${SAY_MAX} characters.` : "Say what you'd like to change or clear up.");
        return ok({ target, project, seal, runs: { where: "new", count: 1, mode: "plan", as: null, git: null, when: "now" }, cares: ["A small model reads the project to answer. It changes no file, and your task only when you take its suggestion."],
          send: () => post("worklist/refine/send", { ...key, id: row.id, text }, isList), landed: list(saved((t) => (t.refine?.messages ?? []).slice(row.refine?.messages.length ?? 0).some((m) => m.role === "user" && m.text === text))) });
      }
      case "refine-use": {
        const m = row.refine?.messages[ask.at];
        if (row.state !== "todo") return clash("It has started, so it can't take a suggestion now.");
        if (!m?.proposal || m.used) return moved("That suggestion isn't open any more.");
        const p = m.proposal, took = (t: Task) => t.title === p.title && t.detail === p.detail;
        return ok({ target, project, seal, cares: ["The task's title and text are replaced."], send: () => post<WorkList>("worklist/refine/accept", { ...key, id: row.id, at: ask.at }, isList, (v) => done(id, saved(took)(v) ? [] : ["The task reads otherwise than the suggestion. Look at it."])), landed: list(saved(took)) });
      }
    }
    return bad("no such action");
  }

  return {
    nodeId,
    can: { flow: !!session.flow && typeof guard === "function", prompt: !!session.prompt && typeof guard === "function" },
    async open(at) {
      const got = await base(at);
      if (!got.ok) return got;
      const b = got.value, id = at.chatId, off = no({ kind: "off", message: "The experimental features are off." });
      const [flow, settings, council, turn, git, list, spin] = await Promise.all([readFlow(id), readSettings(), readCouncil(id), lastTurn(id), readGit(`session=${id}`), b.experimental ? readList(id) : off, b.experimental ? readSpin(id) : off]);
      return ok({ nodeId, desktop: b.name, chat: b.chat, busy: b.busy, experimental: b.experimental, flow, settings, council, offer: turn.ok ? ok(turn.value.offer) : turn, git, list, spin });
    },
    prepare,
    async commit(plan, yes) {
      if (!inside.has(plan)) return bad("not a plan of this desktop");
      if (used.has(plan)) return clash("This was sent already. Look what became of it.");
      if (yes.confirmed !== true || (plan.needsFree && yes.free !== true)) return bad("say yes to it first");
      if (plan.fallback?.elevated && yes.plain !== true) return bad("say yes to what happens without the flow too");
      used.add(plan);
      const again = await prepare(plan.at, plan.ask);
      if (!again.ok) return again;
      if (again.value.seal !== plan.seal) return moved("Something it depends on changed since you read it. Nothing was sent. Look at it again.");
      // What was sent is what `find` has to look for.
      const p = inside.get(again.value)!;
      inside.set(plan, p);
      return p.send(yes);
    },
    async find(plan) {
      const p = inside.get(plan);
      if (!p) return { state: "unknown", message: "not a plan of this desktop" };
      const who = await desktop.connect();
      if (!who.ok) return { state: "unknown", message: who.problem.message };
      const got = await p.landed();
      if (got.ok && got.value.unknown) return { state: "unknown", message: got.value.unknown };
      return !got.ok ? { state: "unknown", message: got.problem.message } : got.value.yes ? { state: "looks_done", chatId: got.value.chatId ?? plan.at.chatId, ...(got.value.notes?.length ? { notes: got.value.notes } : {}) } : { state: "not_seen" };
    },
    async suggest(review, yes) {
      if (review.nodeId !== nodeId || !isId(review.chatId)) return bad("not a review of this desktop");
      if (yes.confirmed !== true) return bad("say yes to it first");
      if (used.has(review)) return clash("This was asked already.");
      used.add(review);
      const who = await desktop.connect();
      if (!who.ok) return who;
      if (who.value.info.level !== "admin") return no({ kind: "access", message: `this phone's access there is "${who.value.info.level}"` });
      const chat = await readBrief(review.chatId);
      if (!chat.ok) return chat;
      if (!suggestFits(review, { nodeId, desktop: who.value.info.name, chat: chat.value })) return moved("This chat or its desktop changed since you looked. Your words weren't sent.");
      const got = await call<{ route: unknown }>("POST", "route", (b) => readSuggestion(b.route) !== undefined, { project: review.project, text: review.text });
      if (got.ok) return ok(readSuggestion(got.value.route) ?? null);
      return got.problem.kind === "not_found" ? no({ kind: "unavailable", why: "desktop", message: "this desktop suggests no commands" }) : got;
    },
  };
}

/** Why a row of a spin-off card can't go from a phone, or null. */
export function spinBlock(r: SpinRow, own: string): string | null {
  if (!["open", "failed"].includes(r.state)) return "it has gone already";
  if (r.repeat) return "it is on a work list already";
  if (!r.project) return r.clone ? "its repository isn't on that desktop yet, and a phone doesn't clone" : "no project was found for it, so pick one on the desktop";
  return own && r.project === own ? "it belongs on this Butler's own board" : null;
}
function loops(id: string, deps: readonly string[], items: readonly Task[]): boolean {
  const seen = new Set<string>(), walk = (d: string): boolean => d === id || (!seen.has(d) && (seen.add(d), (items.find((t) => t.id === d)?.depends_on ?? []).some(walk)));
  return deps.some(walk);
}
export type { SpinCard };
