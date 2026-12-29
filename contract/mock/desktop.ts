/**
 * One pretend desktop: its chats, its turns, and the node port's rules in front of them.
 *
 * It answers the way bridge/node_peer.py and bridge/dashboard/server.py do at 89bc66d1,
 * in the same order: who asks, over which network, at what level, then whose chat it is.
 * contract.check.ts compares its levels with routes.json, and backend_check.py compares
 * that file with the real port. controls.check.ts holds its answers against answers.json,
 * which the real handlers wrote. A route nobody modelled answers 501 and says so, so a
 * screen can't come to rely on something no desktop was asked about.
 *
 * Time comes from the clock alone. A turn's steps are due at fixed moments and are caught
 * up whenever somebody looks, so there is no timer to leak and a manual clock replays the
 * same run. What stands under "At the desktop" is what its owner would do there.
 */
import { FILE_MAX_BYTES, FILE_MAX_COUNT } from "../../shared/node/attach.ts";
import { CLAUDE_EFFORTS, CLAUDE_MODES, type Option, type Profile } from "../../shared/node/controls.ts";
import type { Transport } from "../../shared/node/link.ts";
import type { Feature } from "../../shared/node/proposed.ts";
import type { Chat, Level, Network, QuestionAnswer, RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { Clock } from "./clock.ts";
import { MockQueue } from "./queue.ts";
import { stepsFor, type AskCard, type Step } from "./scripts.ts";
import type { FlowStarts } from "./starts.ts";
import { acrossChats, inChat } from "./search.ts";

/** `bytes`: not JSON but a file, as the attachment route sends. */
export interface Reply { status: number; body: unknown; bytes?: { contentType: string; base64: string } }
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
  /** The Experimental switch in its Settings: off on a real desktop until someone turns it on. */
  experimental?: boolean;
  profiles?: Profile[];
  /** Which of them a new chat in a project gets. */
  projectDefaults?: Record<string, string>;
  projects: string[];
  names?: Record<string, string>;
  chats: MockChat[];
}

interface Job {
  id: string; chat: MockChat; turn: Turn; status: "running" | "done" | "error"; exited: boolean; result: string | null;
  events: RunEvent[]; list: number;
  pending: { card: AskCard; allow: Step[]; deny: Step[] }[];
  steps: Step[];
  /** When the last step happened: the next is due `after` ms later. */
  from: number;
  /** When the agent answers a switch to Bypass, and whether it has taken one. */
  switchAt: number | null; bypass: boolean;
}

const LEVELS: Level[] = ["run", "work", "admin"];
export const covers = (network: Network, route: Transport): boolean =>
  network === route || (network === "both" && route !== "cloudflare");

const ROUTES: [method: string, path: RegExp, level: Level][] = [
  ["GET", /^(projects|run\/[0-9a-f]{8,64}|profiles|attachment)$/, "run"],
  ["POST", /^(run|run\/[0-9a-f]{8,64}\/(respond|interrupt|steer)|sessions|session\/settings)$/, "run"],
  ["GET", /^sessions(\/[A-Za-z0-9_-]+)?$/, "work"],
  ["GET", /^(running|queue|chats-search|chat-search|history|flow)$/, "admin"],
  ["POST", /^(queue\/[a-z-]+|session\/profile)$/, "admin"],
];
/** The lowest level a modelled route needs, or null for one the mock doesn't have. */
export const levelFor = (method: string, sub: string): Level | null =>
  ROUTES.find(([m, rx]) => m === method && rx.test(sub))?.[2] ?? null;

export const MODELS: Option[] = [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }, { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }];
const ALIASES = ["opus", "sonnet", "haiku", "fable"];
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", webm: "video/webm", mp4: "video/mp4", mov: "video/quicktime" };

const no = (status: number, error: string, more: object = {}): Reply => ({ status, body: { error, ...more } });

