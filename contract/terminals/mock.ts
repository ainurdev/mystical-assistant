/**
 * Terminals for the mock desktops of contract/mock, and the live stream no native module has yet.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. No shell, no process, no socket: a pretend
 * terminal is text in memory that knows a few words (`WORDS`). Anything else gets "not found".
 *
 * `addTerminals(world)` stands in front of each desktop's `handle`, so contract/mock stays as it
 * is and who is let in stays its own. It answers as bridge/terminals.py and term_stream.py do at
 * 89bc66d1, traps included: a branch without a worktree opens in the main checkout with ok, a
 * refusal to open is a 200, a terminal that isn't yours is "no such terminal", and one that is
 * cut off because access changed gets no close code.
 *
 * git/worktrees comes from contract/projects' or contract/files' mock when that ran on the world
 * first, else from the places given here.
 */
import type { Level } from "../../shared/node/wire.ts";
import type { LinkCode, Transport } from "../../shared/node/link.ts";
import type { StreamEnd, StreamEvents, TerminalStream, TerminalStreams } from "../../shared/terminals/stream.ts";
import { CHANNEL, CLOSE, MAX_TERMINALS, REPLAY_BYTES, SIZE, TERMINALS_V, type CheckoutsWire, type TerminalWire } from "../../shared/terminals/wire.ts";
import { realClock, type Clock } from "../mock/clock.ts";
import { covers, type MockDesktop, type Reply } from "../mock/desktop.ts";
import { createDemoWorld, IDS, type DemoName } from "../mock/fixtures.ts";
import type { MockWorld, MockWorldOptions } from "../mock/world.ts";

const BASE = "/home/you/work", HOME = "/home/you";
export type MockCheckout = CheckoutsWire["worktrees"][number];
export const checkoutAt = (project: string, branch: string, main = false): MockCheckout => {
  const path = main ? `${BASE}${project}` : `${BASE}/.worktrees/${project.split("/").pop()}/${branch.replace(/[^A-Za-z0-9._-]+/g, "-")}`;
  return { path, branch, detached: !branch, is_main: main, rel: path.slice(BASE.length) };
};

/** What a pretend shell understands. */
export const WORDS = ["help", "ls", "colors", "long", "wide", "wait", "full", "ask", "tricks", "exit"] as const;
const ESC = "\x1b", CRLF = "\r\n";
const enc = (s: string): Uint8Array => {
  const out: number[] = [];
  for (const c of s) { const p = c.codePointAt(0)!; if (p < 128) out.push(p); else if (p < 2048) out.push(192 | (p >> 6), 128 | (p & 63)); else if (p < 65536) out.push(224 | (p >> 12), 128 | ((p >> 6) & 63), 128 | (p & 63)); else out.push(240 | (p >> 18), 128 | ((p >> 12) & 63), 128 | ((p >> 6) & 63), 128 | (p & 63)); }
  return Uint8Array.from(out);
};
/** Keys come as UTF-8; the pretend shell reads them a byte at a time, so only plain ones echo right. */
const dec = (b: Uint8Array): string => { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; };

interface Watcher { on: StreamEvents; replay: boolean; cut(end: StreamEnd | null): void }
export class MockTerminal {
  readonly wire: TerminalWire;
  /** "" is the desktop's own, else "node:<device>". */
  readonly owner: string;
  /** Every message of keys that arrived, in order: a repeated one would show here. */
  readonly keys: string[] = [];
  /** Every size it was told. */
  readonly sizes: { cols: number; rows: number }[] = [];
  readonly watchers = new Set<Watcher>();
  kept: number[] = [];
  started = false;
  private typed = "";
  private busy: "wait" | "full" | "ask" | null = null;
  constructor(wire: TerminalWire, owner: string) { this.wire = wire; this.owner = owner; }

