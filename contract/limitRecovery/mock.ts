/**
 * Usage limits for the mock desktops of contract/mock.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. `addLimits(world)` stands in front of each
 * desktop's `handle`, so contract/mock stays as it is: who is let in and every fault of `world.lose` are
 * the mock desktop's own. It can stand with the other parts' (`addProfiles`, …) in any order.
 * limitRecovery.check.ts holds these answers to answers.json, which the real handlers wrote.
 *
 * A stop is laid over the chat's newest turn while it is read; nothing is written into the chat. It
 * goes when a newer turn starts there. Nothing goes on by itself: `reset` is the desktop's timer.
 */
import type { Turn } from "../../shared/node/wire.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import type { MockWorld } from "../mock/world.ts";

export interface MockStop {
  kind?: "limit" | "server" | "credits";
  /** With "server": it was the desktop's connection. "offline": it has no network now either. */
  lost?: "connection" | "offline";
  slot?: number;
  /** Seconds, by the desktop's clock. */
  at: number; since: number;
  offer?: { slot: number; label: string }[] | null;
  why?: string | null;
  /** False: the desktop doesn't wait, as in a chat a phone made. */
  waits?: boolean;
  /** Another agent's turn. */
  agent?: string;
}
type Kept = MockStop & { turn: string | null };
const no = (status: number, error: string): Reply => ({ status, body: { error } });
const POLICIES = ["ask", "auto", "wait"];

export class MockLimits {
  readonly stops = new Map<string, Kept>();
  readonly policies = new Map<string, string | null>();
  /** Every answer it took, in order. */
  readonly taken: string[] = [];
  /** Runs right after a write was taken in, before its answer: what else happens there meanwhile. */
  meanwhile: (() => void) | null = null;
  private readonly desktop: MockDesktop;

  constructor(desktop: MockDesktop) {
    this.desktop = desktop;
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent), sub = path.split("?", 1)[0]!.replace("/node/api/", ""), body = (sent ?? {}) as Record<string, unknown>;
      if (method === "GET" && got.status === 200) return this.lay(sub, got);
      const policy = /^sessions\/([A-Za-z0-9_-]+)\/policy$/.exec(sub);
      const mine = method === "POST" && (policy || (sub === "notices" && (body.op === "limit" || body.op === "unpark")));
      // Another part's mock of this route may stand before it, and knows only its own words. What refuses or fails stays as it is.
      const unknown = got.status === 501 || (got.status === 400 && /^op must/.test(String((got.body as { error?: unknown }).error)));
      if (!unknown || !mine) return got;
      const level = desktop.device!.level;
      if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
      const answer = policy ? this.next(policy[1]!, body) : this.answer(body);
      if (answer.status === 200) { const f = this.meanwhile; this.meanwhile = null; f?.(); }
      return answer;
    };
  }
  private there(id: string): boolean { return !!this.desktop["chats"].get(id); }
  private newest(id: string): string | null { return this.desktop.turnsOf(id).at(-1)?.id ?? null; }
  stop(chatId: string, s: MockStop): void { this.stops.set(chatId, { ...s, turn: this.newest(chatId) }); }
  /** The reset: the desktop sends the chat its message to go on. */
  reset(chatId: string, how: "reset" | "login" = "reset"): void {
    this.stops.delete(chatId);
    this.desktop.sendThere(chatId, how === "login"
      ? "⏮ Your previous turn was cut off because the Claude usage limit was reached — not by the user. It has been resumed on another account."
      : "⏮ Your previous turn was cut off because the Claude usage limit was reached — not by the user. The limit has reset.");
  }
  private of(id: string): Kept | null {
    const s = this.stops.get(id);
    if (s && s.turn !== this.newest(id)) { this.stops.delete(id); return null; }
    return s ?? null;
  }

  private lay(sub: string, got: Reply): Reply {
    if (sub === "running") {
      const b = got.body as { status: Record<string, object> }, status = { ...b.status };
      for (const id of [...this.stops.keys()]) {
        const s = this.of(id);
        if (!s || s.waits === false || status[id]) continue;
        status[id] = s.kind === "credits" ? { state: "credits", kind: null, source: "bridge", label: "needs extra-usage credits", slot: s.slot ?? null, at: s.since, buy: true }
          : { state: "parked", kind: s.kind ?? "limit", source: "bridge", label: s.lost === "offline" ? "no network — goes on when it's back" : s.kind === "server" ? "API error — retrying in 9 min" : "usage limit — resuming ~Fri 00:00", at: s.at, since: s.since, slot: s.slot ?? null, offer: s.offer?.length ? s.offer : null, why: s.why ?? null, offline: s.lost === "offline" };
      }
      return { ...got, body: { ...b, status } };
    }
    if (sub === "sessions") {
      const b = got.body as { sessions: { id: string }[] };
      return { ...got, body: { ...b, sessions: b.sessions.map((c) => ({ ...c, fallback_policy: this.policies.get(c.id) ?? null })) } };
    }
    const id = /^sessions\/([A-Za-z0-9_-]+)$/.exec(sub)?.[1];
    if (!id) return got;
    const b = got.body as { session: object; turns: { id: string }[] }, s = this.of(id);
    const turns = !s ? b.turns : b.turns.map((t, i) => (i < b.turns.length - 1 ? t : { ...t, status: "error", runtime: s.agent ? `acp:${s.agent}` : s.slot && s.slot > 1 ? `claude:${s.slot}` : null,
      outcome: s.lost ? { code: "connection", label: "CONNECTION LOST", detail: "This machine couldn't reach Claude, or the connection dropped partway. Mystical tries again once the network is back; re-send if it hasn't." }
        : s.kind === "server" ? { code: "overloaded", label: "API OVERLOADED", detail: "Anthropic returned a 5xx. Re-sending usually works." }
        : s.agent ? { code: "crashed", label: "CRASHED", detail: `⛽ ${s.agent} is out of usage on this account: it hit a usage limit.` }
          : { code: s.kind === "credits" ? "credits" : "limit", label: "USAGE LIMIT", detail: "The account hit its limit. A parked session resumes itself at the reset." } }));
    return { ...got, body: { ...b, session: { ...b.session, fallback_policy: this.policies.get(id) ?? null }, turns } };
  }
  private answer(b: Record<string, unknown>): Reply {
    const id = String(b.session ?? "");
    if (!this.there(id)) return no(404, "no such session");
    if (b.op === "limit" && b.slot !== undefined && b.slot !== null) return no(501, "the mock hands no work to another login: this app never asks for it");
    this.taken.push(`${b.op === "limit" ? "wait" : "stay"} ${id}`);
    const s = this.of(id), waits = !!s && s.waits !== false && s.kind !== "credits";
    if (b.op === "unpark") { if (waits) s.waits = false; return { status: 200, body: { ok: waits } }; }
    if (waits) Object.assign(s, { offer: null, why: null });
    return { status: 200, body: { ok: true } };
  }
  private next(id: string, b: Record<string, unknown>): Reply {
    if (!this.there(id)) return no(404, "not found");
    const p = b.policy || null;
    if (p !== null && !POLICIES.includes(String(p))) return no(400, "policy must be one of ('ask', 'auto', 'wait')");
    this.taken.push(`next ${id} ${String(p)}`);
    this.policies.set(id, p as string | null);
    return { status: 200, body: { ok: true, fallback_policy: p } };
  }
}

