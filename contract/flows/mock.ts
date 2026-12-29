/**
 * Flows, parts, council, goals, plans, work lists and spin-offs for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addFlows(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is and other mocks can stand there too: who is
 * let in, and every fault of `world.lose`, are the mock desktop's own.
 *
 * No agent works and no model is asked. What would start one starts a turn of the mock's own agent
 * (contract/mock/scripts.ts), and `started` lists each with why. A flow whose turn has ended goes
 * on to its next step when somebody reads it; parts, reviewers and refining stand still until a
 * test moves them.
 */
import { FLOW_ROUTES, type ChatPlan, type Council, type Finding, type Flow, type FlowSettings, type Goal, type Offer, type PartSet, type SpinCard, type SpinRow, type StepRow, type Task, type TaskKind } from "../../shared/flows/wire.ts";
import type { Chat } from "../../shared/node/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const OFF = no(409, "The experimental features are off. Turn them on in Settings.");
const run = (model: string, mode: string, effort: string) => ({ model, mode, effort, trim: "", style: "" });
const T: StepRow[] = [["spec", "to-spec", "auto"], ["tickets", "to-tickets", "you"], ["build", null, "auto"], ["merge", null, "auto"], ["review", null, "auto"], ["retro", "retro", "auto"]];
export const STATIONS: Record<string, StepRow[]> = {
  build: [["grill", "grill-with-docs", "you"], ...T, ["audit", "ponytail-audit", "auto"]], design: [["grill", "grill-with-docs", "you"], ["design", "design-first", "you"], ...T],
  refactor: [["improve", "improve-codebase-architecture", "you"], ...T.slice(1), ["audit", "ponytail-audit", "auto"]],
  fix: [["diagnose", "diagnosing-bugs", "auto"], ["review", null, "auto"], ["retro", "retro", "auto"]], ship: [["ship", null, "auto"]], ask: [["answer", null, "auto"]],
};
/** The switches of GET flows name a build as one step, whether it is done in parts or here. */
const SWITCHES: Record<string, string> = { design: "grill design! build review retro", build: "grill build! review retro audit", refactor: "improve! build! review retro audit", fix: "diagnose! review retro", ship: "ship!", ask: "answer!" };
const settings = (): FlowSettings => ({
  on: true, autopick: true, smartzone: true, guess: "auto", nokind: "claude",
  flows: Object.entries(SWITCHES).map(([id, steps]) => ({
    id, on: true, next: true, ...(["build", "design", "refactor"].includes(id) ? { tickets: true, approve: true } : {}),
    run: id === "ask" ? run("sonnet", "", "medium") : id === "design" ? run("opus", "", "high") : run("opus", "bypassPermissions", id === "ship" ? "high" : "max"),
    steps: steps.split(" ").map((x) => ({ step: x.replace("!", ""), fixed: x.endsWith("!"), on: true, ponytail_off: false })),
  })),
});
const seat = (label: string, agent: string, state = "on", score: number | null = null) => ({ label, agent, state, score, error: "" });
const idle = (): Council => ({ status: "idle", reason: "", round: 0, max_rounds: 3, bar: 9.5, score: null, gate: "severity", rounds: [], seats: { bugs: seat("Bugs", "claude"), outside: seat("Codex", "codex") }, to_fix: [], fixed: [], answered: [], advice_sent: false, material: { commits: 2, files: 5, add: 84, del: 21 } });
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({ id, title, detail: "", note: "", source: null, depends_on: [], state: "todo", group: "next", refining: false, ...more });
const row = (n: number, title: string, more: Partial<SpinRow> = {}): SpinRow => ({ n, title, why: "", brief: "", flow: "fix", after: 0, project: "/shop", clone: "", state: "open", session: "", note: "", repeat: null, ...more });

export interface FlowsSpec {
  flows?: Record<string, Partial<Flow> & { path: string }>;
  sets?: Record<string, PartSet>;
  councils?: Record<string, Partial<Council>>;
  goals?: Record<string, Goal>;
  plans?: Record<string, ChatPlan>;
  /** By project key. */
  lists?: Record<string, Task[]>;
  spins?: Record<string, SpinCard[]>;
  offers?: Record<string, Pick<Offer, "kind" | "title" | "detail" | "rounds" | "prompt">>;
  /** Chats with the design pack, where Design can be Bold. */
  packs?: string[];
  git?: Record<string, string>;
}

