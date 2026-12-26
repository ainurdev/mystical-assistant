/**
 * node --import ./shared/themes/extless.mjs --test contract/questions/questions.check.ts
 *
 * What an agent asks, from the desktop's own handlers (desktop.py) to what the phone's chat shows, and the answer back:
 * an ordinary chat this phone made, and a Butler and its task made on the desktop. Every name and word here is invented.
 * MYSTICAL_DESKTOP names another checkout to be the desktop.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../shared/node/index.ts";
import { createSessions, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";

type Said = Record<string, any>;
/** As the app's native link fails (shared/node/link.ts). */
const failed = (code: "no_reply") => Object.assign(new Error(code), { code });
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, f: () => unknown, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; !f(); await nap(20)) if (Date.now() > end) assert.fail(`never came: ${what}`);
}

async function desk(t: TestContext, level = "admin") {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const p = spawn("python3", ["-B", `${root}contract/questions/desktop.py`, process.env["MYSTICAL_DESKTOP"] ?? root], { stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => { p.stdin.end(); p.kill(); });
  const wait = new Map<number, (m: Said) => void>();
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l) as Said; wait.get(m["n"])?.(m); });
  let n = 0;
  const tell = (what: string, x: Said = {}): Promise<any> => new Promise((ok, no) => {
    if (p.stdin.writableEnded) return; // a chat still looks around when its test is over
    const k = ++n;
    wait.set(k, (m) => (m["error"] ? no(new Error(m["error"])) : ok(m["ok"])));
    p.stdin.write(`${JSON.stringify({ n: k, do: what, ...x })}\n`);
  });
  const net = { loseReplyTo: "" }, sent: { path: string; body: any }[] = [];
  const NODE = (await tell("request", { method: "GET", path: "/node/info" })).body.id as string;
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    if (r.method === "POST") sent.push({ path: r.path, body: r.body });
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.loseReplyTo && r.path.endsWith(net.loseReplyTo)) { net.loseReplyTo = ""; throw failed("no_reply"); }
    return got;
  } } as unknown as NodeLink;
  const pairing = { self: async () => ({ deviceId: "f0".repeat(16), name: "Phone" }), list: async () => [{ id: NODE, name: "Studio", endpoint: { transport: "lan", host: "x", port: 1 } }] };
  const app = createMystical({ link: ruleless(withholdReceived(quietLink(wire))), pairing } as unknown as Parameters<typeof createMystical>[0]);
  const data = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v); }, removeItem: async (k) => { data.delete(k); }, getAllKeys: async () => [...data.keys()] };
  let key = 0;
  // Every wait is a hundredth of the app's, so its quiet tries are over in no time and a chat is looked at every 0.15 s.
  const sessions = createSessions({ app, storage, everyMs: 1000, newKey: () => `draft-${String(++key).padStart(6, "0")}`, clock: { now: Date.now, sleep: (ms) => nap(ms / 100) as Promise<void> } });
  await tell("level", { level });
  const open = async (chatId: string) => { const s = await sessions.session(NODE, chatId); await until("the chat", () => s.getSnapshot().link === "online"); return s; };
  const posts = (end: string) => sent.filter((x) => x.path.endsWith(end));
  const lane = async (id: string) => { const l = await sessions.chats(NODE); assert.ok(l.ok); return l.value.chats.find((c) => c.id === id)?.lane; };
  async function made() {
    const got = await sessions.start({ nodeId: NODE, project: "/shop", text: "Tidy the basket", confirm: async (s) => s.send({ shown: s.getSnapshot().mode.key }) });
    assert.ok(got.ok && got.sent);
    return open(got.chatId);
  }
  return { tell, net, posts, sessions, open, lane, made, NODE };
}
type Desk = Awaited<ReturnType<typeof desk>>;
const COLOUR = { question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] };
const asks = (d: Desk, id: string, questions: unknown[], chat?: string) => d.tell("agent", { chat, line: { type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } } });
const wants = (d: Desk, id: string, command: string, chat?: string) => d.tell("agent", { chat, line: { type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command, description: "An invented command" } } } });
const now = (s: ChatSession) => s.getSnapshot();
const card = (s: ChatSession) => now(s).cards[0]!;
/** What the agent's process was given as answers to its requests. */
const given = async (d: Desk, chat?: string) => JSON.stringify((await d.tell("heard", { chat })).claude.filter((x: Said) => x["type"] === "control_response"));

test("a question in an ordinary chat made here, while it is open: choices and own words, answered once, and gone", async (t) => {
  for (const level of ["run", "work", "admin"]) {
    const d = await desk(t, level), s = await d.made();
    await asks(d, "u-1", [COLOUR]);
    await until("the card", () => now(s).cards.length);
    assert.deepEqual([card(s).ref.card.kind, card(s).ref.card.questions?.[0]?.options.map((o) => o.label)], ["question", ["Red", "Blue"]]);
    const { key } = card(s), answer = [{ header: "Colour", labels: ["Blue"], notes: "the dark one" }];
    await Promise.all([s.answerQuestion(key, answer), s.answerQuestion(key, answer)]);
    await until("the card to go", () => !now(s).cards.length);
    await s.answerQuestion(key, answer);
    assert.deepEqual(d.posts("/respond").map((x) => x.body.request_id), ["u-1"], level);
    assert.match(await given(d), /Blue.*the dark one/);
  }
});

