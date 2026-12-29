/**
 * Automations, waits and what is sent where, for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addAutomations(world)` stands in front of
 * each desktop's `handle`, so contract/mock stays as it is: who is let in, and every fault of
 * `world.lose`, are the mock desktop's own. automations.check.ts holds these answers to
 * answers.json, which the real handlers wrote.
 *
 * Nothing runs by its schedule here, ever: a time that comes changes only what the list says is
 * next. Run now and a draft's test run start a turn of the mock's own agent, which only talks
 * (contract/mock/scripts.ts), and a check gives the answer it was told to give. `started` lists
 * every start with the folder it would have worked in, as the real desktop picks it: a chat whose
 * worktree is gone goes on in the main checkout.
 *
 * Checkouts are those of another mock when one lists them already, else the ones given here.
 */
import { slots } from "../../shared/automations/clock.ts";
import { AUTO_ROUTES, type Auto, type NoticeRow, type Parsed, type Prefs, type SaveBody, type Tested, type Trigger } from "../../shared/automations/wire.ts";
import type { Level } from "../../shared/node/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const BASE = "/home/you/work", DAY = 86400;
const LEVELS: Level[] = ["run", "work", "admin"];
const MODES = ["plan", "acceptEdits", "bypassPermissions"], KINDS = ["timer", "daily", "once", "path", "telegram"], MODELS = ["opus", "sonnet", "haiku", "fable"];
export interface MockTree { path: string; branch: string; is_main: boolean }
export interface MockWait { chat: string; on?: string; title: string; then?: string; checks?: number }
export interface AutomationsSpec {
  /** Minutes ahead of UTC. */
  offset?: number;
  /** Times in it are seconds from now, as `at` in runs: -3600 is an hour ago. */
  rows?: (Partial<Auto> & Pick<Auto, "id" | "name" | "prompt" | "project" | "trigger">)[];
  /** Project key → its checkouts, the main one first. */
  trees?: Record<string, MockTree[]>;
  /** Chat id → its folder, where that isn't the project's own. */
  cwds?: Record<string, string>;
  /** Chat id → another tree its agent was last seen in (`work_cwd`). */
  strays?: Record<string, string>;
  waits?: MockWait[];
  notices?: Omit<NoticeRow, "id" | "read">[];
  telegram?: boolean;
}
export const treeAt = (project: string, branch: string, main = false): MockTree =>
  ({ path: main ? `${BASE}${project}` : `${BASE}/.worktrees/${project.split("/").pop()}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}`, branch, is_main: main });

const ok = (body: object): Reply => ({ status: 200, body });
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const PREFS = (): Prefs => ({
  events: Object.fromEntries((["ask away 1", "rv_offer away 1", "account always 1", "done away 1", "failed away 1", "parked away 1", "resumed off 0", "started off 0", "rv_held away 0", "rv_done away 1",
    "rv_brief always 1", "rv_health off 0", "rv_failed away 1", "rv_link always 1", "team always 1", "pr away 1", "bridge off 1", "weekly always 0", "updates off 1", "tickets away 1"])
    .map((x) => x.split(" ") as [string, "off", string]).map(([k, tg, pop]) => [k, { pop: pop === "1", sound: "none", tg }])),
  quiet: { on: false, from: "22:00", to: "09:00", needs: true }, away_min: 5,
});

export class MockAutomations {
  readonly desktop: MockDesktop;
  /** Every agent that was started, and the folder it got. */
  readonly started: { by: string; prompt: string; mode: string; folder: string; chat: string }[] = [];
  /** Every check that was run. */
  readonly checked: Trigger[] = [];
  /** What the next checks answer. */
  verdict: Tested = { go: true, output: "2 new orders", why: "exit 0" };
  offset: number;
  prefs = PREFS();
  notices: NoticeRow[];
  waits: (MockWait & { since: number })[];
  private rows: Auto[];
  private readonly trees: Record<string, MockTree[]>;
  private readonly cwds: Map<string, string>;
  private readonly strays: Map<string, string>;
  private readonly jobs = new Map<string, string>();
  private readonly soon: { sub: string; act: () => void }[] = [];
  private readonly clock: Clock;
  private readonly inner: MockDesktop["handle"];
  private from: { deviceId: string; route: "lan" | "tailscale" | "cloudflare" } = { deviceId: "", route: "lan" };
  private made = 0;
  private telegram: boolean;