export class MockDesktop {
  readonly spec: DesktopSpec;
  /** This phone's record there, or null when it isn't paired. */
  device: { id: string; name: string; network: Network; level: Level; kind: "mine" | "guest" } | null = null;
  /** The open code. `reusable` is the demo's own: a real code pairs one device and lasts ten minutes. */
  invite: (Grant & { code: string; until: number; reusable: boolean }) | null = null;
  /** The two clocks are more than two minutes apart. */
  clockOff = false;
  /** Its Experimental switch. */
  experimental: boolean;
  /** Routes it doesn't have, by the start of their name: "queue", "chats-search". They answer 404, as an older desktop's would. */
  readonly lacks = new Set<string>();
  /** The running turn takes no message, as when it is just ending. */
  deaf = false;
  /** Chats an editor or a terminal there is at, as `running` says it: "live" is one that is open and wrote in the last 90 seconds. */
  readonly native = new Map<string, "working" | "live">();
  /** The mode a new chat starts in when no profile applies: its "New session mode" setting. */
  newChatMode = "bypassPermissions";
  /** What a chat runs in when neither it nor its profile says: MINIAPP_PERMISSION_MODE there. */
  fallbackMode = "auto";
  /** The agent takes no switch to Bypass, as a managed machine's doesn't. The pick is saved all the same. */
  refusesBypass = false;
  /** Its flows, as far as starting one goes. Null: not modelled, 501. contract/flows stands in front with all of them. */
  flows: FlowStarts | null = null;
  readonly queue: MockQueue;
  private readonly files = new Map<string, { folder: string; base64: string }>();
  private readonly clock: Clock;
  private readonly chats = new Map<string, MockChat>();
  private readonly jobs = new Map<string, Job>();
  private readonly keys = new Map<string, { content: string; answer: { job_id: string; session_id: string } }>();
  private made = 0;
  /** The moment being played: the clock's, or an earlier one while catching up. */
  private time = 0;