export class MockFlows {
  readonly desktop: MockDesktop;
  /** Everything an agent was set to work for, in order. */
  readonly started: { by: string; chat: string; mode: string | null; body: Record<string, unknown> }[] = [];
  settings = settings();
  /** Flows go off right after a prompt passed the desktop's check for one: it then runs as typed, with the same answer. */
  offMidStart = false;
  /** What `POST route` answers, in place of the desktop's rules. Invented: two words it knows. */
  route: (text: string) => unknown = (text) => {
    const say = (name: string, why: string, alts: [string, string][]) => ({ name: `mattpocock-skills:${name}`, desc: `The ${name} skill`, why, auto: false, arg: "", fresh: false, kind: "start", alts: alts.map(([n, y]) => ({ name: `mattpocock-skills:${n}`, desc: `The ${n} skill`, why: y })) });
    return /\bbroken\b/i.test(text) ? say("diagnosing-bugs", "something's broken: get a failing loop first", [["tdd", "build it test-first, one slice at a time"]])
      : /^add\b/i.test(text) ? say("grill-with-docs", "a new feature: settle it before building", [["prototype", "answer it with throwaway code first"], ["implement", "build it here, test-first"], ["grill-me", "the same interview, without touching the docs"]]) : null;
  };
  readonly flows = new Map<string, Flow>();
  readonly sets = new Map<string, PartSet>();
  readonly councils = new Map<string, Council>();
  readonly goals = new Map<string, Goal>();
  readonly plans = new Map<string, ChatPlan>();
  readonly lists = new Map<string, Task[]>();
  readonly spins = new Map<string, SpinCard[]>();
  readonly offers: Map<string, Pick<Offer, "kind" | "title" | "detail" | "rounds" | "prompt"> & { turn?: string }>;
  readonly packs: Set<string>;
  readonly git: Record<string, string>;
  private readonly inner: MockDesktop["handle"];
  private readonly clock: Clock;
  private readonly soon: { sub: string; act: () => void }[] = [];
  private from: Parameters<MockDesktop["handle"]>[0] = { deviceId: "", route: "lan" };
  private made = 100;

