/**
 * Explain and Translate of a pretend desktop, as multi_api.post and chat_aside.py answer at 89bc66d1.
 *
 * DEVELOPMENT AND TESTS ONLY, as the rest of contract/. Everything here is invented, and no model is asked.
 *
 * `asideChats` is for a desktop's spec, before the world is made. `MockAside` stands in front of one desktop's `handle`
 * and adds the two switches, the two writes, and fields over a chat's or a turn's row.
 */
import type { StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { MockChat, MockDesktop, Reply } from "../mock/desktop.ts";

const no = (status: number, error: string): Reply => ({ status, body: { error } });
const length = (s: string) => [...s].length;

export class MockAside {
  /** Settings, Experimental, which is the desktop's own switch, and Settings, AI. */
  readonly on: { experimental: boolean; explain: boolean; translate: boolean };
  /** Every write that got past the switches: what a model would have been asked. */
  readonly asked: { action: string; body: Record<string, unknown> }[] = [];
  /** Chat → fields over its row, turn → fields over its row. */
  readonly rows = new Map<string, Record<string, unknown>>();
  readonly turns = new Map<string, Record<string, unknown>>();
  /** In place of the made-up answer. */
  answer: Reply | null = null;

  constructor(desktop: MockDesktop) {
    this.on = { get experimental() { return desktop.experimental; }, set experimental(is) { desktop.experimental = is; }, explain: true, translate: true };
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent): Reply => {
      const got = inner(from, method, path, sent), sub = path.replace(/^\/node\/api\//, "");
      if (got.status === 501 && /^(?:experimental|aifeatures|chat\/(?:explain|translate))$/.test(sub)) {
        const level = desktop.device?.level;
        if (level !== "admin") return no(403, `this device's access (${level}) doesn't include that`);
        if (method === "GET" && sub === "experimental") return { status: 200, body: { enabled: this.on.experimental, defaults: {} } };
        if (method === "GET" && sub === "aifeatures") return { status: 200, body: { features: (["explain", "translate"] as const).map((key) => ({ key, enabled: this.on[key] })) } };
        return method === "POST" && sub.startsWith("chat/") ? this.write(sub === "chat/explain" ? "explain" : "translate", (sent ?? {}) as Record<string, unknown>, (id) => desktop.turnsOf(id).length > 0) : no(404, "not found");
      }
      const body = got.body as { session?: Record<string, unknown>; turns?: Record<string, unknown>[] } | null;
      if (got.status !== 200 || !body?.session || !sub.startsWith("sessions/")) return got;
      // Whose chat it is stays the desktop's to say: a sample row that leaves it out is meant to.
      const session = { cwd: `/home/you/work${String(body.session.project)}`, ...body.session, ...this.rows.get(String(body.session.id)) };
      return { ...got, body: { ...body, session, turns: (body.turns ?? []).map((t) => ({ ...t, ...this.turns.get(String(t.id)) })) } };
    };
  }

  private write(action: "explain" | "translate", body: Record<string, unknown>, has: (chat: string) => boolean): Reply {
    if (!this.on.experimental) return no(409, "Experimental features are off");
    if (!this.on[action]) return no(403, "That's switched off in Settings, AI");
    const text = String(body.text ?? "").trim();
    if (!text || length(text) > 2000) return no(400, "Select up to 2000 characters");
    if (!has(String(body.session_id ?? ""))) return no(404, "not found");
    this.asked.push({ action, body });
    if (this.answer) return this.answer;
    return { status: 200, body: action === "explain"
      ? { text: "An invented explanation from the sample desktop. [Not a link](https://example.invalid) and <b>not bold</b>." }
      : { text: `An invented translation (${String(body.target)}) from the sample desktop.`, from: "English" } };
  }
}

/** One good answer, and turns whose words must never be offered. */
export const ASIDE = { chat: "a51de001".padEnd(32, "a"), good: "a51de00a".padEnd(32, "0"), mixed: "a51de00b".padEnd(32, "0"), failed: "a51de00c".padEnd(32, "0"), stopped: "a51de00d".padEnd(32, "0"), last: "a51de00e".padEnd(32, "0") } as const;
export const PASSAGE = [
  "The basket rounds each row *before* it adds them up, so a coupon can be off by one cent. See [the rule](https://example.invalid/secret-address).",
  "",
  "- 👩‍👩‍👧 Família: a naïve sum is «fine» up to 3 rows",
  "- 日本語の文 stands without spaces",
  "",
  "```ts",
  "const sum = rows.reduce((n, r) => n + round(r.price), 0);",
  "```",
].join("\n");
/** `now` in seconds. */
export function asideChats(now: number, project = "/shop"): MockChat[] {
  const turns: Turn[] = [], events: StoredEvent[] = [];
  const add = (id: string, prompt: string, text: string, status: Turn["status"], end: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    const at = now - 900 + turns.length * 60;
    turns.push({ id, seq: turns.length, prompt, status, started: at, elapsed: 9, cost: 0, sent_by: null, attachments: [], ...more } as Turn);
    for (const e of [{ type: "text", text }, end]) events.push({ ...e, seq: events.length, turn_id: id, at: at + 5 } as unknown as StoredEvent);
  };
  const result = (words: string, is_error = false) => ({ type: "result", result: words, cost: 0, elapsed: 9, is_error });
  add(ASIDE.good, "Why is the total off by a cent?", PASSAGE, "done", result(PASSAGE));
  add(ASIDE.mixed, "A turn that says done and failed", "These words stand in a turn that finished and failed.", "done", result("These words stand in a turn that finished and failed."), { outcome: { code: "crashed", label: "Crashed", detail: "INVENTED-DETAIL" } });
  add(ASIDE.failed, "A turn that failed", "These words stand in a turn that failed.", "error", result("INVENTED-FAILURE", true));
  add(ASIDE.stopped, "A turn that was stopped", "These words stand in a turn that was stopped.", "done", { type: "stopped" });
  add(ASIDE.last, "And in one sentence?", "Round once, after the sum.", "done", result("Round once, after the sum."));
  return [{ chat: { id: ASIDE.chat, title: "Passages to ask about", project, origin: "dashboard", created: now - 900, updated: now - 500, asked: now - 600, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, effort: null, permission_mode: "default", overrides: [] }, turns, events }];
}
