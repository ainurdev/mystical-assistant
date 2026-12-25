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

test("a call under an ACP agent's own title keeps its command to itself until its end shows that it was a shell's", () => {
  const draw = (...events: object[]) => JSON.stringify(foldTurn({ id: "t", prompt: "Go", started: 0, sent_by: null }, events as RunEvent[], { live: true }));
  const call = { type: "tool", id: "a", name: "Start the app", summary: "PRIVATE-RUN --pass x", detail: "PRIVATE-RUN --pass x" };
  const card = { type: "permission", request_id: "acp-1", tool_name: "Start the app", summary: "PRIVATE-RUN --pass x", cmd: { complete: true, digest: "0" } }, yes = { type: "permission_resolved", request_id: "acp-1", behavior: "allow" };
  // A tool of an MCP server, as run_project is: it ends with a count of lines, or as failed.
  for (const end of [[], [{ type: "tool_done", id: "a", stat: "2 lines" }], [{ type: "tool_done", id: "a", is_error: true }]]) {
    const rows = draw(call, ...end);
    assert.doesNotMatch(rows, /PRIVATE-RUN/);
    assert.match(rows, /Start the app/);
    assert.doesNotMatch(draw(card, yes, call, ...end), /PRIVATE-RUN/);
  }
  assert.doesNotMatch(draw({ ...call, name: "Start PRIVATE-RUN --pass x now" }), /PRIVATE-RUN/);
  // A shell call's end has its output: the command is an ordinary one.
  assert.match(draw(card, yes, call, { type: "tool_done", id: "a", output: "" }), /Allowed: PRIVATE-RUN --pass x/);
  const lint = { type: "tool", id: "b", name: "`npm run lint`", summary: "npm run lint", detail: "npm run lint" };
  assert.match(draw(lint), /npm run lint/, "a title that is the command");
  assert.match(draw({ type: "tool", id: "c", name: "Bash", summary: "npm test", detail: "npm test" }), /npm test/);
  assert.match(draw({ type: "tool", id: "d", name: "Read the notes", summary: "docs/a.md" }), /docs\/a\.md/, "no command, nothing to hide");
});

test("KNOWN LIMIT: a title of one word reads as a tool's name, so its command shows", () => {
  const rows = foldTurn({ id: "t", prompt: "Go", started: 0, sent_by: null }, [{ type: "tool", id: "a", name: "Launch", summary: "npm run dev", detail: "npm run dev" }] as RunEvent[], { live: false });
  assert.ok(JSON.stringify(rows).includes("npm run dev"));
});