  constructor(desktop: MockDesktop, spec: AutomationsSpec, clock: Clock) {
    this.desktop = desktop; this.clock = clock;
    const now = this.now();
    this.offset = spec.offset ?? 60;
    this.trees = spec.trees ?? Object.fromEntries(desktop.spec.projects.map((p) => [p, [treeAt(p, "main", true)]]));
    this.cwds = new Map(Object.entries(spec.cwds ?? {}));
    this.strays = new Map(Object.entries(spec.strays ?? {}));
    this.waits = (spec.waits ?? []).map((w, i) => ({ ...w, since: now - 600 * (i + 1) }));
    this.telegram = spec.telegram ?? true;
    this.notices = (spec.notices ?? []).map((n, i) => ({ ...n, id: i + 1, at: now + n.at, read: false }));
    this.rows = (spec.rows ?? []).map((r) => ({
      mode: "acceptEdits", chat: "new", model: "", enabled: true, note: "", next_at: null, running: false, created: now - 30 * DAY,
      ...r, last_fire: now + (r.last_fire ?? -DAY / 2), last_check: now + (r.last_check ?? -600), runs: (r.runs ?? []).map((x) => ({ ...x, at: now + x.at })),
    }));
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => this.handle(from, method, path, sent);
  }
  private now(): number { return this.clock.now() / 1000; }

  // ── At the desktop ─────────────────────────────────────────────────────────

  row(id: string): Auto | undefined { return this.rows.find((a) => a.id === id); }
  /** Its owner changes one. */
  change(id: string, patch: Partial<Auto>): void { Object.assign(this.row(id)!, patch); }
  removeThere(id: string): void { this.rows = this.rows.filter((a) => a.id !== id); }
  removeTree(project: string, branch: string): void { this.trees[project] = (this.trees[project] ?? []).filter((t) => t.branch !== branch || t.is_main); }
  /** Its scheduler comes round to this one. Only a test asks for it: nothing here fires by a clock. */
  fireDue(id: string): void {
    const a = this.row(id);
    if (!this.from.deviceId) this.from = { ...this.from, deviceId: this.desktop.device?.id ?? "" };
    if (a?.enabled) { const run = this.start("schedule", a, a.chat === "same" ? a.session_id : undefined); if (run && a.chat === "same") a.session_id = run.chat; }
  }
  /** An agent of one chat waits for another one. */
  waitOn(chat: string, on: string, title: string, then = "go on"): void { this.waits = [...this.waits.filter((w) => w.chat !== chat), { chat, on, title, then, since: this.now() - 60 }]; }
  /** Someone moves a chat into another folder. */
  moveChat(chat: string, path: string): void { this.cwds.set(chat, path); }
  /** Someone's agent moves on into another tree. */
  strayTo(chat: string, path: string): void { this.strays.set(chat, path); }
  /** A race: `act` happens right before the next request for this route is answered. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }
  /** Restarted: it forgets which runs it was following, and their rows stay "running". */
  forgetRuns(): void { this.jobs.clear(); }

  // ── The routes ─────────────────────────────────────────────────────────────

