/**
 * Rivendell jobs for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addRivendellJobs(world)` stands in front of
 * each desktop's `handle`, so contract/mock stays as it is: who is let in, and every fault of
 * `world.lose`, are the mock desktop's own. rivendellJobs.check.ts holds its answers to
 * answers.json, which the real code wrote.
 *
 * Every name is invented, and nothing runs. A job here is a row and a chat; "At the desktop" moves
 * it along. There is no way in for a yes: `rivendell/queue` takes only a GET, and `asked` keeps
 * anything else that was tried.
 */
import type { Chat, StoredEvent } from "../../shared/node/index.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

export interface MockRow {
  instance_id: string; instance: string; key: string; kind: string; request_id: string; slug: string | null; label: string | null; link: string | null;
  created_at: number; status: "held" | "running"; step?: string | null; batch?: unknown; offered?: boolean; mode?: string | null; session_id?: string;
}
export type MockJob = Record<string, unknown>;
export interface JobsSpec {
  /** False: the plugin isn't installed there. */
  installed?: boolean;
  /** `ago` in seconds. */
  held?: { on: string; kind: string; request: string; label: string; ago: number; offered?: boolean; step?: string }[];
  /** Chats that ran one. `runs`: it is on the queue too. `asks`: its agent waits for a person. */
  chats?: { id: string; on: string; title: string; ago: number; job: MockJob; runs?: boolean; asks?: "question" | "permission"; works?: boolean; says?: string; /** What the desktop made of the prompt, when Rivendell sent no name. */ prompt?: string }[];
}
/** Connection id → its name. Two of them share one, as they can on a real desktop. */
export const LINKS = { "11111111": "team", "22222222": "studio", "33333333": "studio" } as const;
const nameOf = (id: string): string => (LINKS as Record<string, string>)[id] ?? id;
const chatId = (n: number): string => n.toString(16).padStart(32, "d");

export class MockRivendellJobs {
  readonly desktop: MockDesktop;
  installed: boolean;
  /** Everything but a GET that reached one of Rivendell's routes. Stays empty. */
  readonly asked: string[] = [];
  /** Sent as they are, after the real rows: what a newer desktop might say. */
  odd: unknown[] = [];
  /** It has just started, and answers with the list it had saved. */
  saved = false;
  private rows: MockRow[];
  private readonly busy = new Map<string, "question" | "permission" | "working">();
  private readonly clock: Clock;
  private readonly inner: MockDesktop["handle"];
  private readonly soon: { sub: string; act: () => void }[] = [];

  constructor(desktop: MockDesktop, spec: JobsSpec, clock: Clock) {
    this.desktop = desktop; this.clock = clock; this.installed = spec.installed ?? true;
    this.rows = (spec.held ?? []).map((h) => ({
      key: `${h.kind}:${h.request}`, kind: h.kind, request_id: h.request, slug: h.label, step: h.step ?? null, batch: null, created_at: this.now() - h.ago, offered: h.offered ?? false,
      label: h.label, link: "https://rivendell.example.com/batch", mode: null, status: "held", instance_id: h.on, instance: nameOf(h.on),
    }));
    for (const c of spec.chats ?? []) {
      this.file(c.id, c.on, c.title, c.ago, c.job, c.says, c.prompt);
      if (c.runs) this.track(c.id, c.on, c.job, c.title, c.ago);
      if (c.asks || c.works) this.busy.set(c.id, c.asks ?? "working");
    }
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => this.handle(from, method, path, sent);
  }
  private now(): number { return this.clock.now() / 1000; }
  private get chats(): Map<string, MockChat> { return this.desktop["chats"]; }
  private jobOf(id: string): MockJob { return (this.chats.get(id)!.chat as Chat & { job: MockJob }).job; }

  // ── At the desktop ─────────────────────────────────────────────────────────