  private get prompt(): string { return `${ESC}[36m${this.wire.where}${ESC}[0m $ `; }
  start(): void { if (!this.started) { this.started = true; this.print(this.prompt); } }
  /** Something there prints. */
  print(text: string): void {
    const b = enc(text);
    for (const x of b) this.kept.push(x);
    if (this.kept.length > REPLAY_BYTES) { this.kept = this.kept.slice(-REPLAY_BYTES); const nl = this.kept.indexOf(10); if (nl >= 0 && nl < 8192) this.kept = this.kept.slice(nl + 1); }
    for (const w of [...this.watchers]) w.on.output(b.slice());
  }
  take(bytes: Uint8Array): void {
    const text = dec(bytes);
    this.keys.push(text);
    if (this.busy === "full") { if (text === "q") { this.busy = null; this.wire.title = this.wire.shell; this.print(`${ESC}[?1l${ESC}[?1049l${this.prompt}`); } else this.print(`${ESC}[2;1H${ESC}[Kkey ${JSON.stringify(text)}`); return; }
    // As a password prompt does: nothing comes back, and nothing of it is said. Never type a real one.
    if (this.busy === "ask" && text !== "\x03") { if (text.endsWith("\r")) { this.busy = null; this.wire.title = this.wire.shell; this.print(`${CRLF}Taken, and not shown.${CRLF}${this.prompt}`); } return; }
    for (const c of text) {
      if (c === "\x03") { this.busy = null; this.wire.title = this.wire.shell; this.typed = ""; this.print(`^C${CRLF}${this.prompt}`); }
      else if (this.busy) continue;
      else if (c === "\r") { const w = this.typed.trim(); this.typed = ""; this.print(CRLF); this.run(w); if (!this.wire.alive) return; }
      else if (c === "\x7f") { if (this.typed) { this.typed = this.typed.slice(0, -1); this.print("\b \b"); } }
      else if (c === "\x04" && !this.typed) return this.end();
      else if (c >= " " || c === "\t") { this.typed += c; this.print(c); }
    }
  }
  /** The shell ends, by itself or killed. */
  end(): void {
    this.wire.alive = false;
    for (const w of [...this.watchers]) w.cut({ why: "closed", code: CLOSE.exited, reason: "exited" });
  }
  private run(word: string): void {
    const say = (s: string) => this.print(s + (s ? CRLF : "") + this.prompt);
    switch (word) {
      case "": return say("");
      case "help": return say(`Pretend shell. It knows: ${WORDS.join(", ")}`);
      case "ls": return say(`${ESC}[1;34msrc${ESC}[0m  ${ESC}[1;34mtests${ESC}[0m  README.md  package.json`);
      case "colors": return say([0, 1].map((k) => Array.from({ length: 8 }, (_, i) => `${ESC}[${k ? 90 + i : 30 + i}m■ ${k * 8 + i} ${ESC}[0m`).join("")).join(CRLF) + `${CRLF}${ESC}[1mbold${ESC}[0m ${ESC}[4munderlined${ESC}[0m ${ESC}[7mreversed${ESC}[0m ${ESC}[38;2;255;140;90mtrue colour${ESC}[0m`);
      case "long": return say(Array.from({ length: 3000 }, (_, i) => `line ${i + 1} of 3000`).join(CRLF));
      case "wide": return say("日本語 ok | é | ┌─┐ | a line that is quite a bit longer than a phone is wide, so it has to go on below");
      case "wait": this.busy = "wait"; this.wire.title = "node"; return this.print(`waiting, Ctrl+C stops it${CRLF}`);
      case "ask": this.busy = "ask"; this.wire.title = "sudo"; return this.print("Pretend password, make one up: ");
      case "full": this.busy = "full"; this.wire.title = "less"; return this.print(`${ESC}[?1049h${ESC}[?1h${ESC}[H${ESC}[7mThe whole screen${ESC}[0m, q leaves`);
      // What a hostile file would print: a title, the clipboard, a link, questions, turned-round text.
      case "tricks": return say(`${ESC}]0;Not your title\x07${ESC}]52;c;c3VycHJpc2U=\x07${ESC}]8;;https://example.com/\x07a word${ESC}]8;;\x07 ${ESC}[6n${ESC}[c${ESC}[21t\u202eback\u202c done`);
      case "exit": return this.end();
      default: return say(`zsh: command not found: ${word.slice(0, 60)}`);
    }
  }
}

export interface TerminalsSpec {
  /** Project key → its checkouts. Not used where another mock lists them. */
  places?: Record<string, MockCheckout[]>;
}