test("a Butler and its task made on the desktop, both waiting before the phone opens them", async (t) => {
  const d = await desk(t), { butler, task } = await d.tell("butler_chat");
  await d.tell("turn", { chat: butler, prompt: "How does the shop stand?" });
  await asks(d, "b-1", [COLOUR], butler);
  await d.tell("turn", { chat: task, prompt: "Tidy the basket" });
  await wants(d, "t-1", "rm basket.tmp", task);
  assert.deepEqual([await d.lane(butler), await d.lane(task)], ["ask", "ask"]);
  const b = await d.open(butler), w = await d.open(task);
  assert.deepEqual([card(b).ref.card.kind, card(b).ref.card.request_id, card(w).ref.card.kind, card(w).ref.card.request_id], ["question", "b-1", "permission", "t-1"]);
  // A question's answer can't reach the approval, nor an Allow the question, nor one chat's tap the other's card.
  await w.answerQuestion(card(w).key, [{ header: "Colour", labels: ["Blue"] }]);
  await w.answerQuestion(card(b).key, [{ header: "Colour", labels: ["Blue"] }]);
  await b.answerPermission(card(b).key, "allow");
  assert.equal(d.posts("/respond").length, 0);
  await until("both at rest", () => now(b).cards.length && now(w).cards.length && !now(b).busy && !now(w).busy);
  await b.answerQuestion(card(b).key, [{ header: "Colour", labels: ["Red"] }]);
  await w.answerPermission(card(w).key, "allow");
  await until("no cards", () => !now(b).cards.length && !now(w).cards.length);
  assert.deepEqual(d.posts("/respond").map((x) => x.body.request_id), ["b-1", "t-1"]);
  assert.match(await given(d, butler), /Red/);
  assert.match(await given(d, task), /"behavior": ?"allow"|"allow"/);
  assert.deepEqual([await d.lane(butler), await d.lane(task)], ["work", "work"], "nothing waits any more");
});

test("a Butler that wakes by itself and asks, in a chat that was idle and open; answered on the desktop, it goes and nothing is sent", async (t) => {
  const d = await desk(t), { butler } = await d.tell("butler_chat"), s = await d.open(butler);
  const { job } = await d.tell("turn", { chat: butler, prompt: "Task #1 finished." });
  await asks(d, "b-2", [COLOUR], butler);
  await until("the card", () => now(s).cards.length);
  const { key } = card(s);
  const there = await d.tell("there", { method: "POST", path: `/local/run/${job}/respond`, body: { request_id: "b-2", behavior: "allow", answers: [{ header: "Colour", labels: ["Red"] }] } });
  assert.equal(there.status, 200);
  await until("the card to go", () => !now(s).cards.length);
  await s.answerQuestion(key, [{ header: "Colour", labels: ["Blue"] }]);
  assert.equal(d.posts("/respond").length, 0);
  // The tap that is faster than the news.
  await asks(d, "b-3", [COLOUR], butler);
  await until("the next card", () => now(s).cards.length);
  const next = card(s).key;
  await d.tell("there", { method: "POST", path: `/local/run/${job}/respond`, body: { request_id: "b-3", behavior: "allow", answers: [{ header: "Colour", labels: ["Red"] }] } });
  await s.answerQuestion(next, [{ header: "Colour", labels: ["Blue"] }]);
  assert.equal(d.posts("/respond").length, 0, "answered elsewhere: nothing leaves");
});

test("an answer whose reply is lost is looked for and never sent again", async (t) => {
  const d = await desk(t), { butler } = await d.tell("butler_chat");
  await d.tell("turn", { chat: butler, prompt: "Go on" });
  await asks(d, "b-1", [COLOUR], butler);
  const s = await d.open(butler);
  d.net.loseReplyTo = "/respond";
  await s.answerQuestion(card(s).key, [{ header: "Colour", labels: ["Red"] }]);
  await until("the card to go", () => !now(s).cards.length && now(s).link === "online");
  await nap(400);
  assert.equal(d.posts("/respond").length, 1);
});

test("Mystical's own card (Codex): questions without a header each get their answer, repeated words and a skipped one too", async (t) => {
  const d = await desk(t), s = await d.made();
  const size = { question: "Which size?", options: [{ label: "Small" }, { label: "Large" }] };
  await d.tell("ask_user", { questions: [size, size, { question: "Which finish?", options: [{ label: "Matt" }] }, { question: "Which name?", options: [] }] });
  await until("the card", () => now(s).cards.length);
  const { key, ref } = card(s), headers = ref.card.questions!.map((q) => q.header);
  await s.answerQuestion(key, [{ header: headers[0]!, labels: ["Large"] }, { header: headers[1]!, labels: ["Small"] }, { header: headers[2]!, labels: [] }, { header: headers[3]!, labels: [], notes: "Willow" }]);
  await until("the card to go", () => !now(s).cards.length);
  const answers = [{ header: "Which size?", labels: ["Large"] }, { header: "Which size?", labels: ["Small"] }, { header: "Which finish?", labels: [] }, { header: "Which name?", labels: [], notes: "Willow" }];
  assert.deepEqual(d.posts("/respond").map((x) => x.body), [{ request_id: ref.card.request_id, behavior: "allow", answers }]);
  await nap(200);
  assert.ok(JSON.stringify((await d.tell("heard")).ask_user).includes(JSON.stringify('The user answered. For "Which size?": Large; For "Which size?": Small; For "Which name?": none of the options — Willow').slice(1, -1)));
  const run = await d.tell("there", { method: "GET", path: `/local/run/${ref.jobId}?cursor=0` });
  assert.deepEqual(run.body.events.find((e: Said) => e["type"] === "question_answered").answers, answers, "on record as sent");
});
