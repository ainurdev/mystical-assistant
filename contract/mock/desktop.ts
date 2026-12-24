/**
 * One pretend desktop: its chats, its turns, and the node port's rules in front of them.
 *
 * It answers the way bridge/node_peer.py and bridge/dashboard/server.py do at 89bc66d1,
 * in the same order: who asks, over which network, at what level, then whose chat it is.
 * contract.check.ts compares its levels with routes.json, and backend_check.py compares
 * that file with the real port. A route nobody modelled answers 501 and says so, so a
 * screen can't come to rely on something no desktop was asked about.
 *
 * Time comes from the clock alone. A turn's steps are due at fixed moments and are caught
 * up whenever somebody looks, so there is no timer to leak and a manual clock replays the
 * same run. What stands under "At the desktop" is what its owner would do there.
 */
import type { Transport } from "../../shared/node/link.ts";
import type { Feature } from "../../shared/node/proposed.ts";
import type { Card, Chat, Level, Network, QuestionAnswer, RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { Clock } from "./clock.ts";
import { stepsFor, type Step } from "./scripts.ts";

export interface Reply { status: number; body: unknown }
export interface Grant { network: Exclude<Network, "off">; level: Level; kind: "mine" | "guest" }
export interface MockChat { chat: Chat; turns: Turn[]; events: StoredEvent[] }
export interface DesktopSpec {
  id: string;
  name: string;
  /** Where it answers. `cloudflare` is a whole address, route token included. */
  addresses: { lan?: string; tailscale?: string; cloudflare?: string };
  /** "baseline" is 75978168: no network of its own per device, no Cloudflare. */
  build?: "per-device" | "baseline";
  /** Proposed changes it pretends to have. Leave out for the desktops that exist. */
  proposed?: Feature[];
  /** Another device keeps its node port open, so a removed phone still hears "unpaired". Default true. */
  portStaysOpen?: boolean;
  projects: string[];
  names?: Record<string, string>;
  chats: MockChat[];
}

interface Job {
  id: string; chat: MockChat; turn: Turn; status: "running" | "done" | "error"; exited: boolean; result: string | null;
  events: RunEvent[]; list: number;
  pending: { card: Card; allow: Step[]; deny: Step[] }[];
  steps: Step[];
  /** When the last step happened: the next is due `after` ms later. */
  from: number;
}

const LEVELS: Level[] = ["run", "work", "admin"];
export const covers = (network: Network, route: Transport): boolean =>
  network === route || (network === "both" && route !== "cloudflare");

const ROUTES: [method: string, path: RegExp, level: Level][] = [
  ["GET", /^(projects|run\/[0-9a-f]{8,64})$/, "run"],
  ["POST", /^(run|run\/[0-9a-f]{8,64}\/(respond|interrupt|steer)|sessions)$/, "run"],
  ["GET", /^sessions(\/[A-Za-z0-9_-]+)?$/, "work"],
  ["GET", /^running$/, "admin"],
];
/** The lowest level a modelled route needs, or null for one the mock doesn't have. */
export const levelFor = (method: string, sub: string): Level | null =>
  ROUTES.find(([m, rx]) => m === method && rx.test(sub))?.[2] ?? null;

const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class MockDesktop {
  readonly spec: DesktopSpec;
  /** This phone's record there, or null when it isn't paired. */
  device: { id: string; name: string; network: Network; level: Level; kind: "mine" | "guest" } | null = null;
  /** The open code. `reusable` is the demo's own: a real code pairs one device and lasts ten minutes. */
  invite: (Grant & { code: string; until: number; reusable: boolean }) | null = null;
  /** The two clocks are more than two minutes apart. */
  clockOff = false;
  private readonly clock: Clock;
  private readonly chats = new Map<string, MockChat>();
  private readonly jobs = new Map<string, Job>();
  private readonly keys = new Map<string, { content: string; answer: { job_id: string; session_id: string } }>();
  private made = 0;

  constructor(spec: DesktopSpec, clock: Clock) {
    this.spec = spec;
    this.clock = clock;
    for (const c of spec.chats) this.chats.set(c.chat.id, { chat: { ...c.chat }, turns: c.turns.map((t) => ({ ...t })), events: [...c.events] });
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  openCode(grant: Grant, code = "MCKA-BCDE-FGHJ-KLMN", reusable = false): string {
    if (grant.kind === "guest" && grant.level !== "run") throw new Error("a guest's device runs chats and nothing more");
    if (grant.network === "cloudflare" && (this.spec.build === "baseline" || !this.spec.addresses.cloudflare)) throw new Error("this desktop has no Cloudflare pairing");
    this.invite = { ...grant, code: code.replace(/-/g, ""), until: reusable ? Infinity : this.clock.now() + 600_000, reusable };
    return code;
  }
  setLevel(level: Level): void {
    if (this.device?.kind === "guest" && level !== "run") throw new Error("a guest's device runs chats and nothing more");
    if (this.device) this.device.level = level;
  }
  /** "off" shuts the phone out and stops no turn. */
  setNetwork(network: Network): void { if (this.device) this.device.network = network; }
  /** Turns in chats the phone made stop. One it sent in the owner's chat goes on. */
  removeDevice(): void {
    this.catchUp();
    const id = this.device?.id;
    this.device = null;
    for (const j of this.jobs.values()) if (id && j.chat.chat.origin === `node:${id}`) this.halt(j);
  }
  /**
   * Every job is lost, and a turn that ran reads as failed.
   * shortcut: none is carried on as a new turn, as a real desktop may do for its own
   * chats; add it when a screen shows a resumed turn.
   */
  restart(): void {
    this.catchUp();
    for (const j of this.jobs.values()) if (!j.exited) j.turn.status = "error";
    this.jobs.clear();
  }
  /** As a hub does after its own restart: the same job id, a new list. The events so far are in the chat only. */
  newList(jobId: string): void {
    this.catchUp();
    const j = this.jobs.get(jobId);
    if (j) { j.events = []; j.list++; }
  }
  /** Someone at the desktop answers the open card first. */
  answerThere(chatId: string, behavior: "allow" | "deny"): boolean {
    this.catchUp();
    const j = [...this.jobs.values()].find((x) => x.chat.chat.id === chatId && x.pending.length);
    return !!j && this.answer(j, j.pending[0]!.card.request_id, behavior, []);
  }
  /** Someone at the desktop sends a prompt. The turn's id, or null when the chat is busy or isn't there. */
  sendThere(chatId: string, prompt: string): string | null {
    const c = this.chats.get(chatId);
    return c ? this.start(c, prompt) : null;
  }
  turnsOf(chatId: string): readonly Turn[] {
    this.catchUp();
    return this.chats.get(chatId)?.turns ?? [];
  }

  // ── The node port ──────────────────────────────────────────────────────────

  /** Whether a connection over `route` gets an answer at all: somebody there has that network. */
  opensFor(route: Transport): boolean {
    if (route === "cloudflare") return this.device?.network === "cloudflare"; // the token is this pairing's own
    return (this.spec.portStaysOpen ?? true) || (!!this.device && covers(this.device.network, route)) || (!!this.invite && covers(this.invite.network, route));
  }

  handle(from: { deviceId: string; route: Transport }, method: string, path: string, sent: unknown): Reply {
    this.catchUp();
    const now = this.clock.now() / 1000;
    const body = (typeof sent === "object" && sent !== null ? sent : {}) as Record<string, unknown>;
    const d = this.device;
    if (!d || d.id !== from.deviceId) return no(401, "this device isn't paired with this machine", { why: "unpaired" });
    if (this.clockOff) return no(401, "the two machines' clocks are more than 2 minutes apart", { why: "clock", ...(this.spec.proposed ? { now } : {}) });
    if (!covers(d.network, from.route)) return no(401, "that machine lets this device in only over another network", { why: "network", network: d.network });

    const [bare = "", search = ""] = path.split("?", 2);
    const q = new Map(search.split("&").filter(Boolean).map((p) => {
      const [k = "", v = ""] = p.split("=");
      return [k, decodeURIComponent(v)] as const;
    }));
    if (bare === "/node/info" && method === "GET") return { status: 200, body: this.info(d) };
    if (!bare.startsWith("/node/api/")) return no(404, "not found");
    const sub = bare.slice("/node/api/".length);
    if (this.has("run_key") && method === "GET" && sub.startsWith("run-key/")) {
      const k = this.keys.get(sub.slice("run-key/".length));
      return { status: 200, body: k ? { found: true, ...k.answer } : { found: false } };
    }
    const need = levelFor(method, sub);
    if (!need) return no(501, `the mock doesn't model ${method} ${sub}`);
    if (LEVELS.indexOf(d.level) < LEVELS.indexOf(need)) return no(403, `this device's access (${d.level}) doesn't include that`);

    const [head, id, verb] = sub.split("/");
    if (sub === "projects") return { status: 200, body: { projects: this.spec.projects, names: this.spec.names ?? {}, hidden: [], remotes: {} } };
    if (sub === "running") return { status: 200, body: this.running() };
    if (head === "sessions") {
      if (method === "POST") {
        const project = String(body.project ?? "");
        if (!this.spec.projects.includes(project)) return no(404, "no such project on this machine");
        const chat: Chat = { id: this.id(), title: String(body.title ?? "") || null, project, origin: `node:${d.id}`, created: now, updated: now, asked: null, archived: 0, agent: "claude" };
        this.chats.set(chat.id, { chat, turns: [], events: [] });
        return { status: 200, body: { session: chat } };
      }
      if (!id) {
        const rows = [...this.chats.values()].map((c) => c.chat).filter((c) => !c.archived && (!q.has("project") || c.project === q.get("project")));
        return { status: 200, body: { sessions: rows.sort((a, b) => b.updated - a.updated) } };
      }
      const c = this.chats.get(id);
      return c ? { status: 200, body: { ...page(c, num(q.get("cursor")) ?? 0, num(q.get("tail")), num(q.get("before"))), now } } : no(404, "not found");
    }
    if (sub === "run") return this.run(this.chats.get(String(body.session_id ?? "")), body);
    const j = this.jobs.get(id ?? "");
    if (!j || !this.owns(j.chat)) return no(404, "not found");
    const at = num(verb ? body.cursor : q.get("cursor")) ?? 0;
    if (!verb) return { status: 200, body: this.snapshot(j, at) };
    if (verb === "respond") {
      const rid = String(body.request_id ?? "").trim();
      if (!rid) return no(400, "missing request_id");
      // The real route's own rule: only the exact word denies.
      const behavior = body.behavior === "deny" ? "deny" : "allow";
      if (!this.answer(j, rid, behavior, (body.answers ?? []) as QuestionAnswer[])) return no(409, "no such pending request");
      return { status: 200, body: { ...this.snapshot(j, at), noted: behavior === "deny" && !!String(body.message ?? "").trim() } };
    }
    if (j.status !== "running") return no(409, verb === "steer" ? "nothing running" : "not running");
    if (verb === "steer") {
      const text = String(body.text ?? "").trim();
      if (!text) return no(400, "empty prompt");
      this.emit(j, { type: "steer", text, images: [] }, now);
    } else {
      // Asked to stop, not stopped: the process ends a moment later.
      j.steps = [{ after: 400, emit: { type: "stopped" } }, { after: 0, end: "done" }];
      j.pending = [];
      j.from = this.clock.now();
    }
    return { status: 200, body: this.snapshot(j, at) };
  }

  /** C6: whether a read that may wait has something to say. */
  hasNews(path: string): boolean {
    const m = /^\/node\/api\/run\/([0-9a-f]+)\?(.*)$/.exec(path);
    if (!m || !this.has("run_wait")) return true;
    this.catchUp();
    const j = this.jobs.get(m[1]!);
    const cursor = Number(/(?:^|&)cursor=(\d+)/.exec(m[2]!)?.[1] ?? 0);
    const list = /(?:^|&)list=([^&]*)/.exec(m[2]!)?.[1];
    return !j || j.exited || j.events.length !== cursor || (list !== undefined && list !== mark(j));
  }

  private has(f: Feature): boolean { return !!this.spec.proposed?.includes(f); }
  private id(): string { return this.spec.id.slice(0, 8) + (++this.made).toString(16).padStart(24, "0"); }

  /** server.py _via_owns: the phone's own chats, and at admin the desktop's, but never a copy of a third machine's. */
  private owns(c: MockChat | undefined): c is MockChat {
    const d = this.device;
    if (!c || !d) return false;
    return c.chat.origin === `node:${d.id}` || (d.kind === "mine" && d.level === "admin" && !(c.chat.origin ?? "").startsWith("mirror:"));
  }

  private info(d: NonNullable<MockDesktop["device"]>): object {
    const a = this.spec.addresses;
    const seen = (["lan", "tailscale"] as const).filter((k) => a[k] && (d.kind !== "guest" || covers(d.network, k)));
    return {
      id: this.spec.id, name: this.spec.name, level: d.level,
      ...(this.spec.build === "baseline" ? {} : { network: d.network, addresses: Object.fromEntries(seen.map((k) => [k, a[k]])) }),
      ...(this.spec.proposed ? { protocol: 1, protocol_min: 1, version: "mock", features: this.spec.proposed, ...(this.has("run_key") ? { run_key_ttl_s: 86400 } : {}) } : {}),
    };
  }

  private run(c: MockChat | undefined, body: Record<string, unknown>): Reply {
    if (!this.owns(c)) return no(403, "run in a session this device made here");
    const prompt = String(body.prompt ?? "").trim();
    if (!prompt && !(body.images as unknown[] | undefined)?.length) return no(400, "empty prompt");
    const key = this.has("run_key") && body.key ? String(body.key) : null;
    const content = JSON.stringify([c.chat.id, prompt, body.images ?? []]);
    const had = key ? this.keys.get(key) : undefined;
    if (had) return had.content === content ? { status: 200, body: had.answer } : no(409, "that key was used for another prompt", { why: "key_reused" });
    // A desktop asks a model whether a long prompt fits a chat that has turns. Here the word "held" stands for "no".
    if (/^held\b/i.test(prompt) && body.force !== true && c.turns.length) {
      return { status: 200, body: { suggest_new: true, reason: "This looks like a different subject.", suggested_title: "Something else" } };
    }
    const jobId = this.start(c, prompt);
    if (!jobId) return no(409, "busy");
    const answer = { job_id: jobId, session_id: c.chat.id };
    if (key) this.keys.set(key, { content, answer });
    return { status: 200, body: answer };
  }

  private start(c: MockChat, prompt: string): string | null {
    this.catchUp();
    if ([...this.jobs.values()].some((j) => j.chat === c && !j.exited)) return null;
    const id = this.id(), now = this.clock.now();
    const turn: Turn = { id, seq: c.turns.length + 1, prompt, status: "running", started: now / 1000, elapsed: null, cost: null, sent_by: null };
    c.turns.push(turn);
    c.chat.updated = c.chat.asked = now / 1000;
    c.chat.title ??= prompt.slice(0, 60);
    this.jobs.set(id, { id, chat: c, turn, status: "running", exited: false, result: null, events: [], list: 1, pending: [], steps: stepsFor(prompt), from: now });
    return id;
  }

  private emit(j: Job, e: RunEvent, at: number): void {
    j.events.push(e);
    j.chat.events.push({ ...e, seq: (j.chat.events.at(-1)?.seq ?? 0) + 1, turn_id: j.id, at });
    j.chat.chat.updated = at;
    if (e.type === "result") j.result = String((e as { result?: unknown }).result ?? "");
  }

  private end(j: Job, status: "done" | "error", at: number): void {
    j.status = j.turn.status = status;
    j.turn.elapsed = Math.round(at - j.turn.started);
    j.pending = [];
    j.steps = [];
    j.exited = true;
  }

  private halt(j: Job): void {
    if (j.exited) return;
    const at = this.clock.now() / 1000;
    this.emit(j, { type: "stopped" }, at);
    this.end(j, "done", at);
  }

  private answer(j: Job, rid: string, behavior: "allow" | "deny", answers: QuestionAnswer[]): boolean {
    const p = j.pending.find((x) => x.card.request_id === rid);
    if (!p) return false;
    j.pending = j.pending.filter((x) => x !== p);
    const asked = p.card.kind === "question";
    this.emit(j, asked ? { type: "question_answered", request_id: rid, answers } : { type: "permission_resolved", request_id: rid, behavior }, this.clock.now() / 1000);
    j.steps = [...(asked || behavior === "allow" ? p.allow : p.deny), ...j.steps];
    j.from = this.clock.now();
    return true;
  }

  private catchUp(): void {
    const now = this.clock.now();
    for (const j of this.jobs.values()) {
      while (!j.exited && !j.pending.length && j.steps.length && j.from + j.steps[0]!.after <= now) {
        const s = j.steps.shift()!;
        j.from += s.after;
        const at = j.from / 1000;
        if ("emit" in s) this.emit(j, s.emit, at);
        else if ("end" in s) this.end(j, s.end, at);
        else {
          j.pending.push({ card: { ...s.ask, at }, allow: s.allow, deny: s.deny });
          const { kind, input: _input, ...shown } = s.ask;
          this.emit(j, { ...shown, type: kind }, at);
        }
      }
    }
  }

  private snapshot(j: Job, cursor: number): object {
    return {
      status: j.status, now: this.clock.now() / 1000, events: j.events.slice(cursor), next_cursor: j.events.length,
      pending: j.pending.map((p) => p.card), boot: j.events.length || j.exited ? null : "starting Claude", waiting: false, exited: j.exited,
      ...(j.status === "running" ? {} : { result: j.result, cost: 0, elapsed: j.turn.elapsed, session_id: "mock" }),
      ...(this.has("run_wait") ? { list: mark(j) } : {}),
    };
  }

  private running(): object {
    const live = [...this.jobs.values()].filter((j) => !j.exited);
    const doing = (j: Job) => {
      const kind = j.pending[0] ? (j.pending[0].card.kind === "question" ? "question" : "permission") : null;
      return { state: kind ? "awaiting" : "working", kind, label: kind === "question" ? "awaiting your answer" : kind ? "awaiting your approval" : "working…" };
    };
    return {
      external: [], bridge_running: live.map((j) => j.chat.chat.id),
      jobs: live.map((j) => ({ session_id: j.chat.chat.id, job_id: j.id, project: j.chat.chat.project, title: j.chat.chat.title, started: j.turn.started,
        activity: { ...doing(j), tools: j.events.filter((e) => e.type === "tool").length } })),
      awaiting: live.filter((j) => j.pending.length).map((j) => ({ session_id: j.chat.chat.id, kind: doing(j).kind })),
      status: Object.fromEntries(live.map((j) => [j.chat.chat.id, { ...doing(j), source: "bridge" }])),
    };
  }
}

const mark = (j: Job): string => `${j.id.slice(-6)}.${j.list}`;
function num(v: unknown): number | undefined {
  const n = Number(v);
  return v === undefined || v === "" || !Number.isInteger(n) ? undefined : n;
}

/** bridge/transcript_page.py: with `tail`, the last n turns that have events, and an outline of every turn. */
function page(c: MockChat, cursor: number, tail?: number, before?: number): object {
  const fresh = c.events.filter((e) => e.seq >= cursor);
  const next_cursor = fresh.length ? fresh.at(-1)!.seq + 1 : cursor;
  if (tail === undefined) return { session: c.chat, turns: c.turns, events: fresh, next_cursor };
  const considered = before === undefined ? fresh : fresh.filter((e) => e.seq < before);
  const keep = new Set([...new Set(considered.map((e) => e.turn_id))].slice(-tail));
  const events = considered.filter((e) => keep.has(e.turn_id));
  const has_older = events.length < considered.length;
  const own = new Map<string, StoredEvent[]>();
  for (const e of fresh) own.set(e.turn_id, [...(own.get(e.turn_id) ?? []), e]);
  const turns = c.turns.map((t) => {
    const es = own.get(t.id) ?? [];
    const last = es.filter((e) => e.type === "result").at(-1) as { result?: string } | undefined;
    return { ...t, sum: { answer: (last?.result ?? "").split("\n")[0]!.slice(0, 240), tools: es.filter((e) => e.type === "tool").length, ended: es.at(-1)?.at ?? null, marks: [] } };
  });
  return { session: c.chat, turns, events, next_cursor, has_older, oldest_seq: events[0]?.seq ?? null, tail_from: has_older ? events[0]?.turn_id ?? null : null };
}
