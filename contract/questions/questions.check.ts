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
import { createButlerClient, createButlerDesk } from "../../shared/butler/index.ts";
import { detailsOf, guidanceOf } from "../../shared/cardDetails/index.ts";
import { createMystical, onPlace, placeName, placeNote, placeOfTurn, withholdReceived, type Card, type NodeLink } from "../../shared/node/index.ts";
import { askBack } from "../../shared/sessions/asked.ts";
import { asking, createSessions, type ChatSession, type KeyValue } from "../../shared/sessions/index.ts";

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
  const others: { id: string; name: string }[] = [], net = { loseReplyTo: "" }, sent: { path: string; body: any }[] = [];
  const NODE = (await tell("request", { method: "GET", path: "/node/info" })).body.id as string;
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    if (r.method === "POST") sent.push({ path: r.path, body: r.body });
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.loseReplyTo && r.path.endsWith(net.loseReplyTo)) { net.loseReplyTo = ""; throw failed("no_reply"); }
    return got;
  } } as unknown as NodeLink;
  const pairing = { self: async () => ({ deviceId: "f0".repeat(16), name: "Phone" }), list: async () => [{ id: NODE, name: "Pantry" }, ...others].map((m) => ({ ...m, endpoint: { transport: "lan", host: "x", port: 1 } })) };
  const link = ruleless(withholdReceived(quietLink(wire)));
  const app = createMystical({ link, pairing } as unknown as Parameters<typeof createMystical>[0]);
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
  const board = async (chatId: string) => {
    const b = createButlerDesk({ desktop: app.desktop(NODE), butler: createButlerClient(link, NODE), deviceId: "f0".repeat(16), chatId, madeHere: () => false, clock: { now: Date.now, sleep: (ms) => nap(ms) as Promise<void> } });
    await b.open();
    return b;
  };
  /** Nothing went out but the read that is a POST: what a chat is set to. */
  const quiet = () => assert.deepEqual(sent.filter((x) => !x.path.endsWith("/session/settings") || Object.keys(x.body).join() !== "session_id"), []);
  return { tell, net, posts, sessions, open, lane, made, NODE, others, quiet, board };
}
type Desk = Awaited<ReturnType<typeof desk>>;
const COLOUR = { question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] };
const asks = (d: Desk, id: string, questions: unknown[], chat?: string) => d.tell("agent", { chat, line: { type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } } });
const wants = (d: Desk, id: string, command: string, chat?: string) => d.tell("agent", { chat, line: { type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command, description: "An invented command" } } } });
async function says(d: Desk, text: string, chat?: string, over = true) {
  await d.tell("agent", { chat, line: { type: "assistant", message: { id: `m-${text.length}`, content: [{ type: "text", text }] } } });
  await d.tell("agent", { chat, line: { type: "result", result: text, total_cost_usd: 0 } });
  if (over) await d.tell("over", { chat });
}
const now = (s: ChatSession) => s.getSnapshot();
const card = (s: ChatSession) => now(s).cards[0]!;
const WAYS = "I can do it two ways.\n\nA) Rewrite it\nB) Patch it\n\nWhich one do you prefer?";
/** What the agent's process was given as answers to its requests. */
const given = async (d: Desk, chat?: string) => JSON.stringify((await d.tell("heard", { chat })).claude.filter((x: Said) => x["type"] === "control_response"));

