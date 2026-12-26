/**
 * One more chat for a pretend desktop, put there only when asked: a Codex turn in which the desktop reported that its
 * hooks weren't trusted, and beside it one that only talks about that. The report is the plain `log` event of
 * bridge/runner.py `_consume_codex`, and comes more than once, as after a restart of the desktop. Which turn is warned
 * about is for shared/sessions/hooks.ts to find: nothing here says it. All of it is invented, and no hook runs.
 */
import type { RunEvent, StoredEvent, Turn } from "../../shared/node/wire.ts";
import type { MockDesktop } from "./desktop.ts";

export const HOOK_CHAT = "c0de".padEnd(32, "0");
/** A title no real desktop has: in a bundle it shows that the mock is in it. */
export const HOOK_TITLE = "Codex hooks, warned and not";

const report: RunEvent = { type: "log", src: "codex", text: "Codex wouldn't trust Mystical's hooks here, so this turn runs without the git level's live check (git's own hooks still hold OFF) and without rules." };
const answer = (text: string): RunEvent[] => [{ type: "text", text }, { type: "result", result: text, cost: 0, elapsed: 4, is_error: false }];
const TURNS: { prompt: string; events: RunEvent[] }[] = [
  { prompt: "Count the pears", events: [report, { type: "tool", id: "p1", name: "Bash", summary: "ls pears" }, { type: "tool_done", id: "p1", ms: 20, output: "12 pears", is_error: false }, report, ...answer("There are 12 pears.")] },
  { prompt: "What does the old note say?", events: answer("The old note says that Codex didn't trust Mystical's hooks one day in spring.") },
];

export const hasHookWarning = (d: MockDesktop): boolean => d["chats"].has(HOOK_CHAT);

/** `d` needs the demo's Codex profile, as Studio has it: that is what makes these turns Codex's. A second time changes nothing. */
export function addHookWarning(d: MockDesktop, now: number): void {
  if (hasHookWarning(d)) return;
  const began = now - 120, turns: Turn[] = [], events: StoredEvent[] = [];
  TURNS.forEach((t, i) => {
    const id = `c0de${i + 1}`.padEnd(32, "0"), started = began + i * 60;
    turns.push({ id, seq: i, prompt: t.prompt, status: "done", started, elapsed: 9, cost: 0, sent_by: null, attachments: [] });
    for (const e of t.events) events.push({ ...e, seq: events.length, turn_id: id, at: started + 1 });
  });
  d["chats"].set(HOOK_CHAT, { chat: { id: HOOK_CHAT, title: HOOK_TITLE, project: "/shop", origin: "dashboard", created: began, updated: now, asked: began + 60, archived: 0, branch: "main", agent: "codex", account: "", profile_id: "p_codex", node: "", missing: false, model: null, permission_mode: null, effort: null, overrides: [] }, turns, events });
}