  constructor(spec: DesktopSpec, clock: Clock) {
    this.spec = spec;
    this.clock = clock;
    this.experimental = spec.experimental ?? false;
    this.queue = new MockQueue({
      now: () => this.time / 1000,
      newId: () => `q${(++this.made).toString(16).padStart(10, "0")}`,
      // shortcut: a queue for a chat that isn't here just waits. The real one puts the prompt in the project's latest chat.
      run: (sid, it) => { const c = this.chats.get(sid); return c ? this.start(c, it.text, it.images, it.sentBy) : null; },
      stop: (id) => { const j = this.jobs.get(id); if (j && !j.exited) this.askToStop(j); },
      steer: (sid, it) => {
        const j = this.live(sid);
        return !!j && this.steerInto(j, it.text, it.images, { ...(it.sentBy ? { sent_by: it.sentBy } : {}), said_at: it.created });
      },
    });
    // Several folders add chats to one desktop. One that took another's id would hide it.
    for (const c of spec.chats) if (this.chats.has(c.chat.id)) throw new Error(`two sample chats are called ${c.chat.id}`); else this.chats.set(c.chat.id, { chat: { ...c.chat }, turns: c.turns.map((t) => ({ ...t })), events: [...c.events] });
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
    this.queue.restarted();
  }
  /** Someone there holds a chat's queue, or lets it go on. */
  pauseQueue(chatId: string, paused: boolean): void { this.catchUp(); this.queue.pause(chatId, paused); }
  /** Someone there queues a prompt, or Mystical one for a Butler. Its id. */
  queueThere(chatId: string, text: string, automatic = false): string { this.catchUp(); return this.queue.add(chatId, text, [], automatic); }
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
    this.catchUp();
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
    if (this.lacks.has(head!)) return no(404, "not found");
    const controls = this.controls(method, sub, q, body);
    if (controls) return controls;
    if (sub === "projects") return { status: 200, body: { projects: this.spec.projects, names: this.spec.names ?? {}, hidden: [], remotes: {} } };
    if (sub === "running") return { status: 200, body: this.running() };
    if (head === "sessions") {
      if (method === "POST") {
        const project = String(body.project ?? "");
        if (!this.spec.projects.includes(project)) return no(404, "no such project on this machine");
        const pid = this.spec.projectDefaults?.[project] ?? null;
        const chat: Chat = { id: this.id(), title: String(body.title ?? "") || null, project, origin: `node:${d.id}`, created: now, updated: now, asked: null, archived: 0, agent: "claude",
          account: "", profile_id: pid, node: "", missing: false, branch: "", model: null, effort: null, overrides: [],
          // On a profile, that one's mode shows through. Else config.NEW_SESSION_PERMISSION_MODE, which its owner can change.
          permission_mode: pid ? null : this.newChatMode };
        this.chats.set(chat.id, { chat, turns: [], events: [] });
        return { status: 200, body: { session: this.brief(chat) } };
      }
      if (!id) {
        const rows = [...this.chats.values()].map((c) => c.chat).filter((c) => !c.archived && (!q.has("project") || c.project === q.get("project")));
        return { status: 200, body: { sessions: rows.sort((a, b) => b.updated - a.updated).map((c) => this.brief(c)) } };
      }
      const c = this.chats.get(id);
      return c ? { status: 200, body: { ...page(c, this.profile(c.chat.profile_id)?.agent ?? c.chat.agent, num(q.get("cursor")) ?? 0, num(q.get("tail")), num(q.get("before"))), now } } : no(404, "not found");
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
      const images = this.save(this.id(), body.images);
      if (!Array.isArray(images)) return images;
      if (!this.answer(j, rid, behavior, (body.answers ?? []) as QuestionAnswer[], images)) return no(409, "no such pending request");
      // "noted" for an allow with files too, which nobody gets to see: so the real one says.
      return { status: 200, body: { ...this.snapshot(j, at), noted: images.length > 0 || (behavior === "deny" && !!String(body.message ?? "").trim()) } };
    }
    if (j.status !== "running") return no(409, verb === "steer" ? "nothing running" : "not running");
    if (verb === "steer") {
      const text = String(body.text ?? "").trim();
      if (!text) return no(400, "empty prompt");
      const images = this.save(this.id(), body.images);
      if (!Array.isArray(images)) return images;
      if (!this.steerInto(j, text, images)) return no(409, "nothing running");
    } else {
      this.askToStop(j);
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
    // Before anything else is looked at: a prompt refused below has moved the chat to the profile.
    const refused = body.profile_id ? this.bind(c, String(body.profile_id).trim()) : null;
    if (refused) return refused;
    const prompt = String(body.prompt ?? "").trim();
    if (!prompt && !(body.images as unknown[] | undefined)?.length) return no(400, "empty prompt");
    if (Array.isArray(body.images) && body.images.length > FILE_MAX_COUNT) return no(413, `too many images (max ${FILE_MAX_COUNT})`);
    const starts = !!body.flow || body.bold === true, agent = this.brief(c.chat).agent ?? "claude";
    if (starts && !this.flows) return no(501, "this mock desktop has no flows: set `flows`");
    const wrong = this.badPick(c, body) ?? badStyle(body.style) ?? (starts ? this.flows!.refuse(body, prompt, agent) : null);
    if (wrong) return wrong;
    const key = this.has("run_key") && body.key ? String(body.key) : null;
    const content = JSON.stringify([c.chat.id, prompt, body.images ?? [], ...(starts ? [body.flow, body.bold === true] : [])]);
    const had = key ? this.keys.get(key) : undefined;
    if (had) return had.content === content ? { status: 200, body: had.answer } : no(409, "that key was used for another prompt", { why: "key_reused" });
    // A desktop asks a model whether a long prompt fits a chat that has turns. Here the word "held" stands for "no".
    if (/^held\b/i.test(prompt) && body.force !== true && c.turns.length) {
      return { status: 200, body: { suggest_new: true, reason: "This looks like a different subject.", suggested_title: "Something else" } };
    }
    const images = this.save(this.id(), body.images);
    if (!Array.isArray(images)) return images;
    const jobId = this.start(c, prompt, images);
    if (!jobId) return no(409, "busy");
    // The turn keeps the prompt with the flow's command in front. A busy chat started none.
    if (starts) c.turns.at(-1)!.prompt = this.flows!.start(c.chat.id, body, prompt, this.time / 1000);
    // Also the picks it didn't send, as the real one: they are cleared.
    if (body.pick_once !== true) for (const k of ["model", "permission_mode", "effort"] as const) this.savePick(c, k, body[k]);
    const answer = { job_id: jobId, session_id: c.chat.id };
    if (key) this.keys.set(key, { content, answer });
    return { status: 200, body: answer };
  }

  /** Asked to stop, not stopped: the process ends a moment later. */
  private askToStop(j: Job): void {
    j.steps = [{ after: 400, emit: { type: "stopped" } }, { after: 0, end: "done" }];
    j.pending = [];
    j.from = this.clock.now();
  }