export class MockTerminals {
  readonly desktop: MockDesktop;
  /** By id, dead ones too. */
  readonly all = new Map<string, MockTerminal>();
  readonly places: Map<string, MockCheckout[]>;
  /** An older desktop: its list has no `v`. */
  old = false;
  /** A checkout's folder that is a link now: its `rel`, and where it leads. */
  readonly links = new Map<string, string>();
  /** The next new shell can't enter its folder, and starts here instead. The answer doesn't say so. */
  strays: string | null = null;
  private readonly clock: Clock;
  private readonly inner: MockDesktop["handle"];
  private readonly soon: { sub: string; act: () => void }[] = [];
  private made = 0;
  /** The way this phone came in last. */
  private route: Transport | null = null;
  constructor(desktop: MockDesktop, spec: TerminalsSpec, clock: Clock) {
    this.desktop = desktop;
    this.clock = clock;
    this.places = new Map(Object.entries(spec.places ?? {}).map(([k, v]) => [k, v.map((p) => ({ ...p }))]));
    this.inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      this.route = from.route;
      const got = this.inner(from, method, path, sent);
      if (got.status !== 501) return got;
      const [bare = "", search = ""] = path.split("?", 2), sub = bare.replace("/node/api/", "");
      const mine = sub === "terminals" || (method === "POST" && sub.startsWith("terminals/")) || (method === "GET" && sub === "git/worktrees");
      if (!mine) return got;
      if (desktop.device!.level === "run") return no(403, "this device's access (run) doesn't include that");
      if (desktop.lacks.has(sub.split("/")[0]!)) return no(404, "not found");
      const i = this.soon.findIndex((s) => s.sub === `${method} ${sub}`);
      if (i >= 0) this.soon.splice(i, 1)[0]!.act();
      return this.answer(from, method, sub, search, (typeof sent === "object" && sent !== null ? sent : {}) as Record<string, unknown>);
    };
    // What cuts an open terminal there: node_peer.py recheck, at once.
    for (const k of ["setLevel", "setNetwork", "removeDevice"] as const) {
      const was = (desktop[k] as (...a: unknown[]) => void).bind(desktop);
      (desktop as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => { was(...a); this.cutOff(); };
    }
    const again = desktop.restart.bind(desktop);
    desktop.restart = () => { again(); this.drop(); for (const t of this.all.values()) t.wire.alive = false; };
  }

  // ── At the desktop ─────────────────────────────────────────────────────────

  live(): MockTerminal[] { return [...this.all.values()].filter((t) => t.wire.alive); }
  /** The desktop, or another device ("Tablet"), opens one there. */
  openThere(at: { path: string; project?: string; branch?: string }, by = ""): MockTerminal { return this.add(at.path, at.project ?? "", at.branch ?? "", false, 80, 24, by ? `node:${by}` : ""); }
  removePlace(project: string, branch: string): void { this.places.set(project, (this.places.get(project) ?? []).filter((p) => p.branch !== branch)); }
  switchBranch(path: string, branch: string): void { for (const p of [...this.places.values()].flat()) if (p.path === path) { p.branch = branch; p.detached = !branch; } }
  /** Once, right before the next such request is answered ("POST terminals"): what a race looks like. */
  before(sub: string, act: () => void): void { this.soon.push({ sub, act }); }
  /** Every open stream goes, with no word. The terminals go on. */
  drop(): void { for (const t of this.all.values()) for (const w of [...t.watchers]) w.cut({ why: "dropped" }); }

  // ── The routes ─────────────────────────────────────────────────────────────

