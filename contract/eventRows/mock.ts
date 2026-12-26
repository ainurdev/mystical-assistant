/**
 * Chats whose turns left every kind of record, for the mock desktops of contract/mock.
 * DEVELOPMENT AND TESTS ONLY. `withEvents(specs)` gives Studio three chats before a world is made of
 * them, and adds first words to the mock's scripts. contract/mock itself stays as it is. All content is
 * invented and only shown: no command, address or path in it is ever used.
 */
import type { RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { DesktopSpec } from "../mock/desktop.ts";
import { IDS } from "../mock/fixtures.ts";
import { SCRIPTS, type Step } from "../mock/scripts.ts";
import { RUN_PROJECT, RUN_TOOL } from "../../shared/eventRows/index.ts";
import { SAMPLES as S } from "./samples.gen.ts";

/** From e1 on: contract/designBoards has the first ones, and its recorded answers name them. */
const id = (n: number) => (0xe0 + n).toString(16).padStart(32, "d");
export const EVENT_CHATS = { every: id(1), long: id(2), odd: id(3) } as const;
const T0 = Date.UTC(2026, 11, 25, 8) / 1000;
const said = (result: string): RunEvent => ({ type: "result", result, cost: 0, elapsed: 30, is_error: false });
const text = (t: string): RunEvent => ({ type: "text", text: t });
const step = (n: string, name: string, summary: string, output: string): RunEvent[] => [{ type: "tool", id: n, name, summary }, { type: "tool_done", id: n, ms: 700, output, is_error: false }];

/** Run as the desktop records it: the command in the summary, and an error's own words in `stat`. */
export const RUNS: RunEvent[] = [
  { type: "permission", request_id: "req-run", tool_name: RUN_TOOL, summary: "SHOP_PASS=PRIVATE-RUN serve", detail: "command: SHOP_PASS=PRIVATE-RUN serve" }, { type: "permission_resolved", request_id: "req-run", behavior: "allow" },
  { type: "tool", id: "run1", name: RUN_TOOL, summary: "SHOP_PASS=PRIVATE-RUN serve", detail: "SHOP_PASS=PRIVATE-RUN serve, and the rest of it" }, { type: "tool_done", id: "run1", ms: 900, stat: "3 lines" },
  { type: "tool", id: "run2", name: RUN_TOOL, summary: "SHOP_PASS=PRIVATE-RUN serve" }, { type: "tool_done", id: "run2", is_error: true, stat: "could not start: SHOP_PASS=PRIVATE-RUN serve", output: "PRIVATE-RUN" },
  { type: "tool", id: "run3", name: RUN_TOOL, summary: "action=stop" }, { type: "tool_done", id: "run3", stat: "1 lines" },
];
/** The same from other agents: Codex, whose summary is its arguments, an ACP agent with a title of its own, and call_tool. */
export const RUN_PROJECTS: RunEvent[] = [
  { type: "permission", request_id: "req-rp", tool_name: RUN_PROJECT, summary: "Allow run_project with SHOP_PASS=PRIVATE-RUN serve?", scopes: ["turn"] }, { type: "permission_resolved", request_id: "req-rp", behavior: "deny" },
  { type: "tool", id: "rp1", name: RUN_PROJECT, summary: "action=start, command=SHOP_PASS=PRIVATE-RUN serve" }, { type: "tool_done", id: "rp1", ms: 900, stat: "2 lines" },
  { type: "tool", id: "rp2", name: RUN_PROJECT, summary: "action=stop" }, { type: "tool_done", id: "rp2", is_error: true, stat: "PRIVATE-RUN" },
  { type: "tool", id: "rp3", name: "run_project: SHOP_PASS=PRIVATE-RUN serve", summary: "SHOP_PASS=PRIVATE-RUN serve", detail: "SHOP_PASS=PRIVATE-RUN serve" }, { type: "tool_done", id: "rp3", output: "PRIVATE-RUN" },
  { type: "tool", id: "rp4", name: "mcp__mystical__call_tool", summary: "server=mystical, tool=run_project, arguments={'command': 'PRIVATE-RUN'}" }, { type: "tool_done", id: "rp4", stat: "1 lines" },
];
/** Calls and approvals whose record doesn't say which tool it was, so each can be a dev server's. */
export const UNNAMED: RunEvent[] = [
  // Codex cuts at 200, here before the inner name, inside it, and with a false one among the arguments.
  { type: "tool", id: "u1", name: "mcp__mystical__call_tool", summary: `arguments={'command': 'PRIVATE-RUN ${"x".repeat(160)}` }, { type: "tool_done", id: "u1", is_error: true, stat: "PRIVATE-RUN" },
  { type: "tool", id: "u2", name: "mcp__mystical__call_tool", summary: "arguments={'command': 'PRIVATE-RUN, tool=server_logs, '}, server=mystical" }, { type: "tool_done", id: "u2", stat: "1 lines" },
  { type: "tool", id: "u3", name: "call_tool: PRIVATE-RUN", summary: "PRIVATE-RUN", detail: "PRIVATE-RUN" }, { type: "tool_done", id: "u3", output: "PRIVATE-RUN" },
  { type: "tool", id: "u4", name: "execute", summary: "PRIVATE-RUN", detail: "PRIVATE-RUN" }, { type: "tool_done", id: "u4", output: "PRIVATE-RUN" },
  { type: "permission", request_id: "acp-1", tool_name: "tool", summary: "PRIVATE-RUN", detail: "PRIVATE-RUN" }, { type: "permission_resolved", request_id: "acp-1", behavior: "allow" },
  { type: "permission", request_id: "req-u", tool_name: "mcp__mystical__tool", summary: "Allow PRIVATE-RUN?" }, { type: "permission_resolved", request_id: "req-u", behavior: "deny" },
  // The approval of a call that waits, under a title of its own.
  { type: "tool", id: "u5", name: "run_project", summary: "run_project" }, { type: "permission", request_id: "acp-2", tool_name: "Serve PRIVATE-RUN", summary: "PRIVATE-RUN" }, { type: "tool_done", id: "u5", is_error: true },
];
/** Work in the background with a mark in every text: a named one, one named by its command, a monitor, an end without a start, and an id that came back. */
export const BACKGROUND: RunEvent[] = [
  { type: "background", id: "w1", state: "running", kind: "command", text: "PRIVATE-BG name", command: "SHOP_PASS=PRIVATE-BG serve /srv/PRIVATE-BG" }, { type: "background", id: "w2", state: "running", kind: "monitor", text: "PRIVATE-BG watch", command: "PRIVATE-BG watch" },
  { type: "background_set", id: "w1", notify: true }, { type: "background_set", cap: 1200 }, { type: "background_done", id: "w1", state: "failed", text: "PRIVATE-BG: no such file /srv/PRIVATE-BG" },
  { type: "background_done", id: "gone", state: "expired", text: "PRIVATE-BG" }, { type: "background", id: "w3", state: "running", kind: "command", text: "PRIVATE-BG", command: "PRIVATE-BG" },
  { type: "background", id: "w3", state: "running", kind: "command", text: "PRIVATE-BG", command: "PRIVATE-BG two" }, { type: "background_done", id: "w3", state: "completed", text: "PRIVATE-BG" },
];

export const TURNS: { prompt: string; events: RunEvent[] }[] = [
  { prompt: "Make a plan and round the total once", events: [S.proposal, { type: "permission_resolved", request_id: "req-plan", behavior: "allow" }, S.plan, text("I'll start with the rules."), ...step("a1", "Bash", "npm test", "ok"), S.plan_later, S.checks_failed, S.checks_known, S.checks, S.report_kept, S.offer, said("The total is rounded once.")] },
  { prompt: "Let two helpers look at it", events: [S.delegation, S.merge_conflict, S.merge, { type: "steer", text: "⇄ Rules reports back. It comes from another agent, not from the user.\n\nThree rules round by themselves.\nThe rest don't." }, S.butler_started, S.butler_held, S.butler_answered, S.butler_failed, said("Both are done.")] },
  { prompt: "Build it in the background", events: [S.background, S.background_notify, S.retry, { ...S.retry, attempt: 2 }, S.background_failed, S.rule_blocked, S.rule_ask, S.secret, S.secret_given, S.checks_code, S.computer, S.computer_stopped, S.divider, S.switch, ...BACKGROUND, said("The build failed.")] },
  { prompt: "Show me what you have", events: [S.figure, S.data, S.design, S.browser, S.browser_mode, S.spinoffs, S.recommendations, S.report, ...RUNS, ...RUN_PROJECTS, ...UNNAMED, said("That is all of it.")] },
  { prompt: "Go on after the restart", events: [S.resume, S.background, S.ratelimit, { type: "error", message: "The usage limit was reached." }] },
];

const MANY = Array.from({ length: 400 }, (_, i) => `tests/test_basket.py::test_rule_${i} ${"x".repeat(i % 60)} ok`).join("\n");
/** What no desktop sends today, but a newer or a broken one could. */
export const ODD: unknown[] = [
  { type: "hologram", beam: 3, token: "PRIVATE-FIELD" }, { type: "hologram", beam: 4 }, { type: "plan" }, { type: "plan", first: false, done: 9, total: 4, changes: [null, { kind: "exploded", title: "Something" }, { kind: "done" }], more: -1 },
  { type: "checks", ok: "yes", tail: `${MANY}\n`.repeat(20) }, { type: "report", title: "<b>Not bold</b> ‮txt.exe", summary: "[open me](javascript:alert(1)) ![x](https://tracker.example/p.png)", path: "/home/kim/private/report.md", snapshot: `# Long\n\n${"A line of a long report, with کلمات فارسی in it.\n".repeat(5000)}` },
  { type: "text" }, { type: "tool", id: "z1", name: "Bash" }, { type: "tool_done", id: "z9", output: "SHOP_API_KEY=abcdef123456", is_error: true }, { type: "background_done", id: "gone", state: "melted", text: "" },
  { type: "merge", name: "Rules", state: "maybe" }, { type: "secret_answered", request_id: "gone" }, { type: "butler_activity", action: "teleported", title: "Rounding" }, { type: "result", result: null, is_error: true },
];

const LIVE: Record<string, [about: string, steps: () => Step[]]> = {
  records: ["A turn that plans, tries again, builds in the background and checks. Its rows change where they stand", () => [
    { after: 400, emit: S.plan }, { after: 500, emit: S.retry }, { after: 2500, emit: { ...S.retry, attempt: 2 } }, { after: 2500, emit: text("There it is.") }, { after: 400, emit: S.background },
    { after: 1500, emit: S.computer }, { after: 2500, emit: S.computer_stopped }, { after: 800, emit: S.checks_failed }, { after: 2500, emit: S.background_failed }, { after: 1000, emit: S.plan_later }, { after: 1000, emit: S.checks }, { after: 400, emit: said("Done, and it passes.") }, { after: 0, end: "done" }]],
  unfinished: ["A turn that ends while things are still open: their end is not known, never done", () => [
    { after: 400, emit: S.background }, { after: 400, emit: S.secret }, { after: 400, emit: S.computer }, { after: 5000, emit: { type: "error", message: "The agent stopped unexpectedly." } }, { after: 0, end: "error" }]],
};

export function withEvents(specs: DesktopSpec[]): DesktopSpec[] {
  for (const [word, [about, steps]] of Object.entries(LIVE)) SCRIPTS[word] = { about, steps };
  const chat = (cid: string, title: string, turns: { prompt: string; events: RunEvent[] }[], ago: number): DesktopSpec["chats"][number] => {
    const started = T0 - ago, rows: Turn[] = [], events: StoredEvent[] = [];
    turns.forEach((t, i) => {
      const tid = cid.slice(0, 24) + (i + 1).toString(16).padStart(8, "0"), at = started + i * 60;
      rows.push({ id: tid, seq: i, prompt: t.prompt, status: "done", started: at, elapsed: 30, cost: 0, sent_by: null, attachments: [] });
      t.events.forEach((e, k) => events.push({ ...e, seq: events.length, turn_id: tid, at: at + k }));
    });
    return { chat: { id: cid, title, project: "/shop", origin: "dashboard", created: started, updated: started + turns.length * 60, asked: started, archived: 0, branch: "main", agent: "claude", account: "", profile_id: null, node: "", missing: false, model: null, permission_mode: "auto", effort: null }, turns: rows, events };
  };
  const long = Array.from({ length: 200 }, (_, i) => ({ prompt: `Part ${i + 1}`, events: [S.plan_later, ...step(`s${i}`, "Bash", `npm test -- part-${i}`, "ok"), i % 3 ? S.checks : S.checks_failed, S.report_kept, said(`Part ${i + 1} is done.`)] }));
  specs.find((d) => d.id === IDS.studio)?.chats.push(chat(EVENT_CHATS.every, "Records of every kind", TURNS, 500), chat(EVENT_CHATS.long, "Records, a long history", long, 20000),
    chat(EVENT_CHATS.odd, "Records that make no sense", [{ prompt: "Try what doesn't fit", events: ODD as RunEvent[] }], 700));
  return specs;
}