  private profile(id: unknown): Profile | undefined { return this.spec.profiles?.find((p) => p.id === id); }
  /** profiles.brief: a chat as the lists give it, with what its next turn really runs in. MockChat keeps only what was set by hand. */
  private brief(c: Chat): Chat {
    const p = this.profile(c.profile_id);
    const agent = p?.agent ?? "claude";
    // A real list says both of every chat, null of an ordinary one.
    return { device: null, team: null, ...c, agent, account: p?.account ?? "", model: c.model || p?.model || null, effort: c.effort || p?.effort || null,
      permission_mode: c.permission_mode || p?.mode || (agent === "claude" ? this.fallbackMode : "auto"),
      overrides: p ? (["model", "permission_mode", "effort"] as const).filter((k) => c[k]) : [] };
  }
  /** profiles.bind without its Experimental part, a chat changing agents. The refusal, or null. */
  private bind(c: MockChat, pid: string): Reply | null {
    const p = this.profile(pid), was = this.brief(c.chat);
    if (pid && !p) return no(404, "no such profile");
    if (pid && pid === c.chat.profile_id) return null;
    const agent = p?.agent ?? "claude";
    if (agent !== was.agent && c.turns.length) return no(409, "This session already ran on another agent. Start a new session with that profile.");
    const keep = !p && was.agent === "claude";
    Object.assign(c.chat, { profile_id: p?.id ?? null, agent, model: keep ? was.model : null, permission_mode: keep ? was.permission_mode : null, effort: keep ? was.effort : null });
    return null;
  }

  private live(chatId: string): Job | undefined { return [...this.jobs.values()].find((j) => j.chat.chat.id === chatId && !j.exited); }

  private steerInto(j: Job, text: string, images: string[], more: object = {}): boolean {
    if (this.deaf || j.status !== "running") return false;
    this.emit(j, { type: "steer", text, images, ...more }, this.time / 1000);
    return true;
  }

  /** _save_images: what isn't a data URL is dropped without a word. The paths, or the refusal. */
  private save(folder: string, sent: unknown): string[] | Reply {
    const urls = Array.isArray(sent) ? sent : [];
    if (urls.length > FILE_MAX_COUNT) return no(413, `too many images (max ${FILE_MAX_COUNT})`);
    const paths: string[] = [];
    for (const [i, u] of urls.entries()) {
      const m = /^data:([^;,]*)((?:;[^,]*)?),(.*)$/s.exec(String(u));
      if (!m) continue;
      if (m[3]!.length * 0.75 - 2 > FILE_MAX_BYTES) return no(413, `attachment ${i + 1} exceeds ${FILE_MAX_BYTES / 1024 / 1024} MB`);
      const name = decodeURIComponent(/;name=([^;]*)/.exec(m[2]!)?.[1] ?? "").replace(/[^A-Za-z0-9._-]/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80);
      const path = `/home/you/work/.bridge_uploads/${folder}/${name ? `${i + 1}-${name}` : `shot${i + 1}.png`}`;
      this.files.set(path, { folder, base64: m[3]! });
      paths.push(path);
    }
    return paths;
  }