  private file(id: string, on: string, title: string, ago: number, job: MockJob, says = "This is an invented answer.", prompt?: string): void {
    const at = this.now() - ago, turn = `${id.slice(0, 30)}aa`, ended = !!job.outcome;
    const chat = { id, title: prompt ?? title, project: this.desktop.spec.projects[0] ?? "/", origin: `rivendell:${nameOf(on)}`, created: at, updated: at, asked: at, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: "opus",
      permission_mode: "bypassPermissions", effort: null, overrides: [], job: { ...(prompt || job.kind === "news" ? {} : { title }), ...job, instance: on } } satisfies Chat & { job: MockJob };
    const events: StoredEvent[] = ended ? [{ type: "result", result: says, cost: 0, elapsed: 30, is_error: job.outcome === "failed", seq: 0, turn_id: turn, at }] : [];
    this.chats.set(id, { chat, turns: [{ id: turn, seq: 0, prompt: "An invented request from Rivendell.", status: ended ? "done" : "running", started: at, elapsed: ended ? 30 : null, cost: 0, sent_by: null, attachments: [] }], events });
  }
  private track(id: string, on: string, job: MockJob, label: string, ago = 0): void {
    this.rows.push({ instance_id: on, key: `${job.kind}:${job.request}`, kind: String(job.kind), request_id: String(job.request), slug: label, label, link: null, session_id: id, created_at: this.now() - ago, status: "running", instance: nameOf(on) });
  }
  /** Somebody there, or its turn, takes a waiting one. It is on no list until `begins`. */
  take(key: string): MockRow { const r = this.rows.find((x) => x.key === key && x.status === "held")!; this.rows = this.rows.filter((x) => x !== r); return r; }
  begins(r: MockRow, id: string, title: string): void {
    const job = { kind: r.kind, request: r.request_id };
    this.file(id, r.instance_id, title, 0, job);
    this.track(id, r.instance_id, job, title);
    this.busy.set(id, "working");
  }
  chatState(id: string, s: "question" | "permission" | "working" | null): void { if (s) this.busy.set(id, s); else this.busy.delete(id); }
  ends(id: string, outcome: "completed" | "failed" | "unreported", error?: string): void {
    this.rows = this.rows.filter((r) => r.session_id !== id);
    this.busy.delete(id);
    Object.assign(this.jobOf(id), { outcome, at: this.now(), ...(error ? { error } : {}) });
  }
  /** The same chat, filed under another connection or request. Its origin, a name, can stay the same. */
  refile(id: string, to: MockJob): void { Object.assign(this.jobOf(id), to); }
  removeChat(id: string): void { this.chats.delete(id); }
  /** The chat is another's now, as after a restored backup. */
  reuse(id: string): void { this.chats.get(id)!.chat.origin = "dashboard"; }
  /** A race: `act` happens right before the next request for this route is answered. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }

  // ── The routes ─────────────────────────────────────────────────────────────

  private handle(from: Parameters<MockDesktop["handle"]>[0], method: string, path: string, sent: unknown): Reply {
    const sub = path.split("?", 1)[0]!.replace("/node/api/", ""), i = this.soon.findIndex((s) => s.sub === sub);
    if (i >= 0) this.soon.splice(i, 1)[0]!.act();
    const got = this.inner(from, method, path, sent);
    if (sub.startsWith("rivendell")) {
      if (method !== "GET") this.asked.push(`${method} ${sub}`);
      if (got.status !== 501) return got;
      const level = this.desktop.device!.level;
      if (level !== "admin") return { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      if (!this.installed) return { status: 404, body: { error: "not installed" } };
      return method === "GET" && sub === "rivendell/queue" ? { status: 200, body: { queue: [...[...this.rows].sort((a, b) => a.created_at - b.created_at), ...this.odd] } } : got;
    }
    if (got.status !== 200) return got;
    const b = got.body as Record<string, any>;
    if (sub === "running") {
      const kinds = [...this.busy], asks = kinds.filter(([, k]) => k !== "working");
      return { status: 200, body: { ...b, awaiting: [...b.awaiting, ...asks.map(([session_id, kind]) => ({ session_id, kind }))],
        status: { ...b.status, ...Object.fromEntries(kinds.map(([id, k]) => [id, k === "working" ? { state: "working", kind: null, source: "bridge", label: "working…" } : { state: "awaiting", kind: k, source: "bridge", label: k === "question" ? "awaiting your answer" : "awaiting your approval" }])) } } };
    }
    if (sub === "sessions" && method === "GET") {
      // The common mock may cut a row down to the fields it knows.
      return { status: 200, body: { ...b, sessions: b.sessions.map((s: Chat) => { const c = this.chats.get(s.id)!.chat as Chat & { job?: MockJob }; return { ...s, job: c.job ?? null }; }), ...(this.saved ? { stale: true } : {}) } };
    }
    if (/^sessions\/[^/]+$/.test(sub) && method === "GET") return { status: 200, body: { ...b, session: { ...b.session, job: b.session.job ? JSON.stringify(b.session.job) : null } } };
    return got;
  }
}

/** Gives every desktop of a world Rivendell jobs. `clock`: the world's own, or its default. */
export function addRivendellJobs(world: MockWorld, specs: Record<string, JobsSpec> = {}, clock: Clock = realClock): ReadonlyMap<string, MockRivendellJobs> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockRivendellJobs(d, specs[id] ?? { installed: false }, clock)]));
}

