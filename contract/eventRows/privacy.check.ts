/**
 * node --test contract/eventRows/privacy.check.ts
 *
 * What a chat with old starts of a dev server, old approvals of them and work in the background gives
 * a screen, through the chat's own session: rows are what is drawn, read aloud, selected and copied, so
 * what isn't in them is in none of those. And what stays as it was, and what can't be closed here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMystical, type RunEvent } from "../../shared/node/index.ts";
import { foldTurn } from "../../shared/sessions/fold.ts";
import { createSessions, type KeyValue } from "../../shared/sessions/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { EVENT_CHATS, withEvents } from "./mock.ts";

const still = { now: () => Date.UTC(2026, 11, 25, 9), sleep: () => new Promise<void>(() => {}) };
const breathe = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const SECRET = /PRIVATE-(RUN|BG)|SHOP_PASS|server_logs/;

async function opened(chatId: string) {
  const world = createMockWorld(withEvents(demoDesktops()), { clock: still, latencyMs: 0 }), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(IDS.studio).openCode(grant, code, true);
  world.pairNow(IDS.studio, grant);
  const kept = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const sessions = createSessions({ app: createMystical(world), storage, clock: still }), s = await sessions.session(IDS.studio, chatId), leave = s.subscribe(() => {});
  await breathe();
  while (s.getSnapshot().older === "more") { await s.loadOlder(); await breathe(); }
  return { s, leave, kept, rows: s.getSnapshot().rows };
}

test("the chat has the commands on the desktop, and no row, step, record or stored copy of the phone's has them", async () => {
  const k = await opened(EVENT_CHATS.every), all = JSON.stringify(k.rows);
  assert.ok(k.rows.length > 30);
  assert.ok(!SECRET.test(all));
  assert.ok(!SECRET.test(JSON.stringify([...k.kept])));
  // They are there, though, each with how it went.
  const steps = k.rows.flatMap((r) => (r.k === "work" ? r.steps : []));
  assert.deepEqual([...new Set(steps.filter((s) => /Run$|run_project$/.test(s.name)).map((s) => s.state))].sort(), ["done", "failed"]);
  const notes = k.rows.flatMap((r) => (r.k === "note" ? [r.text] : []));
  for (const w of ["Allowed: ", "Denied: "]) assert.ok(notes.some((t) => t.startsWith(w)), w);
  k.leave();
});

test("an ordinary command and its approval read as before", () => {
  const rows = foldTurn({ id: "t", prompt: "Go", started: 0, sent_by: null }, [
    { type: "permission", request_id: "r", tool_name: "Bash", summary: "npm run lint" }, { type: "permission_resolved", request_id: "r", behavior: "allow" },
    { type: "tool", id: "a", name: "Bash", summary: "npm run lint" }, { type: "tool_done", id: "a", is_error: true, stat: "exit 1", output: "2 problems" },
  ] as RunEvent[], { live: false }), step = rows.flatMap((r) => (r.k === "work" ? r.steps : []))[0]!;
  assert.ok(rows.some((r) => r.k === "note" && r.text === "Allowed: npm run lint"));
  assert.deepEqual([step.text, step.state, step.stat, step.output], ["npm run lint", "failed", "exit 1", "2 problems"]);
});

const TITLES = "acp:sample", of = (runtime: string | null | undefined, live: boolean, ...events: object[]) =>
  JSON.stringify(foldTurn({ id: "t", prompt: "Go", started: 0, sent_by: null, ...(runtime === undefined ? {} : { runtime }) }, events as RunEvent[], { live }));

test("a call an ACP agent titled keeps its command to itself until its end shows that it was a shell's, whatever the title", () => {
  const command = "PRIVATE-RUN --pass x", end = (more: object) => ({ type: "tool_done", id: "a", ...more });
  const card = { type: "permission", request_id: "acp-1", tool_name: "Start the app", summary: command, cmd: { complete: true, digest: "0" } }, yes = { type: "permission_resolved", request_id: "acp-1", behavior: "allow" };
  // Words, one word, a word that is a Claude tool's name, the command itself. An unsaid runtime counts as an agent that titles.
  for (const name of ["Start the app", "Launch", "Serve", "Bash", "Task", `\`${command}\``, command]) for (const runtime of [TITLES, undefined]) for (const live of [true, false]) {
    const call = { type: "tool", id: "a", name, summary: command, detail: command };
    // A tool of an MCP server, as run_project is: it ends with a count of lines, or as failed.
    for (const ends of [[], [end({ stat: "2 lines" })], [end({ is_error: true })]]) {
      assert.doesNotMatch(of(runtime, live, call, ...ends), /PRIVATE-RUN/, `${name} ${runtime} ${live} ${ends.length}`);
      assert.doesNotMatch(of(runtime, live, card, yes, call, ...ends), /PRIVATE-RUN/, name);
    }
    // A shell call's end has its output: the command is an ordinary one.
    assert.match(of(runtime, live, call, end({ output: "" })), /PRIVATE-RUN --pass x/, name);
  }
  assert.match(of(TITLES, true, card, yes, { type: "tool", id: "a", name: "Start the app", summary: command, detail: command }, end({ output: "" })), /Allowed: PRIVATE-RUN --pass x/);
  assert.match(of(TITLES, true, { type: "tool", id: "d", name: "Read the notes", summary: "docs/a.md" }), /docs\/a\.md/, "no command, nothing to hide");
});

test("Claude's and Codex's own tool names are the program's: an ordinary command shows while it runs", () => {
  for (const runtime of [null, "claude:2", "acp:codex"]) {
    assert.match(of(runtime, true, { type: "tool", id: "c", name: "Bash", summary: "npm test", detail: "npm test" }), /npm test/, String(runtime));
    assert.doesNotMatch(of(runtime, true, { type: "tool", id: "e", name: "mcp__mystical__run_project", summary: "command=PRIVATE-RUN", detail: "command: PRIVATE-RUN" }), /PRIVATE-RUN/);
  }
});