  constructor(desktop: MockDesktop, spec: FlowsSpec, clock: Clock) {
    this.desktop = desktop; this.clock = clock;
    const copy = <V>(o: Record<string, V> | undefined): [string, V][] => Object.entries(JSON.parse(JSON.stringify(o ?? {})) as Record<string, V>);
    for (const [id, f] of copy(spec.flows)) this.flows.set(id, this.flow(f.path, f));
    for (const [id, x] of copy(spec.sets)) this.sets.set(id, x);
    for (const [id, x] of copy(spec.councils)) this.councils.set(id, { ...idle(), ...x });
    for (const [id, x] of copy(spec.goals)) this.goals.set(id, x);
    for (const [id, x] of copy(spec.plans)) this.plans.set(id, x);
    for (const [id, x] of copy(spec.lists)) this.lists.set(id, x);
    for (const [id, x] of copy(spec.spins)) this.spins.set(id, x);
    this.offers = new Map(copy(spec.offers));
    this.packs = new Set(spec.packs ?? []); this.git = { ...spec.git };
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => this.handle(from, method, path, sent);
  }
  private now(): number { return this.clock.now() / 1000; }
  private flow(path: string, more: Partial<Flow> = {}): Flow {
    const stations = STATIONS[path] ?? [[path, path, "auto"]];
    return { path, by: "you", why: "", at: this.now(), end: null, skill: null, done: [], skipped: [], next: null, auto: true, branch: null, base: null, bold: false, stations, ...more };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  /** A race: `act` happens right before the next request for this route is answered. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }
  task(project: string, id: string): Task | undefined { return this.lists.get(project)?.find((t) => t.id === id); }
  /** The same flow picked anew there: a replacement that looks alike. */
  replaceFlow(chat: string): void { const f = this.flows.get(chat)!; this.flows.set(chat, { ...f, at: f.at + 1 }); }
  busy(chat: string): boolean { return this.desktop.turnsOf(chat).at(-1)?.status === "running"; }

  // ── The routes ─────────────────────────────────────────────────────────────

  private handle(from: Parameters<MockDesktop["handle"]>[0], method: string, path: string, sent: unknown): Reply {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Record<string, unknown>;
    this.from = from;
    const i = this.soon.findIndex((x) => x.sub === sub);
    if (i >= 0) this.soon.splice(i, 1)[0]!.act();
    if (method === "POST" && sub === "run" && (body.flow || body.bold)) return this.run(from, path, body);
    const got = this.inner(from, method, path, sent);
    if (got.status === 200 && method === "GET" && /^sessions\/[^/]+$/.test(sub)) return this.withOffer(sub.split("/")[1]!, got);
    // The profiles' or the reports' mock has the brief when it stands there too, and knows no goal.
    if (got.status === 200 && method === "GET" && sub === "session/brief") { const b = got.body as { session: { id: string } }; return ok({ session: { ...b.session, goal: this.goals.get(b.session.id) ?? null } }); }
    // A desktop may have contract/mock's own starts too. The flows kept here are the whole of them, so they answer.
    if (got.status !== 501 && !(got.status === 200 && sub === "flow")) return got;
    const shape = sub.replace(/^council\/(?!settings$).+$/, "council/<id>").replace(/^sessions\/[^/]+\//, "sessions/<id>/");
    if (!FLOW_ROUTES.some((r) => r.method === method && r.path === shape)) return got;
    const level = this.desktop.device!.level;
    if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
    if (this.desktop.lacks.has(sub.split("/")[0]!)) return no(404, "No such route.");
    const q = (k: string) => decodeURIComponent(new RegExp(`(?:^|&)${k}=([^&]*)`).exec(search)?.[1] ?? "");
    if (sub === "experimental") return ok({ enabled: this.desktop.experimental, defaults: {} });
    if (sub === "git-level") return ok({ level: this.git[q("session")] ?? "ask", source: this.git[q("session")] ? "chat" : "default", levels: ["off", "ask", "commit", "push"] });
    if (sub === "flows") return method === "GET" ? ok(this.settings) : this.setting(body);
    if (sub === "tickets/decline") return this.decline(body);
    if (sub === "route") return ok({ route: this.settings.on ? this.route(String(body.text ?? "")) : null });
    const id = shape.includes("<id>") ? sub.split("/")[1]! : q("session") || String(body.session ?? body.session_id ?? ""), chat = this.chat(id);
    if (sub.startsWith("worklist") || sub.startsWith("spinoffs")) if (!this.desktop.experimental) return OFF;
    if (!chat) return no(404, "not found");
    if (sub === "session/brief") return ok({ session: { ...chat, node: chat.node ?? "", worktree: null, goal: this.goals.get(id) ?? null } });
    if (sub === "flow") { this.settle(id); return ok({ flow: this.flows.get(id) ?? null, past: [], set: this.sets.get(id) ?? null, pack: this.packs.has(id) }); }
    if (sub.startsWith("flow/")) return this.steps(id, sub.slice(5), body);
    if (shape === "council/<id>") return method === "GET" ? ok(this.councils.get(id) ?? idle()) : this.council(id, String(body.action), String(body.key ?? ""));
    if (sub.endsWith("/goal") || sub.endsWith("/goal/act")) return this.goal(id, sub.endsWith("/act"), body);
    if (sub.startsWith("spinoffs")) return method === "GET" ? this.spinView(id, chat.project) : this.spin(id, chat.project, sub.slice(9), body);
    return method === "GET" ? this.list(chat.project, id) : this.work(id, chat.project, sub.slice(9), body);
  }
  private chat(id: string): Chat | null {
    const all = this.inner(this.from, "GET", "/node/api/sessions", undefined).body as { sessions?: Chat[] }, listed = all.sessions?.find((c) => c.id === id);
    if (listed) return listed;
    const one = this.inner(this.from, "GET", `/node/api/sessions/${id}?tail=1`, undefined);
    return one.status === 200 ? { agent: "claude", ...(one.body as { session: Chat }).session } : null;
  }
  private withOffer(id: string, got: Reply): Reply {
    const o = this.offers.get(id), page = got.body as { turns: { id: string }[]; events: { seq: number }[] };
    if (!o) return got;
    // Tied to the turn it was made in: a later one takes it away.
    o.turn ??= this.desktop.turnsOf(id).at(-1)?.id;
    if (!page.turns.some((t) => t.id === o.turn)) return got;
    const { turn, ...event } = o;
    return { ...got, body: { ...page, events: [...page.events, { type: "offer", ...event, turn_id: turn, seq: (page.events.at(-1)?.seq ?? 0) + 1, at: this.now() }] } };
  }
  private kick(id: string, by: string, prompt: string, body: Record<string, unknown> = {}): boolean {
    if (this.desktop.sendThere(id, prompt) === null) return false;
    this.started.push({ by, chat: id, mode: this.chat(id)?.permission_mode ?? null, body });
    return true;
  }
  private open(project: string, title: string, by: string): string {
    const made = this.inner(this.from, "POST", "/node/api/sessions", { project, title }), id = (made.body as { session: { id: string } }).session.id;
    this.kick(id, by, title);
    return id;
  }

  private run(from: Parameters<MockDesktop["handle"]>[0], path: string, body: Record<string, unknown>): Reply {
    const chat = this.chat(String(body.session_id)), f = this.settings.flows.find((x) => x.id === body.flow);
    if (chat && (!this.settings.on || !f)) return no(400, this.settings.on ? `no flow called ${String(body.flow)}` : "flows are off");
    if (chat && (!f!.on || !["you", "guess"].includes(String(body.by)))) return no(400, f!.on ? "say who picked the flow: you or guess" : "that flow is off");
    if (chat && (String(body.prompt).startsWith("/") || chat.agent !== "claude")) return no(400, "a flow can't start that way");
    if (chat && body.bold && body.flow !== "design") return no(400, "bold goes with design");
    const { flow, by, bold, ...rest } = body, got = this.inner(from, "POST", path, rest), b = got.body as { session_id?: string };
    if (got.status === 200 && b.session_id) {
      // paths.start_flow: off by now, or open already, the prompt stays as typed and nothing is recorded.
      const was = this.flows.get(b.session_id), same = was && was.path === flow && was.stations.some(([x]) => !was.done.includes(x)) ? was : null, turn = this.desktop.turnsOf(b.session_id).at(-1);
      if (this.offMidStart) this.settings.on = false;
      else if (same) same.bold ||= !!bold;
      else {
        const [st, skill] = STATIONS[String(flow)]?.[0] ?? [String(flow), null];
        this.flows.set(b.session_id, this.flow(String(flow), { by: String(by), bold: !!bold, at: Math.max(Math.floor(this.now()), (was?.at ?? 0) + 1), next: { station: st, turn_id: "", started: true } }));
        if (turn) turn.prompt = skill ? `/mattpocock-skills:${skill} ${turn.prompt}` : `No path for this message.\n\n${turn.prompt}`;
      }
      this.started.push({ by: "flow", chat: b.session_id, mode: String(body.permission_mode ?? chat?.permission_mode ?? ""), body });
    }
    return got;
  }
  /** Its turn has ended: the step is done, and the next one waits or starts. */
  private settle(id: string): void {
    const f = this.flows.get(id);
    if (!f?.next?.started || this.busy(id)) return;
    f.done.push(f.next.station);
    this.on(id, f);
  }
  private on(id: string, f: Flow): void {
    const to = f.stations.find(([x]) => !f.done.includes(x));
    f.next = to ? { station: to[0], turn_id: "", started: false } : null;
    if (!to) f.end = this.now(); else if (f.auto && to[2] === "auto" && !["build", "merge", "review"].includes(to[0])) this.go(id, f);
  }
  private go(id: string, f: Flow): void { if (f.next && !this.busy(id) && this.kick(id, "step", `/${f.next.station}`)) f.next.started = true; }
  private steps(id: string, sub: string, body: Record<string, unknown>): Reply {
    this.settle(id);
    const f = this.flows.get(id);
    if (sub === "auto") { if (f) { f.auto = !!body.on; if (f.auto && f.next && !f.next.started) this.go(id, f); } return ok({ ok: true }); }
    if (!f) return sub === "review" ? ok({ ok: false }) : no(404, "not found");
    if (sub === "review") {
      if (f.next?.station !== "review" || ["reviewing", "fixing"].includes(this.councils.get(id)?.status ?? "")) return ok({ ok: false });
      f.done.push("review"); this.on(id, f);
      return ok({ ok: true });
    }
    const to = String(body.to ?? ""), rest = f.stations.map(([x]) => x).filter((x) => !f.done.includes(x)), busy = this.busy(id);
    if (to && !rest.includes(to)) return no(400, `'${to}' isn't a step still to come`);
    const gone = rest.slice(busy ? 1 : 0, to ? rest.indexOf(to) : rest.length);
    f.done.push(...gone); f.skipped.push(...gone);
    if (to) f.next = { station: to, turn_id: "", started: false }; else if (!busy) { f.next = null; f.end = this.now(); }
    if (to && !busy) this.go(id, f);
    return ok({ ok: true, flow: f });
  }
  private setting(b: Record<string, unknown>): Reply {
    const f = this.settings.flows.find((x) => x.id === b.flow), v = !!b.value;
    if (b.flow !== undefined && !f) return no(400, "no such flow");
    if (!f) Object.assign(this.settings, { [String(b.key)]: v });
    else if (b.key === "step") { const s = f.steps.find((x) => x.step === b.step); if (!s || s.fixed) return no(400, "that step can't be switched"); s.on = v; } else Object.assign(f, { [String(b.key)]: v });
    return ok(this.settings);
  }

  /** "Not now", the only one a phone sends. 200 whatever it says, as the real one. */
  private decline(b: Record<string, unknown>): Reply {
    const t = [...this.sets.values()].find((x) => x.folder === b.folder), was = t?.status;
    if (!t) return no(404, "not a registered ticket set");
    if (was === "approve") t.status = "stopped";
    return ok({ text: was === "approve" ? "Stopped." : `${t.slug} is already ${was}` });
  }

  private council(id: string, act: string, key: string): Reply {
    const c = this.councils.get(id) ?? idle(), busy = ["reviewing", "fixing"].includes(c.status), f = c.to_fix.find((x) => x.id === key);
    this.councils.set(id, c);
    if (act === "run" || act === "more") {
      if (this.busy(id)) return no(409, "running");
      if (act === "run") { if (busy) return no(409, "busy"); if (!c.material) return no(409, "nothing"); Object.assign(c, { ...idle(), material: c.material, seats: c.seats, status: "reviewing", round: 1 }); return ok(c); }
    }
    if (act === "stop") { if (busy) { c.status = "stopped"; c.reason = "you stopped it"; } return ok(c); }
    if (act === "advice") { if (busy) return no(409, "busy"); c.advice_sent = true; this.kick(id, "council", "[council advice]"); return ok(c); }
    if (c.status !== "stopped" || (act !== "more" && !f)) return no(409, "action");
    if (act === "more") { c.max_rounds += 2; c.reason = ""; if (c.to_fix.length) { c.status = "fixing"; this.kick(id, "council", "[council] fix these"); } else { c.status = "reviewing"; c.round++; } }
    if (act === "side") { c.to_fix = c.to_fix.filter((x) => x !== f); c.answered.push({ ...f!, state: "dismissed" }); if (!c.to_fix.some((x) => x.blocking)) { c.status = "passed"; c.reason = ""; const fl = this.flows.get(id); if (fl?.next?.station === "review") { fl.done.push("review"); this.on(id, fl); } } }
    if (act === "fix") { c.max_rounds++; c.status = "fixing"; c.reason = ""; this.kick(id, "council", "[council] the user wants this fixed"); }
    return ok(c);
  }

  private goal(id: string, act: boolean, b: Record<string, unknown>): Reply {
    const g = this.goals.get(id), text = String(b.objective ?? "").trim();
    if (!act) {
      if (!text) { this.goals.delete(id); return ok({ ok: true, goal: null }); }
      this.goals.set(id, { objective: text, title: text.slice(0, 60), state: "active", iter: 0, since: this.now() });
      if (!this.busy(id)) this.kick(id, "goal", `Goal: ${text}`);
      return ok({ ok: true, goal: this.goals.get(id)! });
    }
    if (!g) return no(409, "no goal");
    if (b.action === "done") g.state = "complete";
    if (b.action === "edit" && text) { g.objective = text; g.title = text.slice(0, 60); }
    if (b.action === "keep") { g.state = "active"; delete g.note; if (!this.busy(id)) this.kick(id, "goal", `Goal: ${g.objective}`); }
    return ok({ ok: true, goal: g });
  }

  private view(project: string) {
    const items = this.lists.get(project) ?? [];
    for (const t of items) t.group = t.state === "blocked" ? "needs" : t.state === "todo" ? "next" : ["doing", "review"].includes(t.state) ? "building" : "done";
    return { items, project: project.split("/").pop()!, root: `/home/you/work${project}` };
  }
  private list(project: string, id: string): Reply { return ok({ ...this.view(project), plan: this.plans.get(id) ?? null }); }
  /** Each task whose Start was pressed and whose blockers are done. */
  private sync(project: string): void {
    const items = this.lists.get(project) ?? [];
    for (const t of items) if (t.armed && t.state === "todo" && t.depends_on.every((d) => items.find((x) => x.id === d)?.state === "done")) { delete t.armed; this.launch(project, t); }
  }
  private launch(project: string, t: Task): void {
    t.state = "doing"; t.session_id = this.open(project, t.title, "task"); t.branch = `${t.kind === "fix" ? "fix" : "feat"}/${t.id}`; t.now = "Starting";
    this.flows.set(t.session_id, this.flow(t.kind!, { next: { station: STATIONS[t.kind!]![0]![0], turn_id: "", started: true } }));
  }
  private fresh(items: Task[], title: string, detail: string, more: Partial<Task> = {}): Task { const t = task(`w${++this.made}`, title, { detail, ...more }); items.push(t); return t; }
  private work(id: string, project: string, sub: string, b: Record<string, unknown>): Reply {
    const items = this.lists.get(project) ?? [], find = (x: unknown) => items.find((t) => t.id === x), gone = (x: unknown) => no(400, `No item is called ${String(x)}.`);
    this.lists.set(project, items);
    if (sub.startsWith("plan/")) {
      const p = this.plans.get(id), act = sub.slice(5), s = p?.steps.find((x) => x.id === b.step);
      if (!p || (act !== "whole" && !s)) return no(400, "That step is gone. The agent may have rewritten its plan.");
      if (act === "task") return ok({ plan: p, task: this.fresh(items, s!.title, s!.detail ?? "").id });
      p.pending.push({ at: this.now(), step: String(b.step ?? ""), summary: act === "ask" ? `asked: ${String(b.text)}` : act === "whole" ? String(b.text) : act === "skip" ? "skip it" : "do it sooner" });
      this.kick(id, "plan", "About your plan");
      return ok({ plan: p });
    }
    if (sub === "add") for (const x of b.items as { title: string; detail?: string }[]) this.fresh(items, x.title, x.detail ?? "", { added_in: id });
    if (sub === "update") {
      for (const x of b.items as Partial<Task>[]) {
        const t = find(x.id);
        if (!t) return gone(x.id);
        if (x.state && x.state !== t.state && ["doing", "review"].includes(t.state)) return no(400, `${t.id} is ${t.state} in its session. Stop it there first.`);
        Object.assign(t, x);
      }
      this.sync(project);
    }
    if (sub === "remove") {
      const ids = b.ids as string[], miss = ids.find((x) => !find(x));
      if (miss) return gone(miss);
      this.lists.set(project, items.filter((t) => !ids.includes(t.id)).map((t) => ({ ...t, depends_on: t.depends_on.filter((d) => !ids.includes(d)) })));
    }
    if (sub === "reorder") { const first = (b.ids as string[]).flatMap((x) => find(x) ?? []); this.lists.set(project, [...first, ...items.filter((t) => !first.includes(t))]); }
    if (sub === "start") {
      const t = find(b.id);
      if (!t) return gone(b.id);
      if (t.state !== "todo" || t.session_id) return no(400, `${t.id} is ${t.state}: only a task not started yet starts.`);
      t.kind = b.kind as TaskKind;
      if (t.depends_on.some((d) => find(d)?.state !== "done")) t.armed = true; else this.launch(project, t);
    }
    if (sub.startsWith("refine/")) {
      const t = find(b.id);
      if (!t) return gone(b.id);
      const all = (t.refine ??= { messages: [] }).messages;
      if (sub === "refine/send") all.push({ role: "user", text: String(b.text) }, { role: "agent", text: "Here is how I would put it.", proposal: { title: `${t.title}, step by step`, detail: `${t.detail}\n\n${String(b.text)}`.trim() } });
      else { const m = all[Number(b.at)]; if (!m?.proposal) return no(400, "That suggestion is gone."); m.used = true; t.title = m.proposal.title; t.detail = m.proposal.detail; }
    }
    return ok(this.view(project));
  }

  private spinView(id: string, project: string): Reply { return ok({ cards: this.spins.get(id) ?? [], here: project, own: "" }); }
  private spin(id: string, project: string, act: string, b: Record<string, unknown>): Reply {
    const card = this.spins.get(id)?.find((c) => c.id === b.card);
    if (!card) return no(400, "That card is gone.");
    if (act === "follow") card.follow = b.on !== false;
    else for (const p of b.rows as { n: number; project: string; flow: TaskKind }[]) {
      const r = card.rows.find((x) => x.n === p.n);
      if (!r || !["open", "failed"].includes(r.state)) return no(400, `Item ${p.n} has gone to its project already.`);
      const items = this.lists.get(p.project) ?? [], t = this.fresh(items, r.title, r.brief, { from: { session: id } }), before = card.rows.find((x) => x.n === r.after);
      this.lists.set(p.project, items);
      if (act === "park") r.state = "parked";
      else { t.kind = p.flow; if (before && !["done"].includes(before.live?.state ?? "")) { t.armed = true; r.state = "waiting"; } else { this.launch(p.project, t); r.state = "started"; r.session = t.session_id!; r.live = { state: "working", branch: t.branch!, line: "Reading the code", asks: "" }; } }
    }
    return this.spinView(id, project);
  }
}

const finding = (id: string, sev: Finding["sev"], title: string, why: string, blocking: boolean): Finding => ({ id, sev, file: id.split(":")[0]!, line: Number(id.split(":")[1]), title, why, by: ["Bugs"], state: "open", answer: "", round: 2, blocking });
const part = (title: string, status: string, blocked_by: string[] = []) => ({ title, status, blocked_by, branch: "", session_id: "" });
/** What Studio has going on. */
export const STUDIO: FlowsSpec = {
  flows: {
    [IDS.longChat]: { path: "build", why: "It touches every basket rule.", at: 1798180000, done: ["grill", "spec"], next: { station: "tickets", turn_id: "", started: false }, branch: "feat/basket-rules", base: "main" },
    [IDS.editorChat]: { path: "fix", by: "guess", at: 1798100000, done: ["diagnose"], next: { station: "review", turn_id: "", started: false }, branch: "fix/wind-arrow", base: "main" },
  },
  sets: { [IDS.longChat]: { slug: "basket-rules", folder: "/home/you/work/shop/.scratch/basket-rules", flow_at: 1798180000, status: "approve", feature_branch: "", merge_session: "",
    tickets: { "1": part("Rounding in one place", "queued"), "2": part("Stock rules", "queued"), "3": part("Discount rules", "queued", ["1"]), "4": part("Remove the old rules file", "queued", ["1", "2", "3"]) } } },
  councils: { [IDS.editorChat]: { status: "stopped", reason: "3 rounds are used up", round: 3, score: 8.1, rounds: [{ n: 1, score: 6.4, blocking: 3 }, { n: 2, score: 7.6, blocking: 2 }, { n: 3, score: 8.1, blocking: 2 }],
    to_fix: [finding("src/wind.ts:41", "must", "A calm day shows an arrow", "At 0 m/s the angle is NaN, and the arrow then points north.", true), finding("src/wind.ts:57", "should", "The turn isn't tested past 360°", "350° plus 20° gives 370°.", true)],
    fixed: [finding("src/wind.ts:12", "must", "Degrees read as radians", "", false)] } },
  goals: { [IDS.editorChat]: { objective: "The arrow is right for all 16 wind directions, with a test for each.", title: "The arrow is right for all 16 wind directions", state: "blocked", iter: 4, since: 1798100500, note: "Which way should it point on a calm day?" } },
  plans: { [IDS.longChat]: { pending: [], steps: [{ id: "s1", title: "List the rules", status: "completed" }, { id: "s2", title: "Give each rule its own file", status: "in_progress", detail: "One rule, one file, one test.", substeps: [{ title: "Discounts", status: "completed" }, { title: "Rounding", status: "pending" }] }, { id: "s3", title: "Delete the old file", status: "pending" }, { id: "s4", title: "Write down how to add a rule", status: "pending" }] } },
  lists: { "/shop": [
    task("w1", "Round prices once, at the end", { state: "doing", kind: "build", session_id: IDS.shortChat, branch: "feat/round-once", now: "Building", parts: [{ n: "1", title: "Totals", status: "done", session_id: "" }, { n: "2", title: "Receipts", status: "running", session_id: "" }, { n: "3", title: "Refunds", status: "queued", session_id: "" }] }),
    task("w2", "Show the discount on the receipt", { depends_on: ["w1"], armed: true, kind: "build" }),
    task("w3", "The basket forgets its coupon", { detail: "Add a coupon, reload the page: it is gone.", source: { kind: "issue", ref: "#118", url: "https://example.com/shop/issues/118" } }),
    task("w4", "Pick a font for the receipt", { depends_on: ["w2"], refine: { messages: [{ role: "user", text: "Which fonts do we have?" }, { role: "agent", text: "Two are in the project already.", options: ["Use the shop's own", "Use the narrow one"], proposal: { title: "Set the receipt in the shop's own font", detail: "Use the font the shop already loads, at 9 pt." } }] } }),
    task("w5", "Ask the bank for test cards", { state: "blocked", note: "Waits for their mail." }), task("w6", "Move to the new tax table", { state: "done" }),
  ] },
  spins: { [IDS.longChat]: [{ id: "c1", follow: true, rows: [
    row(1, "Old coupons are still accepted", { why: "Found while splitting the rules.", brief: "A coupon past its date gives the discount." }), row(2, "Say why a coupon is refused", { after: 1, flow: "build" }),
    row(3, "The weather box hides the basket", { project: "/labs/weather" }), row(4, "The bank's sample is out of date", { project: "", clone: "https://example.com/bank/sample" }) ] }] },
  offers: { [IDS.shortChat]: { kind: "code", title: "Review the sorting?", detail: "41 entries moved, and two authors share a name.", rounds: 3, prompt: "Run a review loop on what you changed, at most 3 rounds. Fix what is confirmed." } },
  packs: [IDS.shortChat], git: { [IDS.editorChat]: "commit" },
};

/** Gives every desktop of a world these. `specs` by desktop id. */
export function addFlows(world: MockWorld, specs: Record<string, FlowsSpec> = { [IDS.studio]: STUDIO }, clock: Clock = realClock): (nodeId: string) => MockFlows {
  const all = new Map([...world.desktops].map(([id, d]) => [id, new MockFlows(d, specs[id] ?? {}, clock)]));
  return (id) => { const m = all.get(id); if (!m) throw new Error(`no desktop ${id}`); return m; };
}
export function createFlowsWorld(o: MockWorldOptions & { paired?: DemoName[]; specs?: Record<string, FlowsSpec> } = {}): MockWorld & { flows: (nodeId: string) => MockFlows } {
  const world = createDemoWorld(o);
  return Object.assign(world, { flows: addFlows(world, o.specs, o.clock) });
}