  /** The routes behind shared/node/controls.ts, or null for one that isn't among them. */
  private controls(method: string, sub: string, q: Map<string, string>, body: Record<string, unknown>): Reply | null {
    const ok = (b: unknown): Reply => ({ status: 200, body: b });
    const all = [...this.chats.values()];
    if (sub === "flow") {
      const sid = q.get("session") ?? "";
      return !this.flows ? no(501, "this mock desktop has no flows: set `flows`") : this.chats.has(sid) ? ok(this.flows.answer(sid)) : no(404, "not found");
    }
    if (sub === "queue") return ok(q.get("session") ? this.queue.snapshot(q.get("session")!) : { session_id: "", seq: 0, paused: false, items: [] });
    if (sub.startsWith("queue/")) {
      const op = sub.slice(6);
      if (op !== "enqueue") return this.queue.handle(op, String(body.session_id ?? "").trim(), body);
      if (!body.session_id) return no(400, "session required");
      if (!String(body.text ?? "").trim()) return no(400, "empty prompt");
      const images = this.save(this.id(), body.images);
      return Array.isArray(images) ? this.queue.handle(op, String(body.session_id), body, images) : images;
    }
    if (sub === "chats-search") return ok({ hits: acrossChats(all, (q.get("q") ?? "").slice(0, 200), Math.max(1, Math.min(40, num(q.get("limit")) || 12))) });
    if (sub === "chat-search") {
      if (!this.experimental) return no(409, "The experimental features are off. Turn them on in Settings.");
      const c = this.chats.get(q.get("session") ?? "");
      return c ? ok({ hits: inChat(c, q.get("q") ?? "") }) : no(404, "not found");
    }
    if (sub === "history") {
      const rows = all.filter((c) => !c.chat.archived || q.get("archived") === "1").map(({ chat, turns }) => ({ c: this.brief(chat), turns })).map(({ c, turns }) => ({
        id: c.id, title: c.title, project: c.project, origin: c.origin ?? null, created: c.created ?? 0, updated: c.updated, archived: c.archived, model: c.model ?? null,
        permission_mode: c.permission_mode ?? "auto", effort: c.effort ?? null, profile_id: c.profile_id ?? null, agent: c.agent ?? "claude", account: c.account ?? "", overrides: c.overrides ?? [],
        turn_count: turns.length, last_activity: turns.at(-1)?.started ?? c.updated }));
      return ok({ sessions: rows.sort((a, b) => b.last_activity - a.last_activity) });
    }
    if (sub === "profiles") return ok({ profiles: this.spec.profiles ?? [], default: null, project_defaults: this.spec.projectDefaults ?? {}, providers: [{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }] });
    if (sub === "attachment") {
      const f = this.files.get(q.get("path") ?? "");
      // Its folder names a turn, and so a chat. A steered file's names nothing, and no device gets it back.
      const c = f && all.find((x) => x.turns.some((t) => t.id === f.folder));
      const mime = MIME[/\.([a-z0-9]+)$/i.exec(q.get("path") ?? "")?.[1]?.toLowerCase() ?? ""];
      return f && mime && this.owns(c) ? { status: 200, body: null, bytes: { contentType: mime, base64: f.base64 } } : no(404, "not found");
    }
    if (sub === "session/profile") {
      const c = this.chats.get(String(body.session_id ?? "").trim());
      if (!c) return no(404, "not found");
      const pid = String(body.profile_id ?? "").trim();
      return this.bind(c, pid) ?? ok({ ok: true, profile_id: pid || null, session: this.brief(c.chat) });
    }
    if (method === "POST" && sub === "session/settings") {
      const c = this.chats.get(String(body.session_id ?? "").trim());
      return this.owns(c) ? this.settings(c, body) : no(404, "not found");
    }
    return null;
  }

  /** profiles.run_values, for Claude. Another agent's ids are its own. */
  private badPick(c: MockChat, body: Record<string, unknown>): Reply | null {
    const model = String(body.model ?? "").trim(), mode = String(body.permission_mode ?? "").trim();
    if ((this.profile(c.chat.profile_id)?.agent ?? "claude") !== "claude") return null;
    if (model && !MODELS.some((m) => m.id === model) && !ALIASES.includes(model) && !model.startsWith("claude-")) return no(400, "invalid model");
    return mode && !CLAUDE_MODES.some((m) => m.id === mode) ? no(400, "invalid permission_mode") : null;
  }
  /** profiles.save_pick: on a profile, nothing picked or what it says already means following it. Without one only a blank effort clears. */
  private savePick(c: MockChat, k: "model" | "permission_mode" | "effort", v: unknown): void {
    const p = this.profile(c.chat.profile_id);
    let value = String(v ?? "").trim();
    if (k === "effort" && !CLAUDE_EFFORTS.some((e) => e.id === value)) value = "";
    const own = p?.[({ model: "model", permission_mode: "mode", effort: "effort" } as const)[k]];
    if (p) c.chat[k] = !value || value === own ? null : value;
    else if (value || k === "effort") c.chat[k] = value || null;
  }

  /** save_run_settings. An effort nobody knows clears the one there was, and still answers 200. */
  private settings(c: MockChat, body: Record<string, unknown>): Reply {
    const wrong = this.badPick(c, body);
    if (wrong) return wrong;
    for (const k of ["model", "permission_mode", "effort"] as const) if (k in body) this.savePick(c, k, body[k]);
    const mode = String(body.permission_mode ?? "").trim();
    const j = this.live(c.chat.id);
    // Written to the agent, not switched: it answers a moment later (runner.control_answered).
    if (j && body.pick === "permission_mode" && mode === "bypassPermissions" && !this.refusesBypass) j.switchAt = this.clock.now() + 300;
    const b = this.brief(c.chat);
    return { status: 200, body: { ok: true, model: b.model, permission_mode: b.permission_mode, effort: b.effort, style: null, overrides: b.overrides } };
  }