  private handle(from: { deviceId: string; route: "lan" | "tailscale" | "cloudflare" }, method: string, path: string, sent: unknown): Reply {
    const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", ""), body = (sent ?? {}) as Record<string, unknown>;
    this.from = from;
    const got = this.inner(from, method, path, sent);
    // Bytes, such as a picture, are nothing this one adds to.
    if (got.bytes || (got.status !== 200 && got.status !== 501)) return got;
    const i = this.soon.findIndex((s) => s.sub === sub);
    if (i >= 0) { this.soon.splice(i, 1)[0]!.act(); return this.handle(from, method, path, sent); }
    // Chat management's mock answers the listing with its own few rows. A desktop has one list, and it is this one.
    if (got.status === 200 && !(method === "GET" && sub === "automations")) return ok(this.filled(sub, method, got.body as Record<string, unknown>));
    const shape = sub.replace(/^sessions\/[^/]+\/wait$/, "sessions/<id>/wait"), need = AUTO_ROUTES.find((r) => r.method === method && r.path === shape)?.level;
    if (!need) return got;
    const level = this.desktop.device!.level;
    if (LEVELS.indexOf(level) < LEVELS.indexOf(need)) return no(403, `this device's access (${level}) doesn't include that`);
    if (this.desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
    if (sub === "git/worktrees") {
      const project = decodeURIComponent(/(?:^|&)project=([^&]*)/.exec(search)?.[1] ?? "");
      return project in this.trees ? ok({ worktrees: this.trees[project]!.map((t) => ({ ...t, head: "0000000000", detached: !t.branch, rel: t.path.slice(BASE.length) })), merged: [] }) : no(400, "invalid project");
    }
    if (shape === "sessions/<id>/wait") return this.endWait(sub.split("/")[1]!, body);
    if (sub === "notices") return method === "GET" ? ok({ notices: this.notices, prefs: this.prefs, quiet: this.prefs.quiet.on, telegram: this.telegram }) : this.notice(body);
    if (!this.desktop.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
    return method === "GET" ? ok(this.listed()) : this.post(sub.slice("automations/".length), body);
  }
  /** What the common mock leaves out of its answers. */
  private filled(sub: string, method: string, b: Record<string, unknown>): Record<string, unknown> {
    const at = (s: { id: string; project: string; cwd?: string }) => ({ ...s, cwd: this.cwds.get(s.id) ?? s.cwd ?? BASE + s.project, ...(this.strays.has(s.id) ? { work_cwd: this.strays.get(s.id) } : {}) });
    if (method !== "GET") return b;
    if (sub === "projects") return { base: BASE, ...b };
    if (sub === "sessions") return { ...b, sessions: (b.sessions as never[]).map(at) };
    if (/^sessions\/[^/]+$/.test(sub)) return { ...b, session: at(b.session as never) };
    if (sub === "running") return { ...b, status: { ...Object.fromEntries(this.waits.map((w) => [w.chat, w.on
      ? { state: "waiting", kind: null, source: "bridge", label: `waiting on ${w.title}`, on: w.on, then: w.then ?? "", since: w.since }
      : { state: "waiting", source: "bridge", label: w.title, checks: Array.from({ length: w.checks ?? 0 }, () => ({})), since: w.since }])), ...(b.status as object) } };
    return b;
  }

  private times(t: Trigger, last: number | undefined, spent: string | undefined, from: number, to: number, limit: number): number[] {
    const out: number[] = [];
    if (t.kind === "timer") for (let at = Math.max((last ?? from) + t.every * 60, from); at <= to && out.length < limit; at += t.every * 60) out.push(at);
    if (t.kind === "daily") {
      for (let day = from - ((from + this.offset * 60) % DAY); day <= to && out.length < limit; day += DAY) {
        const wd = (new Date((day + this.offset * 60) * 1000).getUTCDay() + 6) % 7;
        if (!t.days?.length || t.days.includes(wd)) out.push(...slots(t).map((m) => day + m * 60).filter((x) => x > from && x <= to));
      }
    }
    if (t.kind === "once" && spent !== t.at) { const at = this.moment(t.at); if (at !== null && at > from && at <= to) out.push(at); }
    return out.slice(0, limit);
  }
  private moment(at: string): number | null { const ms = Date.parse(`${at}:00Z`); return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(at) && !Number.isNaN(ms) ? ms / 1000 - this.offset * 60 : null; }

  private shown(a: Auto): Auto {
    const now = this.now(), job = this.jobs.get(a.id), run = job ? this.inner(this.from, "GET", `/node/api/run/${job}`, undefined).body as { status: string; pending: unknown[]; result?: string | null } : null;
    if (run && run.status !== "running") {
      this.jobs.delete(a.id);
      const last = a.runs.at(-1);
      if (last) Object.assign(last, { status: run.status, ...(run.result ? { said: run.result.split("\n")[0] } : {}), tokens: 11800 });
    }
    const waiting = !!run?.pending?.length;
    if (waiting && a.runs.length) a.runs.at(-1)!.asked = true;
    const next = a.enabled ? this.times(a.trigger, a.last_check, a.spent, now, now + 8 * DAY, 1)[0] ?? null : null;
    return { ...a, next_at: next, running: this.jobs.has(a.id), waiting, upcoming: a.enabled ? this.times(a.trigger, a.last_check, a.spent, now, now + DAY, 48) : [] };
  }
  private listed() { return { automations: this.rows.map((a) => this.shown(a)), projects: this.desktop.spec.projects, modes: MODES, kinds: KINDS, models: MODELS, now: this.now() }; }

  private refused(b: Partial<SaveBody>, whole = true): string | null {
    const t = b.trigger;
    if (whole && !b.name?.trim()) return "Give it a name.";
    if (whole && !b.prompt?.trim()) return "Write what the agent should do.";
    if (!this.desktop.spec.projects.includes(b.project ?? "")) return "Pick a project.";
    if (!t || !KINDS.includes(t.kind)) return "Pick when it should run.";
    if (t.kind === "timer" && !(t.every >= 1 && t.every <= 10080)) return "A timer runs every 1 minute to 7 days.";
    if (t.kind === "timer" && t.check?.kind === "command" && !t.check.command) return "Write the command, or choose no check.";
    if (t.kind === "daily" && !(t.count >= 1 && t.count <= 48)) return "Run it 1 to 48 times a day.";
    if (t.kind === "once" && this.moment(t.at) === null) return `${t.at} isn't a date and time like 2030-12-31T09:00.`;
    if (t.kind === "path") { const out = t.paths.find((p) => p.startsWith("../..")); if (out) return `${out} is outside your projects folder.`; }
    if (t.kind === "telegram" && ["help", "start"].includes(t.command)) return `/${t.command} is already one of the bot's commands.`;
    return whole && b.model && !MODELS.includes(b.model) ? `${b.model} isn't a model it can run with.` : null;
  }

  private start(by: string, b: { name: string; prompt: string; project: string; mode: string }, chat?: string): { chat: string; job: string } | null {
    let id = chat && this.inner(this.from, "GET", `/node/api/sessions/${chat}`, undefined).status === 200 ? chat : undefined;
    if (!id) {
      const made = this.inner(this.from, "POST", "/node/api/sessions", { project: b.project, title: by === "script" ? `⏱ Script: ${b.name}` : `⏱ ${b.name}` });
      id = (made.body as { session: { id: string } }).session.id;
    }
    // Where the chat works and which checkouts there are is another mock's to say, when one does.
    const row = (this.inner(this.from, "GET", `/node/api/sessions/${id}`, undefined).body as { session?: { cwd?: string } }).session, trees = this.inner(this.from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(b.project)}`, undefined);
    const main = `${BASE}${b.project}`, cwd = this.cwds.get(id) ?? row?.cwd ?? main, all = trees.status === 200 ? (trees.body as { worktrees: MockTree[] }).worktrees : this.trees[b.project] ?? [];
    const got = this.inner(this.from, "POST", "/node/api/run", { session_id: id, project: b.project, prompt: b.prompt, pick_once: true, force: true });
    if (got.status !== 200) return null;
    this.started.push({ by, prompt: b.prompt, mode: b.mode, folder: all.some((t) => t.path === cwd) ? cwd : main, chat: id });
    return { chat: id, job: (got.body as { job_id: string }).job_id };
  }

  private post(op: string, b: Record<string, unknown>): Reply {
    const now = this.now(), id = String(b.id ?? ""), a = this.row(id);
    if (op === "preview") {
      const wrong = this.refused({ project: this.desktop.spec.projects[0], trigger: b.trigger as Trigger }, false);
      return wrong ? no(400, wrong) : ok({ next: this.times(b.trigger as Trigger, now, undefined, now, now + 400 * DAY, 3), now });
    }
    if (op === "save") return this.save(b as unknown as SaveBody, a);
    if (op === "test") { const wrong = this.refused(b, false); if (wrong) return no(400, wrong); this.checked.push(b.trigger as Trigger); return ok(this.verdict); }
    if (op === "try") {
      const wrong = this.refused(b);
      const run = wrong ? null : this.start("try", b as unknown as SaveBody);
      return run ? ok({ session_id: run.chat }) : no(400, wrong ?? "It couldn't start. Look at the note, or try again.");
    }
    if (op === "script") { const run = this.start("script", { name: String(b.description).slice(0, 40), prompt: String(b.description), project: String(b.project), mode: "acceptEdits" }); return run ? ok({ session_id: run.chat, path: b.path as string }) : no(400, "That chat couldn't start."); }
    if (op === "parse") return ok(this.parse(String(b.text ?? ""), String(b.project ?? "")));
    if (!a) return no(400, "No such automation.");
    if (op === "delete") { this.removeThere(id); this.jobs.delete(id); return ok(this.listed()); }
    if (op === "toggle") {
      a.enabled = b.on === true;
      this.jobs.delete(id);                 // AUTO-F7: it forgets a run under way
      if (a.enabled) {
        a.last_check = a.last_fire = now; a.note = "";
        if (a.trigger.kind === "once" && this.moment(a.trigger.at)! <= now) Object.assign(a, { enabled: false, spent: a.trigger.at, note: "Its time has gone by, so it stays off. Pick a later time to run it again." });
      }
      return ok(this.listed());
    }
    if (op !== "run") return no(404, "No such route.");
    this.shown(a);
    const run = this.jobs.has(id) ? null : this.start("run", a, a.chat === "same" ? a.session_id : undefined);
    if (!run) return no(400, "It's already running, or its chat is busy.");
    this.jobs.set(id, run.job);
    a.last_fire = now; a.note = "";
    if (a.chat === "same") a.session_id = run.chat;
    a.runs = [...a.runs.slice(-19), { at: now, why: "you pressed Run now", session_id: run.chat, status: "running" }];
    return ok({ session_id: run.chat, ...this.listed() });
  }
  private save(b: SaveBody, a: Auto | undefined): Reply {
    const wrong = this.refused(b), now = this.now();
    if (wrong) return no(400, wrong);
    const { days, ...rest } = b.trigger as Extract<Trigger, { kind: "daily" }>;
    const trigger = (b.trigger.kind === "daily" ? { ...rest, ...(days?.length && days.length < 7 ? { days } : {}) } : b.trigger) as Trigger;
    const same = !!a && JSON.stringify(a.trigger) === JSON.stringify(trigger);
    if (trigger.kind === "once" && !same && this.moment(trigger.at)! <= now) return no(400, "That time has already gone by. Pick a later one.");
    const clean = { name: b.name.trim(), prompt: b.prompt.trim(), project: b.project, mode: MODES.includes(b.mode) ? b.mode : "acceptEdits", chat: b.chat === "same" ? "same" as const : "new" as const, model: b.model ?? "", trigger };
    if (a) {
      if (a.spent && !same) { delete a.spent; a.note = ""; a.enabled = trigger.kind === "once"; }
      Object.assign(a, clean);
    } else {
      // An id it doesn't know is no reason to refuse: it makes a new one.
      a = { id: `${this.desktop.spec.id.slice(0, 4)}${(++this.made).toString(16).padStart(8, "0")}`, ...clean, enabled: b.enabled !== false, created: now, last_check: now, last_fire: now, runs: [], note: "", next_at: null, running: false };
      this.rows.push(a);
    }
    return ok({ automation: this.shown(a), ...this.listed() });
  }
  /** Two phrasings and no more. The real one reads many. */
  private parse(text: string, project: string): Parsed {
    const m = /^every (week)?day at (\d{1,2})(?::(\d\d))?,?\s*/i.exec(text), prompt = text.replace(m?.[0] ?? "", "").trim(), plan = /don't change/i.test(text), t = m && `${m[2]!.padStart(2, "0")}:${m[3] ?? "00"}`;
    const cap = prompt.charAt(0).toUpperCase() + prompt.slice(1);
    return { draft: { name: cap.split(/[.,]/)[0]!.slice(0, 60), prompt: cap, project, mode: plan ? "plan" : "acceptEdits", chat: "new", model: "", trigger: t ? { kind: "daily", count: 1, start: t, end: t, ...(m![1] ? { days: [0, 1, 2, 3, 4] } : {}) } : null },
      found: [...(t ? ["when"] : []), ...(plan ? ["mode"] : [])], by: "rules",
      unparsed: [...(t ? [] : ["It didn't say when to run. Try \"every weekday at 9\"."]), ...(project ? [] : ["It didn't name a project. Pick one."])] };
  }
  private endWait(chat: string, b: Record<string, unknown>): Reply {
    if (this.inner(this.from, "GET", `/node/api/sessions/${chat}`, undefined).status !== 200) return no(404, "not found");
    if (b.action !== "resume" && b.action !== "cancel") return no(400, "action is resume or cancel");
    const w = this.waits.find((x) => x.chat === chat && x.on);
    if (!w) return ok({ ok: false });
    this.waits = this.waits.filter((x) => x !== w);
    if (b.action === "resume") {
      const s = (this.inner(this.from, "GET", `/node/api/sessions/${chat}`, undefined).body as { session: { project: string } }).session;
      this.start("wait", { name: "", prompt: `You were waiting to: ${w.then}. Go ahead now.`, project: s.project, mode: "" }, chat);
    }
    return ok({ ok: true });
  }
  private notice(b: Record<string, unknown>): Reply {
    if (b.op === "read" && Array.isArray(b.ids)) {
      const hit = this.notices.filter((n) => !n.read && (b.ids as number[]).includes(n.id));
      for (const n of hit) n.read = true;
      return ok({ ok: true, n: hit.length });
    }
    if (b.op !== "prefs") return no(400, "op must be read (ids or all), prefs (patch), limit or unpark (session)");
    const p = b.patch as { events?: Record<string, Partial<Prefs["events"][string]>>; quiet?: Partial<Prefs["quiet"]> };
    for (const [g, v] of Object.entries(p.events ?? {})) {
      const cur = this.prefs.events[g];
      if (cur && typeof v.pop === "boolean") cur.pop = v.pop;
      if (cur && v.tg && ["off", "away", "always"].includes(v.tg)) cur.tg = v.tg;
    }
    if (typeof p.quiet?.on === "boolean") this.prefs.quiet.on = p.quiet.on;
    return ok({ prefs: this.prefs });
  }
}

/** Gives every desktop of a world automations. `clock`: the world's own, or its default. */
export function addAutomations(world: MockWorld, specs: Record<string, AutomationsSpec> = {}, clock: Clock = realClock): ReadonlyMap<string, MockAutomations> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockAutomations(d, specs[id] ?? {}, clock)]));
}

const run = (at: number, session_id: string, more: Partial<Auto["runs"][number]> = {}): Auto["runs"][number] => ({ at, why: "its 09:00 run", session_id, status: "done", said: "Nothing waits on you.", tokens: 12400, ...more });
/**
 * Studio and Laptop both have "Morning look" in "/shop", under one id even, as after a copied state
 * folder: they must stay apart. Laptop is on another clock.
 */
export function demoAutomations(): Record<string, AutomationsSpec> {
  const main = treeAt("/shop", "main", true), wt = treeAt("/shop", "wt/checkout"), weekdays = [0, 1, 2, 3, 4];
  return {
    [IDS.studio]: {
      trees: { "/shop": [main, wt], "/notes": [treeAt("/notes", "main", true)], "/labs/weather": [treeAt("/labs/weather", "main", true)] },
      cwds: { [IDS.longChat]: wt.path, [IDS.editorChat]: `${BASE}/.worktrees/weather/wt-gone` },
      rows: [
        { id: "a00000000001", name: "Morning look", prompt: "Look at yesterday's commits and at anything waiting on me, and tell me what to start with. Don't change anything.", project: "/shop", mode: "plan",
          trigger: { kind: "daily", count: 1, start: "09:00", end: "18:00", days: weekdays },
          runs: [run(-3 * DAY, IDS.shortChat), run(-2 * DAY, IDS.shortChat, { status: "error", said: undefined, tokens: undefined }), run(-DAY, IDS.shortChat, { asked: true, said: "Two reviews are waiting." })] },
        { id: "a00000000002", name: "Test on every push", prompt: "approve: run the tests and fix what is red.", project: "/shop", mode: "bypassPermissions", model: "sonnet", trigger: { kind: "path", paths: ["src/", "tests/"] }, runs: [run(-7200, IDS.shortChat, { why: "3 file(s) changed", said: "All 212 tests pass." })] },
        { id: "a00000000003", name: "Watch the stock", prompt: "Say which products are nearly sold out.", project: "/shop", chat: "same", session_id: IDS.longChat, trigger: { kind: "timer", every: 120, check: { kind: "command", command: "scripts/new-orders --since 2h | grep -q ." } }, runs: [run(-5400, IDS.longChat, { why: "the timer's check said yes (exit 0)", said: "Three products are low." })] },
        { id: "a00000000004", name: "Wind report", prompt: "Write today's wind into notes/wind.md.", project: "/labs/weather", chat: "same", session_id: IDS.editorChat, enabled: false, trigger: { kind: "daily", count: 3, start: "08:00", end: "20:00" }, runs: [run(-9 * DAY, IDS.editorChat, { status: "running", said: undefined, tokens: undefined })] },
        { id: "a00000000005", name: "Reading list", prompt: "Sort new entries by author.", project: "/notes", enabled: false, spent: "2026-12-20T10:00", note: "It didn't run: it was due Dec 20 at 10:00, and that was over 12 hours ago, as this machine was asleep or the bridge was off. Run it now, or pick a later time.", trigger: { kind: "once", at: "2026-12-20T10:00" }, runs: [] },
      ],
      waits: [{ chat: IDS.longChat, on: IDS.shortChat, title: "Tidy the reading list", then: "merge the basket rules" }, { chat: IDS.shortChat, title: "Waiting for its checks", checks: 1 }],
      notices: [
        { at: -300, kind: "question", verb: "QUESTION", group: "ask", tier: "needs", title: "Split the basket rules", body: "What should an empty basket show?", meta: { session_id: IDS.longChat, project: "/shop" } },
        { at: -7200, kind: "done", verb: "DONE", group: "done", tier: "news", title: "⏱ Test on every push", body: "All 212 tests pass.", meta: { session_id: IDS.shortChat, project: "/shop" } },
        { at: -2 * DAY, kind: "failed", verb: "FAILED", group: "failed", tier: "news", title: "⏱ Morning look", body: "The agent stopped unexpectedly.", meta: { session_id: IDS.shortChat, project: "/shop" } },
      ],
    },
    [IDS.laptop]: { offset: -300, rows: [{ id: "a00000000001", name: "Morning look", prompt: "Look at the checkout branch.", project: "/shop", mode: "acceptEdits", trigger: { kind: "daily", count: 1, start: "09:00", end: "18:00" }, runs: [] }] },
    [IDS.tower]: { rows: [], telegram: false },
  };
}
/** `createDemoWorld` with automations. `everywhere`: Laptop lets this phone manage it too, with Experimental on. */
export function createAutomationsDemo(o: MockWorldOptions & { paired?: DemoName[]; everywhere?: boolean } = {}): { world: MockWorld; automations: ReadonlyMap<string, MockAutomations> } {
  const world = createDemoWorld(o), automations = addAutomations(world, demoAutomations(), o.clock);
  if (o.everywhere) { const l = world.desktop(IDS.laptop); if (l.device) l.setLevel("admin"); l.experimental = true; }
  return { world, automations };
}