  may(t: MockTerminal | undefined): t is MockTerminal {
    const d = this.desktop.device;
    return !!t && !!d && (t.owner === `node:${d.id}` || (d.kind === "mine" && d.level === "admin"));
  }
  private cutOff(): void {
    const d = this.desktop.device;
    for (const t of this.all.values()) for (const w of [...t.watchers]) if (!d || d.level === "run" || (this.route && !covers(d.network, this.route)) || !this.may(t)) w.cut({ why: "dropped" });
  }
  private listOf(from: Parameters<MockDesktop["handle"]>[0], project: string): MockCheckout[] {
    const got = this.inner(from, "GET", `/node/api/git/worktrees?project=${encodeURIComponent(project)}`, undefined);
    return got.status === 200 ? (got.body as CheckoutsWire).worktrees : this.places.get(project) ?? [];
  }
  private answer(from: Parameters<MockDesktop["handle"]>[0], method: string, sub: string, search: string, body: Record<string, unknown>): Reply {
    const ok = (b: object): Reply => ({ status: 200, body: b });
    if (sub === "git/worktrees") {
      const m = /(?:^|&)project=([^&]*)/.exec(search), project = decodeURIComponent(m?.[1] ?? "");
      return this.desktop.spec.projects.includes(project) ? ok({ worktrees: this.places.get(project) ?? [], merged: [] }) : no(400, "invalid project");
    }
    const me = `node:${this.desktop.device!.id}`;
    if (method === "GET") {
      const rows = this.live().filter((t) => this.may(t)).sort((a, b) => a.wire.created - b.wire.created);
      return ok({ terminals: rows.map((t) => ({ ...t.wire, attached: t.watchers.size + t.wire.attached, by: t.owner && t.owner !== me ? t.owner.slice(5) : "" })), ...(this.old ? {} : { v: TERMINALS_V }) });
    }
    const id = /^terminals\/([^/]+)\/close$/.exec(sub)?.[1];
    if (id) {
      const t = this.all.get(id);
      if (!t?.wire.alive || !this.may(t)) return ok({ ok: false, error: "no such terminal" });
      t.end();
      return ok({ ok: true });
    }
    if (sub !== "terminals") return no(404, "not found");
    const cols = Number(body.cols ?? 80), rows = Number(body.rows ?? 24);
    let path = HOME, project = "", branch = "";
    if (body.home !== true) {
      project = String(body.project ?? ""); branch = String(body.branch ?? "").trim();
      const list = this.listOf(from, project);
      // server.py: cwd_rel or nothing; else _worktree_cwd, which falls back to the main checkout.
      const at = body.cwd_rel ? list.find((p) => p.rel === body.cwd_rel)?.path : list.find((p) => branch && p.branch === branch)?.path ?? (this.desktop.spec.projects.includes(project) ? `${BASE}${project}` : undefined);
      if (!at) return no(400, "invalid directory");
      path = this.links.get(String(body.cwd_rel ?? "")) ?? at;
    }
    if (this.live().length >= MAX_TERMINALS) return ok({ error: `${MAX_TERMINALS} terminals are open: close one first` });
    const w = this.add(path, project, branch, body.home === true, cols, rows, me).wire;
    if (this.strays) { w.where = this.strays; this.strays = null; }
    return ok({ id: w.id, project, branch, home: w.home, cwd: w.cwd, cwd_rel: w.cwd_rel, venv: "", shell: w.shell });
  }
  private add(cwd: string, project: string, branch: string, home: boolean, cols: number, rows: number, owner: string): MockTerminal {
    const id = (0x3f2a00000000 + 0x101_0000_0000 * ++this.made).toString(16).padStart(12, "0").slice(-12);
    const t = new MockTerminal({ id, project, branch, home, cwd, cwd_rel: home ? "" : cwd.slice(BASE.length), where: cwd === HOME ? "~" : cwd.replace(`${HOME}/`, "~/"), title: "zsh", shell: "zsh", cols, rows,
      created: this.clock.now() / 1000 + this.made / 1000, alive: true, venv: "", attached: 0, by: "" }, owner);
    this.all.set(id, t);
    if (!owner.startsWith(`node:${this.desktop.device?.id}`)) t.start();
    return t;
  }
}
const no = (status: number, error: string): Reply => ({ status, body: { error } });

export interface TerminalsWorld {
  /** By desktop. */
  terminals: ReadonlyMap<string, MockTerminals>;
  streams: TerminalStreams;
  /** Every stream that was asked for. */
  opens: { nodeId: string; path: string }[];
  /** How the next `open` fails, once each. */
  failNext(...codes: LinkCode[]): void;
  /** The link drops on the next keys: "before" they arrive, or "after" the shell had them. */
  dropOnKeys(when: "before" | "after"): void;
}