  /** Files are saved under the id their turn gets, before it starts: a queued prompt's too (run_job_id). */
  private start(c: MockChat, prompt: string, images: string[] = [], sentBy: string | null = null): string | null {
    if (this.live(c.chat.id)) return null;
    const id = this.files.get(images[0] ?? "")?.folder ?? this.id();
    const now = this.time;
    this.adopt(c.chat);
    const turn: Turn = { id, seq: c.turns.length, prompt, status: "running", started: now / 1000, elapsed: null, cost: null, sent_by: sentBy, attachments: images };
    c.turns.push(turn);
    c.chat.updated = c.chat.asked = now / 1000;
    c.chat.title ??= prompt.slice(0, 60);
    this.jobs.set(id, { id, chat: c, turn, status: "running", exited: false, result: null, events: [], list: 1, pending: [], steps: stepsFor(prompt), from: now, switchAt: null, bypass: false });
    return id;
  }

  /**
   * runner.py _adopt_native at 89bc66d1: the first turn from here of a chat an editor or a terminal began.
   * A mode nobody picked becomes the desktop's own for new chats, stored on the chat, so it also stands over
   * the mode of the profile that comes along: its project's, where that is one of Claude's.
   */
  private adopt(c: Chat): void {
    if (c.origin !== "vscode" && c.origin !== "terminal") return;
    c.permission_mode ||= this.newChatMode;
    const own = this.profile(this.spec.projectDefaults?.[c.project]);
    if (!c.profile_id && (own?.agent ?? "") === "claude") c.profile_id = own!.id;
    c.origin = "bridge";
  }

  private emit(j: Job, e: RunEvent, at: number): void {
    j.events.push(e);
    j.chat.events.push({ ...e, seq: (j.chat.events.at(-1)?.seq ?? -1) + 1, turn_id: j.id, at });
    j.chat.chat.updated = at;
    if (e.type === "result") j.result = String((e as { result?: unknown }).result ?? "");
  }

  private end(j: Job, status: "done" | "error", at: number): void {
    j.status = j.turn.status = status;
    j.turn.elapsed = Math.round(at - j.turn.started);
    j.pending = [];
    j.steps = [];
    j.exited = true;
    this.queue.ended(j.chat.chat.id, j.id, status === "done", j.result, j.turn.elapsed);
  }

  private halt(j: Job): void {
    if (j.exited) return;
    const at = this.clock.now() / 1000;
    this.emit(j, { type: "stopped" }, at);
    this.end(j, "done", at);
  }

  private answer(j: Job, rid: string, behavior: "allow" | "deny", answers: QuestionAnswer[], images: string[] = []): boolean {
    const p = j.pending.find((x) => x.card.request_id === rid);
    if (!p) return false;
    j.pending = j.pending.filter((x) => x !== p);
    const asked = p.card.kind === "question";
    const shots = images.length && (asked || behavior === "deny") ? { images } : {};
    this.emit(j, asked ? { type: "question_answered", request_id: rid, answers, ...shots } : { type: "permission_resolved", request_id: rid, behavior, ...shots }, this.clock.now() / 1000);
    j.steps = [...(asked || behavior === "allow" ? p.allow : p.deny), ...j.steps];
    j.from = this.clock.now();
    return true;
  }