test("a question in an ordinary chat made here, while it is open: choices and own words, answered once, and gone", async (t) => {
  for (const level of ["run", "work", "admin"]) {
    const d = await desk(t, level), s = await d.made();
    await asks(d, "u-1", [COLOUR]);
    await until("the card", () => now(s).cards.length);
    assert.deepEqual([card(s).ref.card.kind, card(s).ref.card.questions?.[0]?.options.map((o) => o.label), now(s).asked ?? null], ["question", ["Red", "Blue"], null]);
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

test("a Yes to an answer's last words is a message and never allows anything", async (t) => {
  const d = await desk(t), s = await d.made(), chat = s.chatId;
  await says(d, "The file is left over. Shall I remove it?", chat);
  await until("the question", () => now(s).asked);
  const { key } = now(s).asked!, before = d.posts("/run").length;
  await d.tell("turn", { chat, prompt: "Go on" });
  await wants(d, "p-1", "rm basket.tmp", chat);
  assert.equal(await s.reply(key, "Yes"), false, "an approval waits there by now");
  await until("the approval", () => now(s).cards.length);
  assert.equal(now(s).asked, null, "never beside a card");
  assert.equal(await s.reply(key, "Yes"), false);
  assert.deepEqual([d.posts("/respond").length, d.posts("/run").length, (await d.tell("heard", { chat })).pending], [0, before, 1]);
  await s.answerPermission(card(s).key, "deny");
  await says(d, "It stays. Shall I go on?", chat);
  await until("the next question", () => now(s).asked);
  assert.equal(await s.reply(now(s).asked!.key, "Yes"), true);
  const { body } = d.posts("/run").at(-1)!;
  assert.deepEqual([body.prompt, "behavior" in body, "request_id" in body, "answers" in body, d.posts("/respond").length], ["Yes", false, false, false, 1]);
});

test("a question in an answer's last words: shown, in the Needs you lane, a reply is one message, and it is no card", async (t) => {
  for (const [level, kind] of [["run", "made"], ["work", "made"], ["admin", "made"], ["admin", "butler"]] as const) {
    const d = await desk(t, level), s = kind === "made" ? await d.made() : await d.open((await d.tell("butler_chat")).butler), chat = s.chatId;
    if (kind === "butler") await d.tell("turn", { chat, prompt: "Go on" });
    await says(d, WAYS, chat);
    await until(`the question (${level}, ${kind})`, () => now(s).asked);
    const q = now(s).asked!;
    assert.deepEqual([q.question, q.options, now(s).cards], ["Which one do you prefer?", ["A · Rewrite it", "B · Patch it"], []]);
    assert.equal(await d.lane(chat), "ask");
    const before = d.posts("/run").length;
    await s.answerPermission(q.key, "allow");
    await s.answerQuestion(q.key, [{ header: "", labels: [q.options[1]!] }]);
    assert.deepEqual([d.posts("/respond").length, d.posts("/run").length], [0, before], "its key opens no card");
    s.setDraft("half a thought");
    assert.equal(await s.reply(q.key, q.options[1]!), false);
    assert.equal(now(s).draft.text, "half a thought");
    s.setDraft("");
    const [one, two] = await Promise.all([s.reply(q.key, q.options[1]!), s.reply(q.key, q.options[1]!)]);
    assert.deepEqual([one, two, now(s).asked, now(s).draft.text], [true, false, null, ""]);
    assert.deepEqual(d.posts("/run").slice(before).map((x) => x.body.prompt), ["B · Patch it"]);
    assert.equal(await s.reply(q.key, q.options[1]!), false, "a stale key");
    assert.equal(await d.lane(chat), "work");
  }
});

test("such a question answered on the desktop first: the reply isn't sent", async (t) => {
  const d = await desk(t), s = await d.made(), chat = s.chatId;
  await says(d, WAYS, chat);
  await until("the question", () => now(s).asked);
  const { key } = now(s).asked!, before = d.posts("/run").length;
  await d.tell("turn", { chat, prompt: "A · Rewrite it" });
  assert.equal(await s.reply(key, "B · Patch it"), false);
  assert.equal(d.posts("/run").length, before);
  await until("the new turn", () => now(s).turn.state === "live" && !now(s).asked);
  assert.equal(now(s).draft.text, "");
});

test("a reply whose own answer is lost stays one message", async (t) => {
  const d = await desk(t), s = await d.made();
  await says(d, WAYS, s.chatId);
  await until("the question", () => now(s).asked);
  const before = (await d.tell("heard", { chat: s.chatId })).turns;
  d.net.loseReplyTo = "/run";
  await s.reply(now(s).asked!.key, "A · Rewrite it");
  await until("the turn", () => now(s).turn.state === "live" && !now(s).draft.text);
  assert.equal((await d.tell("heard", { chat: s.chatId })).turns, before + 1);
});

test("dropping it starts nothing, and the desktop stops waiting too", async (t) => {
  const d = await desk(t), s = await d.made();
  await says(d, "All tests pass. Shall I commit it?", s.chatId);
  await until("the question", () => now(s).asked);
  assert.deepEqual(now(s).asked!.options, ["Yes", "No"]);
  const before = d.posts("/run").length;
  await s.dropAsked(now(s).asked!.key);
  assert.equal(now(s).asked, null);
  assert.deepEqual([d.posts("/run").length, d.posts("/dismiss-ask").length, await d.lane(s.chatId)], [before, 1, "idle"]);
});

test("the phone reads such a question as the dashboard does", async () => {
  const at = "../../bridge/dashboard/web/src/lib/askback.ts"; // by a name tsc doesn't follow: the dashboard is typed by its own, looser rules
  const { askBack: theirs } = (await import(at)) as { askBack: typeof askBack };
  for (const x of [WAYS, "Done. Want me to push it, or leave it?", "Commit it now?", "Is it?\nNo.", "What should it be called?", `${"word ".repeat(60)}?`, "**A · One**: x\n**B · Two**: y\nWhich?", "", "- 1. Red (warm)\n- 2. Blue\n\nWhich?"]) assert.deepEqual(askBack(x), theirs(x), x);
});

// ── Which machine a card is for. "Pantry" is paired; the others only exist in rows. ──

const CELLAR = "ce".repeat(16), SHED = "5e".repeat(16);
/** The title and the line under it, as the card's screen makes them (mobile/src/sessions/Cards.tsx). */
const reads = (v: { ref: { card: Card }; place?: Parameters<typeof asking>[2] }) => { const a = asking(v.ref.card, "Pantry", v.place); return { title: a.title, where: a.where ?? "", body: a.body }; };

test("a command's card names the machine its own turn runs on, and only when that is known", async (t) => {
  const d = await desk(t), at = async (runtime: string | null, id: string) => {
    const { task } = await d.tell("butler_chat");
    await d.tell("runs_on", { runtime });
    await d.tell("turn", { chat: task, prompt: "Tidy" });
    await wants(d, id, "rm basket.tmp && ls -la", task);
    const s = await d.open(task);
    await until("the card", () => now(s).cards.length);
    return s;
  };
  for (const [i, runtime] of [null, "claude:2", "acp:codex", `node:${d.NODE}`].entries()) assert.deepEqual(reads(card(await at(runtime, `h-${i}`))), { title: "Run this command on Pantry?", where: "", body: "rm basket.tmp && ls -la" }, String(runtime));

  const far = await at(`node:${CELLAR}`, "f-1");
  await nap(100);
  assert.equal(reads(card(far)).title, "Run this command on another machine?");
  assert.match(reads(card(far)).where, /not for Pantry, which only passes your answer on\. This phone has no name/);
  assert.equal(reads(card(far)).body, "rm basket.tmp && ls -la", "the whole command stays");

  // Paired with this phone too: then it has a name of its own for that very id. Two machines stay two.
  d.others.push({ id: CELLAR, name: "Cellar" }, { id: SHED, name: "Pantry" });
  const cellar = await at(`node:${CELLAR}`, "f-2"), twin = await at(`node:${SHED}`, "f-3");
  await until("the names", () => /Cellar/.test(reads(card(cellar)).title) && /called/.test(reads(card(twin)).title));
  assert.equal(reads(card(cellar)).title, "Run this command on Cellar?");
  assert.equal(reads(card(twin)).title, "Run this command on another machine called Pantry?");

  for (const [i, odd] of ["node:", "node:a b", "cloud:7", ""].entries()) {
    const r = reads(card(await at(odd, `u-${i}`)));
    assert.equal(r.title, "Run this command?", odd);
    assert.match(r.where, /hasn't said which machine/);
  }
  d.quiet();
});

test("it is the asking turn's machine: not the one before it, nor where the chat goes next", async (t) => {
  const d = await desk(t), { task } = await d.tell("butler_chat");
  d.others.push({ id: CELLAR, name: "Cellar" });
  await d.tell("runs_on", { runtime: `node:${CELLAR}` });
  await d.tell("turn", { chat: task, prompt: "One" });
  await says(d, "Done.", task);
  await d.tell("runs_on", { runtime: null });
  await d.tell("turn", { chat: task, prompt: "Two" });
  await wants(d, "s-1", "ls", task);
  await d.tell("moves", { chat: task, node: CELLAR });
  const s = await d.open(task);
  await until("the card", () => now(s).cards.length);
  await nap(100);
  assert.equal(reads(card(s)).title, "Run this command on Pantry?");
  d.quiet();
});

test("a turn begun on this phone: its row is looked up once it asks, and at run it stays not known", async (t) => {
  const d = await desk(t);
  d.others.push({ id: CELLAR, name: "Cellar" });
  await d.tell("runs_on", { runtime: `node:${CELLAR}` });
  const s = await d.made();
  await wants(d, "o-1", "ls");
  await until("the machine", () => now(s).cards.length && /Cellar/.test(reads(card(s)).title));

  const low = await desk(t, "run");
  await low.tell("runs_on", { runtime: `node:${CELLAR}` });
  const own = await low.made();
  await wants(low, "o-2", "ls");
  await until("the card", () => now(own).cards.length);
  await nap(100);
  assert.equal(reads(card(own)).title, "Run this command?");
  assert.match(reads(card(own)).where, /It may not be Pantry/);
});

test("the same card opened from a Butler's board", async (t) => {
  const d = await desk(t);
  await d.tell("knows", { machines: [{ id: CELLAR, name: "Cel\u202elar" }] });
  const open = async (node: string, runtime: string | null, id: string) => {
    const { butler, task } = await d.tell("butler_chat", { node });
    await d.tell("runs_on", { runtime });
    await d.tell("turn", { chat: task, prompt: "Tidy" });
    await wants(d, id, "rm basket.tmp", task);
    const b = await d.board(butler), seen = b.getSnapshot(), row = seen.board?.tasks[0];
    assert.ok(row, `${seen.link} ${JSON.stringify(seen.problem)} ${seen.notice?.text}`);
    await b.openCard(row, row.cards[0]!);
    const c = b.getSnapshot().card;
    assert.ok(c, b.getSnapshot().notice?.text);
    return reads(c);
  };
  assert.equal((await open("", null, "b-1")).title, "Run this command on Pantry?");
  assert.equal((await open(CELLAR, `node:${CELLAR}`, "b-2")).title, "Run this command on Cel lar?", "nothing in a name can turn the line around");
  // The board's name is for its own machine only, and it says nothing of a turn that runs elsewhere.
  assert.equal((await open(CELLAR, `node:${SHED}`, "b-3")).title, "Run this command on another machine?");
  assert.equal((await open(CELLAR, null, "b-4")).title, "Run this command on Pantry?");
  assert.equal((await open(SHED, `node:${SHED}`, "b-5")).title, "Run this command on another machine?", "the start of an id is no name");
  d.quiet();
});

test("the other words on a card follow the same machine, and what must be done on Pantry still says Pantry", () => {
  const far = placeOfTurn(`node:${CELLAR}`, "aa", () => "Cellar"), lost = placeOfTurn(undefined, "aa"), here = placeOfTurn(null, "aa");
  assert.deepEqual([here, far, lost].map((p) => [onPlace(p, "Pantry"), placeName(p, "Pantry"), placeNote(p, "Pantry") === null]),
    [[" on Pantry", "Pantry", true], [" on Cellar", "Cellar", false], ["", "the machine this turn runs on", false]]);
  const base = { request_id: "r", kind: "permission", tool_name: "Edit", summary: "a.ts", input: { file_path: "a.ts" } } as Card;
  assert.deepEqual([here, far, lost].map((p) => asking(base, "Pantry", p).title), ["Allow Edit on Pantry?", "Allow Edit on Cellar?", "Allow Edit?"]);
  assert.equal(asking(base, "Pantry").title, "Allow Edit?", "left out, it isn't known");
  const part = { ...base, tool_name: "Bash", input: { command: "ls" }, cmd: { complete: false, digest: "d" } } as Card;
  assert.match(asking(part, "Pantry", far).warn ?? "", /Read it on Pantry/);
  for (const p of [here, far, lost]) assert.match(detailsOf(part, "Pantry", false, p).refuse ?? "", /Only part of this command.*decide on Pantry/, "no guard depends on the machine");
  const apps = { request_id: "c", kind: "question", questions: [{ header: "Computer", question: "Let it?", options: [{ label: "Allow apps" }, { label: "Deny" }], computer: { apps: [{ name: "Notes", tier: "full" }], why: "" } }] } as unknown as Card;
  const g = guidanceOf(apps, "Pantry", far)!;
  assert.match(g.title, /control apps on Cellar$/);
  assert.match(g.steps.join(" "), /in Mystical on Pantry.*Stay near Cellar/);
  assert.doesNotMatch(guidanceOf(apps, "Pantry", lost)!.title, /Pantry/);
});