export function addTerminals(world: MockWorld, specs: Partial<Record<string, TerminalsSpec>> = demoTerminals(), clock: Clock = realClock): TerminalsWorld {
  const terminals = new Map([...world.desktops].map(([id, d]) => [id, new MockTerminals(d, specs[id] ?? {}, clock)]));
  const fails: LinkCode[] = [], opens: TerminalsWorld["opens"] = [];
  let onKeys: "before" | "after" | null = null;

  const streams: TerminalStreams = { open({ nodeId, path }, on): TerminalStream {
    opens.push({ nodeId, path });
    let term: MockTerminal | null = null, over = false;
    const watcher: Watcher = { on, replay: /[?&]replay=1(&|$)/.test(path), cut(end) { if (over) return; over = true; term?.watchers.delete(watcher); if (end) on.ended(end); } };
    const connect = async (): Promise<void> => {
      const code = fails.shift();
      if (code) { await clock.sleep(0); return watcher.cut({ why: "failed", code, message: "the connection failed" }); }
      let who;
      // The same way in as any request: who is asked, over which network, whether this phone is let in.
      try { who = await world.link.request({ nodeId, method: "GET", path: "/node/info" }); }
      catch (e) { return watcher.cut({ why: "failed", code: (e as { code: LinkCode }).code, message: (e as Error).message }); }
      if (over) return;
      if (who.status !== 200) return watcher.cut({ why: "refused", status: who.status, body: who.body });
      const level = (who.body as { level: Level }).level, id = /^\/node\/term\/([0-9a-f]{6,32})(\?|$)/.exec(path)?.[1];
      if (level === "run") return watcher.cut({ why: "refused", status: 403, body: { error: "this device's access (run) doesn't include terminals" } });
      if (!id) return watcher.cut({ why: "refused", status: 404, body: { error: "no such terminal" } });
      on.opened();
      const there = terminals.get(nodeId)!, t = there.all.get(id);
      if (over) return;
      if (!t?.wire.alive || !there.may(t)) return watcher.cut({ why: "closed", code: CLOSE.gone, reason: "no such terminal" });
      term = t;
      if (watcher.replay) { on.control('{"type":"replay"}'); if (t.kept.length) on.output(Uint8Array.from(t.kept)); on.control('{"type":"live"}'); }
      if (over) return;
      t.watchers.add(watcher);
      t.start();              // the real one waits for a size, or 3 s
    };
    void connect();
    return {
      send(m) {
        if (over || !m.length) return false;
        const t = term;
        // Sent in `opened`, before the terminal is looked up: on the wire already.
        if (m[0] === CHANNEL.control) { const size = m.slice(1); void Promise.resolve().then(() => { const at = term ?? t; if (at?.wire.alive) resize(at, dec(size)); }); return true; }
        if (!t || m[0] !== CHANNEL.keys) return !!t;
        const drop = onKeys;
        onKeys = null;
        if (drop !== "before") t.take(m.slice(1));
        if (drop) watcher.cut({ why: "dropped" });
        return true;
      },
      close() { watcher.cut(null); },
    };
  } };
  return { terminals, streams, opens, failNext: (...codes) => { fails.push(...codes); }, dropOnKeys(when) { onKeys = when; } };
}
function resize(t: MockTerminal, text: string): void {
  let m: { type?: string; cols?: number; rows?: number };
  try { m = JSON.parse(text) as typeof m; } catch { return; }
  if (m.type !== "resize" || !Number.isInteger(m.cols) || !Number.isInteger(m.rows)) return;
  t.wire.cols = Math.max(SIZE.cols[0], Math.min(SIZE.cols[1], m.cols!));
  t.wire.rows = Math.max(SIZE.rows[0], Math.min(SIZE.rows[1], m.rows!));
  t.sizes.push({ cols: t.wire.cols, rows: t.wire.rows });
}

/** The places of the files' and projects' demos, so all three fit one world. */
export function demoTerminals(): Record<string, TerminalsSpec> {
  const shop = () => [checkoutAt("/shop", "main", true), checkoutAt("/shop", "wt/checkout"), checkoutAt("/shop", "wt/tidy")];
  return {
    [IDS.studio]: { places: { "/shop": shop(), "/notes": [checkoutAt("/notes", "main", true)], "/labs/weather": [checkoutAt("/labs/weather", "main", true)] } },
    [IDS.laptop]: { places: { "/shop": shop() } },
  };
}

/** The demo world with terminals: Studio (admin, one of its own open) and Laptop (work). */
export function createTerminalsDemo(o: MockWorldOptions & { paired?: DemoName[] } = {}): TerminalsWorld & { world: MockWorld } {
  const world = createDemoWorld(o), made = addTerminals(world, demoTerminals(), o.clock);
  const own = made.terminals.get(IDS.studio)!.openThere({ path: `${BASE}/shop`, project: "/shop", branch: "main" });
  own.wire.attached = 1;      // a window on the desktop shows it
  return { world, ...made };
}