/** Gives every desktop of a mock world its limits. Call it once, then `stop` a chat, or take `demoLimits`. */
export function addLimits(world: MockWorld): ReadonlyMap<string, MockLimits> {
  return new Map([...world.desktops].map(([id, d]) => [id, new MockLimits(d)]));
}
/** Chats of their own for the app's development build, so that no other part's sample changes. */
export const LIMIT_CHATS = { asks: "90a1".padEnd(32, "d"), waits: "90a2".padEnd(32, "d"), phone: "90a3".padEnd(32, "d"), codex: "90a4".padEnd(32, "d") } as const;
/** For Studio, before the world is made. */
export function limitChats(nowS: number, project = "/shop"): MockChat[] {
  return ([["asks", "Press the early apples"], ["waits", "Stack the apple crates"], ["phone", "Label the apple crates"], ["codex", "Weigh the apple crates"]] as const).map(([k, title], i) => {
    const id = LIMIT_CHATS[k], turn: Turn = { id: `${id.slice(0, 31)}f`, seq: 0, prompt: `${title}, please`, status: "done", started: nowS - 900 - i, elapsed: 9, cost: 0, sent_by: null, attachments: [] };
    return { chat: { id, title, project, origin: k === "phone" ? `node:${"9".repeat(32)}` : "dashboard", created: nowS - 900, updated: nowS - 890 - i, asked: nowS - 900, archived: 0, branch: "main", agent: k === "codex" ? "codex" : "claude", account: "", profile_id: k === "codex" ? "p_codex" : null, node: "", missing: false, model: null, permission_mode: "auto", effort: null, overrides: [] }, turns: [turn], events: [] };
  });
}
/** The stops of `limitChats`. */
export function stopLimitChats(limits: ReadonlyMap<string, MockLimits>, nowS: number): void {
  const s = limits.get(IDS.studio)!, at = nowS + 6300, since = nowS - 890;
  s.stop(LIMIT_CHATS.asks, { slot: 2, since, at, offer: [{ slot: 1, label: "Account 1 (54% left)" }] });
  s.stop(LIMIT_CHATS.waits, { slot: 1, since, at });
  s.stop(LIMIT_CHATS.phone, { slot: 1, since, at, waits: false });
  s.stop(LIMIT_CHATS.codex, { agent: "codex", since, at, waits: false });
}
/** One stop of a kind, in the demo's own chats at Studio. `nowS`: the world's clock, in seconds. */
export function demoLimits(limits: ReadonlyMap<string, MockLimits>, nowS: number): void {
  const studio = limits.get(IDS.studio)!;
  studio.stop(IDS.shortChat, { slot: 2, since: nowS - 1500, at: nowS + 6300, offer: [{ slot: 1, label: "Account 1 (54% left)" }], why: "No account in Auto-switch has room, and Account 1 (54% left) is kept out of it." });
  studio.stop(IDS.longChat, { slot: 1, since: nowS - 600, at: nowS + 9000 });
}