export const JOBS = {
  question: chatId(1), works: chatId(2), checks: chatId(3), sent: chatId(4), person: chatId(5), failed: chatId(6), lost: chatId(7), open: chatId(8), outside: chatId(9), first: chatId(10), again: chatId(11), laptop: chatId(12),
} as const;
const T = "11111111", S = "22222222", S2 = "33333333", H = 3600;
/** Studio has one of each. Laptop lets this phone read chats only, so its queue stays shut. */
export function demoRivendellJobs(): Record<string, JobsSpec> {
  const pr = { repo: "sample/shop", html_url: "https://example.com/sample/shop/pull/81", url: "https://rivendell.example.com/x" };
  return {
    [IDS.studio]: {
      held: [
        { on: T, kind: "review", request: "q1", label: "sample/shop", ago: 900, offered: true },
        { on: T, kind: "impl", request: "q2", label: "sample/shop", ago: 600 },
        { on: S2, kind: "todolist", request: "q3", label: "Autumn campaign", ago: 120, step: "recommendations" },
      ],
      chats: [
        { id: JOBS.question, on: T, title: "Free delivery bar in the basket", ago: 1500, job: { kind: "impl", request: "r1", ...pr }, runs: true, asks: "question" },
        { id: JOBS.works, on: S2, title: "Autumn campaign · changelog", ago: 300, job: { kind: "changelog", request: "r2" }, runs: true, works: true },
        { id: JOBS.checks, on: S, title: "Round the totals per line", ago: 2400, job: { kind: "impl", request: "r3", ...pr }, runs: true },
        { id: JOBS.sent, on: T, title: "Show the stock on the product page", ago: 5 * H, job: { kind: "review", request: "r4", ...pr, number: 81, outcome: "completed" } },
        { id: JOBS.person, on: T, title: "Move the search to the header", ago: 7 * H, job: { kind: "impl", request: "r5", ...pr, outcome: "failed", error: "Needs you: the checks of https://example.com/sample/shop/pull/79 still fail after 2 fix rounds.\n\nnpm test: secret-looking line" } },
        { id: JOBS.failed, on: T, title: "Newspaper · Thu 24 Dec", ago: 20 * H, job: { kind: "news", request: "r6", date: "2026-12-24", outcome: "failed", error: "run timed out after 3600s" } },
        { id: JOBS.lost, on: S, title: "Winter plans · deck", ago: 26 * H, job: { kind: "deck", request: "r7", outcome: "unreported" } },
        { id: JOBS.open, on: S, title: "Walkthrough.mp4", ago: 30 * H, job: { kind: "video", request: "r8", step: "transcribe" } },
        { id: JOBS.outside, on: T, title: "Sample client", prompt: "A client wrote: call me on https://example.com/private", ago: 31 * H, job: { kind: "client-health", request: "r9", untrusted: true, outcome: "completed" } },
        { id: JOBS.first, on: T, title: "Tidy the checkout form", ago: 50 * H, job: { kind: "impl", request: "r10", ...pr, outcome: "failed", error: "/home/you/work/shop: token abc123 was refused" } },
        { id: JOBS.again, on: T, title: "Tidy the checkout form", ago: 48 * H, job: { kind: "impl", request: "r10", ...pr, outcome: "completed" } },
      ],
    },
    [IDS.laptop]: { held: [{ on: T, kind: "review", request: "q1", label: "sample/shop", ago: 60, offered: true }], chats: [{ id: JOBS.laptop, on: T, title: "Review the payment page", ago: 900, job: { kind: "review", request: "r1", ...pr, number: 12 } }] },
  };
}
/** `createDemoWorld` with Rivendell jobs. */
export function createRivendellJobsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): { world: MockWorld; jobs: ReadonlyMap<string, MockRivendellJobs> } {
  const world = createDemoWorld(o);
  return { world, jobs: addRivendellJobs(world, demoRivendellJobs(), o.clock) };
}