  private catchUp(): void {
    const now = this.clock.now();
    // A turn that ends starts the next queued one at that very moment, and the loop reaches it: new jobs join the map's end.
    for (const j of this.jobs.values()) {
      if (j.switchAt !== null && j.switchAt <= now) {
        j.switchAt = null;
        j.bypass = true;
        for (const p of j.pending.filter((x) => x.card.kind === "permission" && !x.card.matched_ask_rule)) this.answer(j, p.card.request_id, "allow", []);
      }
      while (!j.exited && !j.pending.length && j.steps.length && j.from + j.steps[0]!.after <= now) {
        const s = j.steps.shift()!;
        j.from += s.after;
        this.time = j.from;
        const at = j.from / 1000;
        if ("emit" in s) this.emit(j, s.emit, at);
        else if ("end" in s) this.end(j, s.end, at);
        else if (j.bypass && s.ask.kind === "permission" && !s.ask.matched_ask_rule) j.steps.unshift(...s.allow);
        else {
          j.pending.push({ card: s.ask.kind === "question" ? { ...s.ask, at } : s.ask, allow: s.allow, deny: s.deny });
          const { kind, input: _input, matched_ask_rule: _rule, tool_name, ...shown } = s.ask;
          this.emit(j, { ...shown, ...(tool_name && kind !== "question" ? { tool_name } : {}), type: kind }, at);
        }
      }
    }
    this.time = now;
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
      return { state: kind ? "awaiting" : "working", ...(kind ? { kind } : {}), label: kind === "question" ? "awaiting your answer" : kind ? "awaiting your approval" : "working…" };
    };
    return {
      external: [], bridge_running: live.map((j) => j.chat.chat.id),
      jobs: live.map((j) => ({ session_id: j.chat.chat.id, job_id: j.id, project: j.chat.chat.project, title: j.chat.chat.title, started: j.turn.started,
        activity: { ...doing(j), tools: j.events.filter((e) => e.type === "tool").length } })),
      awaiting: live.filter((j) => j.pending.length).map((j) => ({ session_id: j.chat.chat.id, kind: j.pending[0]!.card.kind === "question" ? "question" : "permission" })),
      status: Object.fromEntries([...[...this.native].map(([id, state]) => [id, { state, kind: null, source: "native", label: state === "live" ? "active" : "working…" }]),
        ...live.map((j) => [j.chat.chat.id, { kind: null, ...doing(j), source: "bridge" }])]),
    };
  }
}

/** outputstyles.clean, for text. */
function badStyle(v: unknown): Reply | null {
  const s = String(v ?? "").trim();
  return !s || /^[^\x00-\x1f\x7f]{1,64}$/u.test(s) ? null : no(400, `not a style name: '${s.slice(0, 80)}'`);
}
const mark = (j: Job): string => `${j.id.slice(-6)}.${j.list}`;
function num(v: unknown): number | undefined {
  const n = Number(v);
  return v === undefined || v === "" || !Number.isInteger(n) ? undefined : n;
}

/** bridge/transcript_page.py: with `tail`, the last n turns that have events, and an outline of every turn. */
function page(c: MockChat, agent: string | undefined, cursor: number, tail?: number, before?: number): object {
  // The stored row, not the list's: a screen that takes agent or mirror from here finds nothing on a real desktop either.
  const { agent: _a, mirror: _m, branch: _b, missing: _g, account: _c, overrides: _o, asked: _k, ...row } = c.chat;
  const session = { device: null, team: null, ...row, node: row.node || null };
  /** What ran a turn is on every row. */
  const ran = (t: Turn): Turn => ({ runtime: agent && agent !== "claude" ? `acp:${agent}` : null, ...t });
  const fresh = c.events.filter((e) => e.seq >= cursor);
  const next_cursor = fresh.length ? fresh.at(-1)!.seq + 1 : cursor;
  if (tail === undefined) return { session, turns: c.turns.map(ran), events: fresh, next_cursor };
  const considered = before === undefined ? fresh : fresh.filter((e) => e.seq < before);
  const keep = new Set([...new Set(considered.map((e) => e.turn_id))].slice(-tail));
  const events = considered.filter((e) => keep.has(e.turn_id));
  const has_older = events.length < considered.length;
  const own = new Map<string, StoredEvent[]>();
  for (const e of fresh) own.set(e.turn_id, [...(own.get(e.turn_id) ?? []), e]);
  const turns = c.turns.map((t) => {
    const es = own.get(t.id) ?? [];
    const last = es.filter((e) => e.type === "result").at(-1) as { result?: string } | undefined;
    return { ...ran(t), sum: { answer: (last?.result ?? "").split("\n")[0]!.slice(0, 240), tools: es.filter((e) => e.type === "tool").length, ended: es.at(-1)?.at ?? null, marks: [] } };
  });
  return { session, turns, events, next_cursor, has_older, oldest_seq: events[0]?.seq ?? null, tail_from: has_older ? events[0]?.turn_id ?? null : null };
}
