/**
 * node --import ./shared/themes/extless.mjs --test contract/questions/questions.check.ts
 *
 * What an agent asks, from the desktop's own handlers (desktop.py) to what the phone's chat shows, and the answer back:
 * an ordinary chat this phone made, and a Butler and its task made on the desktop. Every name and word here is invented.
 * MYSTICAL_DESKTOP names another checkout to be the desktop.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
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
  const others: { id: string; name: string }[] = [], net: { loseReplyTo: string; late?: (path: string) => Promise<void> | undefined; edit?: (path: string, body: any) => void } = { loseReplyTo: "" }, sent: { path: string; body: any }[] = [];
  const NODE = (await tell("request", { method: "GET", path: "/node/info" })).body.id as string;
  const wire = { async request(r: { method: string; path: string; body?: unknown }) {
    if (r.method === "POST") sent.push({ path: r.path, body: r.body });
    const got = await tell("request", { method: r.method, path: r.path, body: r.body });
    if (net.loseReplyTo && r.path.endsWith(net.loseReplyTo)) { net.loseReplyTo = ""; throw failed("no_reply"); }
    net.edit?.(r.path, got.body);
    await net.late?.(r.path);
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
  const posts = (end: string) => sent.filter((x) => x.path.endsWith(end)), prompts = () => sent.filter((x) => /\/api\/(run|send)$/.test(x.path));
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
  return { tell, net, posts, prompts, sessions, open, lane, made, NODE, others, quiet, board };
}
type Desk = Awaited<ReturnType<typeof desk>>;
/** A reply to prose is a message like any other, so it needs a desktop that holds one to its place. On an older one nothing is sent: sendPlace.check.ts, P12d. */
const held = { skip: existsSync(`${process.env["MYSTICAL_DESKTOP"] ?? fileURLToPath(new URL("../..", import.meta.url))}/bridge/run_target.py`) ? false : "MYSTICAL_DESKTOP names no desktop with run_target" };
/** With the tap goes the place on the screen. */
async function placeOf(s: ChatSession): Promise<{ place: string }> { await until("where it runs", () => now(s).place?.state === "known"); const { place } = now(s); assert.ok(place?.state === "known"); return { place: place.key }; }
/**
 * The question in an answer's last words, once it stays. It shows as soon as the answer is there, while the turn still winds down. When that
 * ends it is off the screen until the chat was read again, and a tap from before that read is held back. Where the chat runs is asked last of all.
 */
async function settled(s: ChatSession) {
  await until("the question, after the turn's end was read", () => { const n = now(s); return n.turn.state === "ended" && n.asked && n.place?.state === "known" && !n.busy; });
  return { q: now(s).asked!, at: await placeOf(s) };
}
/** Holds back what the desktop said to the first read that `which` names, until it is let go. */
function holds(d: Desk, which: (path: string) => boolean) {
  const { late } = d.net, h = { held: false, go: () => {} };
  d.net.late = (path) => { if (h.held || !which(path)) return late?.(path); h.held = true; return new Promise((r) => { h.go = r; }); };
  return h;
}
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

test("a Yes to an answer's last words is a message and never allows anything", held, async (t) => {
  const d = await desk(t), s = await d.made(), chat = s.chatId;
  await says(d, "The file is left over. Shall I remove it?", chat);
  const { q: { key }, at } = await settled(s), before = d.prompts().length;
  await d.tell("turn", { chat, prompt: "Go on" });
  await wants(d, "p-1", "rm basket.tmp", chat);
  assert.equal(await s.reply(key, "Yes", at), false, "an approval waits there by now");
  await until("the approval", () => now(s).cards.length);
  assert.equal(now(s).asked, null, "never beside a card");
  assert.equal(await s.reply(key, "Yes", at), false);
  assert.deepEqual([d.posts("/respond").length, d.prompts().length, (await d.tell("heard", { chat })).pending], [0, before, 1]);
  await s.answerPermission(card(s).key, "deny");
  await says(d, "It stays. Shall I go on?", chat);
  const next = await settled(s);
  assert.equal(await s.reply(next.q.key, "Yes", next.at), true);
  const { body } = d.prompts().at(-1)!;
  assert.deepEqual([body.prompt, "behavior" in body, "request_id" in body, "answers" in body, d.posts("/respond").length], ["Yes", false, false, false, 1]);
});

test("a question in an answer's last words: shown, in the Needs you lane, a reply is one message, and it is no card", held, async (t) => {
  for (const [level, kind] of [["run", "made"], ["work", "made"], ["admin", "made"], ["admin", "butler"]] as const) {
    const d = await desk(t, level), s = kind === "made" ? await d.made() : await d.open((await d.tell("butler_chat")).butler), chat = s.chatId;
    if (kind === "butler") await d.tell("turn", { chat, prompt: "Go on" });
    await says(d, WAYS, chat);
    const { q, at } = await settled(s);
    assert.deepEqual([q.question, q.options, now(s).cards], ["Which one do you prefer?", ["A · Rewrite it", "B · Patch it"], []]);
    assert.equal(await d.lane(chat), "ask");
    const before = d.prompts().length;
    await s.answerPermission(q.key, "allow");
    await s.answerQuestion(q.key, [{ header: "", labels: [q.options[1]!] }]);
    assert.deepEqual([d.posts("/respond").length, d.prompts().length], [0, before], "its key opens no card");
    s.setDraft("half a thought");
    assert.equal(await s.reply(q.key, q.options[1]!, at), false);
    assert.equal(now(s).draft.text, "half a thought");
    s.setDraft("");
    const [one, two] = await Promise.all([s.reply(q.key, q.options[1]!, at), s.reply(q.key, q.options[1]!, at)]);
    assert.deepEqual([one, two, now(s).asked, now(s).draft.text], [true, false, null, ""]);
    assert.deepEqual(d.prompts().slice(before).map((x) => x.body.prompt), ["B · Patch it"]);
    assert.equal(await s.reply(q.key, q.options[1]!, at), false, "a stale key");
    assert.equal(await d.lane(chat), "work");
  }
});

test("such a question answered on the desktop first: the reply isn't sent", held, async (t) => {
  const d = await desk(t), s = await d.made(), chat = s.chatId;
  await says(d, WAYS, chat);
  const { q: { key }, at } = await settled(s), before = d.prompts().length;
  await d.tell("turn", { chat, prompt: "A · Rewrite it" });
  assert.equal(await s.reply(key, "B · Patch it", at), false);
  assert.equal(d.prompts().length, before);
  await until("the new turn", () => now(s).turn.state === "live" && !now(s).asked);
  assert.equal(now(s).draft.text, "");
});

/** A chat whose newest answer ended in a question, on screen while its turn hasn't ended yet. */
async function windingDown(t: TestContext) {
  const d = await desk(t), s = await d.made(), chat = s.chatId;
  await says(d, WAYS, chat, false);
  await until("the question, before the turn's end", () => now(s).asked && now(s).turn.lingering && now(s).place?.state === "known");
  /** Every prompt the desktop has started a turn for, in this chat. */
  const ran = async () => (await d.tell("there", { method: "GET", path: `/local/sessions/${chat}` })).body.turns.map((x: Said) => x["prompt"]) as string[];
  return { d, s, chat, ran, q: now(s).asked!, at: await placeOf(s) };
}
const PICK = "A · Rewrite it", TWO = ["Tidy the basket", PICK];

test("a reply whose own answer is lost stays one message", held, async (t) => {
  const { d, s, chat, ran, q } = await windingDown(t);
  await d.tell("over", { chat });
  const { q: same, at } = await settled(s);
  assert.deepEqual([same, await ran()], [q, ["Tidy the basket"]]);
  d.net.loseReplyTo = "/api/send";
  assert.equal(await s.reply(same.key, PICK, at), false);
  const took = async () => { const n = now(s); return [n.turn.state, n.busy, n.link, n.notice?.text, n.draft, d.prompts().length, n.place?.state, await ran()]; };
  const begun = () => until("the turn", () => now(s).turn.state === "live" && !now(s).busy && now(s).link === "online").catch(async (e) => { throw new Error(`${e.message} now: ${JSON.stringify(await took())}`); });
  await begun();
  assert.equal(d.net.loseReplyTo, "", "its answer was the lost one");
  // Its words wait in the message box, as nobody can tell whose those in the chat are. Nothing sends them again: not a chat read anew, nor another tap.
  const once = async (when: string) => {
    assert.deepEqual([await ran(), d.posts("/send").map((x) => [x.body.session_id, x.body.prompt]), now(s).asked, now(s).draft.text, !!now(s).draft.unsure], [TWO, [[chat, PICK]], null, PICK, true], when);
  };
  await once("at first");
  for (const when of ["read again", "and once more"]) {
    await d.sessions.suspend();
    await d.sessions.resume();
    await begun();
    await once(when);
    assert.equal(await s.reply(same.key, PICK, at), false);
    await once(`${when}, and tapped`);
  }
});

test("when the turn of an answer ends, its question is away until the chat was read again, and then it is the same one", held, async (t) => {
  const { d, s, chat, ran, q, at } = await windingDown(t), reread = holds(d, (p) => p.includes(`/sessions/${chat}?cursor=`));
  await d.tell("over", { chat });
  await until("the read after the turn's end", () => reread.held);
  assert.deepEqual([now(s).turn.state, now(s).asked, now(s).place, now(s).cards], ["ended", null, null, []]);
  assert.equal(await s.reply(q.key, PICK, at), false);
  assert.deepEqual([d.posts("/send").length, now(s).draft.text, now(s).notice?.text], [0, "", "That question is no longer open. Nothing was sent."]);
  reread.go();
  const back = await settled(s);
  assert.deepEqual([back, await ran()], [{ q, at }, ["Tidy the basket"]], "the same question, for the same place");
  assert.equal(await s.reply(back.q.key, PICK, back.at), true);
  assert.deepEqual([await ran(), d.posts("/send").map((x) => [x.body.session_id, x.body.prompt])], [TWO, [[chat, PICK]]]);
});

test("a tap that the read at the turn's end overtakes sends nothing, and the same reply goes once when it is tapped again", held, async (t) => {
  const { d, s, chat, ran, q, at } = await windingDown(t), look = holds(d, (p) => p.includes(`/sessions/${chat}?tail=1`));
  const tap = s.reply(q.key, PICK, at);
  await until("the tap's own look", () => look.held);
  await d.tell("over", { chat });
  await until("the question, read again under the tap", () => now(s).turn.state === "ended" && now(s).asked && now(s).place?.state === "known");
  look.go();
  assert.equal(await tap, false);
  assert.deepEqual([d.posts("/send").length, now(s).draft.text, now(s).notice?.text], [0, "", "The chat was read again before your reply left. Nothing was sent."]);
  const back = await settled(s);
  assert.deepEqual([back, await ran()], [{ q, at }, ["Tidy the basket"]], "the same reply is there to tap, for the same place");
  assert.equal(await s.reply(back.q.key, PICK, back.at), true);
  assert.equal(await s.reply(back.q.key, PICK, back.at), false);
  assert.deepEqual([await ran(), d.posts("/send").map((x) => [x.body.session_id, x.body.prompt])], [TWO, [[chat, PICK]]]);
});

test("dropping it starts nothing, and the desktop stops waiting too", async (t) => {
  const d = await desk(t), s = await d.made();
  await says(d, "All tests pass. Shall I commit it?", s.chatId);
  await until("the question, after the turn's end was read", () => now(s).turn.state === "ended" && now(s).asked); // no place: an older desktop never says one
  assert.deepEqual(now(s).asked!.options, ["Yes", "No"]);
  const before = d.prompts().length;
  await s.dropAsked(now(s).asked!.key);
  assert.equal(now(s).asked, null);
  assert.deepEqual([d.prompts().length, d.posts("/dismiss-ask").length, await d.lane(s.chatId)], [before, 1, "idle"]);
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
  for (const [i, runtime] of [null, "claude:2", "acp:codex"].entries()) assert.deepEqual(reads(card(await at(runtime, `h-${i}`))), { title: "Run this command on Pantry?", where: "", body: "rm basket.tmp && ls -la" }, String(runtime));

  const far = await at(`node:${CELLAR}`, "f-1");
  await nap(100);
  assert.equal(reads(card(far)).title, "Run this command via another machine?");
  assert.match(reads(card(far)).where, /Pantry got this from another machine, which this phone has no name for/);
  assert.equal(reads(card(far)).body, "rm basket.tmp && ls -la", "the whole command stays");

  // Paired with this phone too: then it has a name of its own for that very id. Two machines stay two.
  d.others.push({ id: CELLAR, name: "Cellar" }, { id: SHED, name: "Pantry" });
  const cellar = await at(`node:${CELLAR}`, "f-2"), twin = await at(`node:${SHED}`, "f-3");
  await until("the names", () => /Cellar/.test(reads(card(cellar)).title) && /called/.test(reads(card(twin)).title));
  assert.equal(reads(card(cellar)).title, "Run this command via Cellar?");
  assert.equal(reads(card(twin)).title, "Run this command via another machine called Pantry?");

  for (const [i, odd] of ["node:", "node:a b", `node:${d.NODE}`, "cloud:7", ""].entries()) {
    const r = reads(card(await at(odd, `u-${i}`)));
    assert.equal(r.title, "Run this command?", odd);
    assert.match(r.where, /hasn't said which machine/);
  }
  d.quiet();
});

test("it is the asking turn's machine and not the one before it, and a chat set to another machine makes a turn of the desktop's own doubtful", async (t) => {
  const d = await desk(t), { task } = await d.tell("butler_chat");
  d.others.push({ id: CELLAR, name: "Cellar" });
  await d.tell("runs_on", { runtime: `node:${CELLAR}` });
  await d.tell("turn", { chat: task, prompt: "One" });
  await says(d, "Done.", task);
  await d.tell("runs_on", { runtime: null });
  await d.tell("turn", { chat: task, prompt: "Two" });
  await wants(d, "s-1", "ls", task);
  const s = await d.open(task);
  await until("the card", () => now(s).cards.length);
  await nap(100);
  assert.equal(reads(card(s)).title, "Run this command on Pantry?");
  await d.sessions.suspend();
  await d.tell("moves", { chat: task, node: CELLAR }); // the desktop refuses it under a turn, so together they can't be right
  await d.sessions.resume();
  await until("the card", () => now(s).cards.length);
  assert.equal(reads(card(s)).title, "Run this command?");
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
  assert.equal((await open(CELLAR, `node:${CELLAR}`, "b-2")).title, "Run this command via Cel lar?", "nothing in a name can turn the line around");
  // The board's name is for its own machine only, and it says nothing of a turn that runs elsewhere.
  assert.equal((await open(CELLAR, `node:${SHED}`, "b-3")).title, "Run this command via another machine?");
  assert.equal((await open(CELLAR, null, "b-4")).title, "Run this command on Pantry?");
  assert.equal((await open(SHED, `node:${SHED}`, "b-5")).title, "Run this command via another machine?", "the start of an id is no name");
  d.quiet();
});

test("the other words on a card follow the same machine, and what must be done on Pantry still says Pantry", () => {
  const far = placeOfTurn({ runtime: `node:${CELLAR}` }, "aa", () => "Cellar"), lost = placeOfTurn({}, "aa"), here = placeOfTurn({ runtime: null }, "aa");
  assert.deepEqual([here, far, lost].map((p) => [onPlace(p, "Pantry"), placeName(p, "Pantry"), placeNote(p, "Pantry") === null]),
    [[" on Pantry", "Pantry", true], [" via Cellar", "the machine this turn runs on", false], ["", "the machine this turn runs on", false]]);
  const base = { request_id: "r", kind: "permission", tool_name: "Edit", summary: "a.ts", input: { file_path: "a.ts" } } as Card;
  assert.deepEqual([here, far, lost].map((p) => asking(base, "Pantry", p).title), ["Allow Edit on Pantry?", "Allow Edit via Cellar?", "Allow Edit?"]);
  assert.equal(asking(base, "Pantry").title, "Allow Edit?", "left out, it isn't known");
  const part = { ...base, tool_name: "Bash", input: { command: "ls" }, cmd: { complete: false, digest: "d" } } as Card;
  assert.match(asking(part, "Pantry", far).warn ?? "", /Read it on Pantry/);
  for (const p of [here, far, lost]) assert.match(detailsOf(part, "Pantry", false, p).refuse ?? "", /Only part of this command.*decide on Pantry/, "no guard depends on the machine");
  const apps = { request_id: "c", kind: "question", questions: [{ header: "Computer", question: "Let it?", options: [{ label: "Allow apps" }, { label: "Deny" }], computer: { apps: [{ name: "Notes", tier: "full" }], why: "" } }] } as unknown as Card;
  const g = guidanceOf(apps, "Pantry", far)!;
  assert.match(g.title, /control apps via Cellar$/);
  assert.match(g.steps.join(" "), /in Mystical on Pantry.*Stay near the machine this turn runs on/);
  assert.doesNotMatch(guidanceOf(apps, "Pantry", lost)!.title, /Pantry/);
});

/** Holds back what the phone looks up about a card's turn until the check lets it in, one by one. */
function lookups(d: Desk) {
  const held: (() => void)[] = [];
  d.net.late = (path) => (/\/sessions\/[^/]+\?cursor=1000000000/.test(path) ? new Promise<void>((go) => { held.push(go); }) : undefined);
  return held;
}
const title = (s: ChatSession) => reads(card(s)).title;
/** A chat of this phone's whose turn runs elsewhere and asks, with the look for its machine still out. */
async function asksFar(d: Desk) {
  d.others.push({ id: CELLAR, name: "Cellar" });
  await d.tell("runs_on", { runtime: `node:${CELLAR}` });
  const held = lookups(d), s = await d.made();
  await wants(d, "l-1", "ls");
  await until("the look", () => held.length === 1 && now(s).cards.length);
  assert.equal(title(s), "Run this command?");
  return { held, s };
}

test("a machine that comes in late is for the card it was looked up for, and no other", async (t) => {
  await t.test("lowered to run meanwhile: the same turn's row and card are made anew, and stay not known", async (t) => {
    const d = await desk(t), { held, s } = await asksFar(d), key = card(s).key;
    await d.tell("level", { level: "run" });
    await d.sessions.chats(d.NODE);
    await until("the card again", () => now(s).history === "last_turn" && now(s).cards.length && card(s).key !== key);
    held.shift()!();
    await nap(150);
    assert.equal(title(s), "Run this command?");
    assert.equal(d.posts("/respond").length, 0);
  });
  await t.test("another request of the same turn has a look of its own", async (t) => {
    const d = await desk(t), { held, s } = await asksFar(d);
    await d.tell("there", { method: "POST", path: `/local/run/${card(s).ref.jobId}/respond`, body: { request_id: "l-1", behavior: "deny" } });
    await wants(d, "l-2", "ls -la");
    await until("its look", () => held.length === 2 && card(s)?.ref.card.request_id === "l-2");
    held.shift()!();
    await nap(150);
    assert.equal(title(s), "Run this command?");
    held.shift()!();
    await until("its machine", () => title(s) === "Run this command via Cellar?");
    assert.equal(d.posts("/respond").length, 0);
  });
  await t.test("the turn ended and another one asks", async (t) => {
    const d = await desk(t), { held, s } = await asksFar(d);
    await says(d, "Done.", s.chatId);
    await d.tell("runs_on", { runtime: null });
    await d.tell("turn", { chat: s.chatId, prompt: "Two" });
    await wants(d, "l-1", "ls", s.chatId);
    await d.sessions.suspend(); await d.sessions.resume();
    await until("the other turn's card", () => now(s).cards.length && title(s) === "Run this command on Pantry?");
    for (const go of held.splice(0)) go();
    await nap(150);
    assert.equal(title(s), "Run this command on Pantry?");
    assert.equal(d.posts("/respond").length, 0);
  });
  await t.test("the app was away, or this desktop's pairing ended", async (t) => {
    const d = await desk(t), { held, s } = await asksFar(d);
    await d.sessions.suspend();
    held.shift()!();
    await nap(100);
    assert.equal(now(s).cards.length, 0);
    const e = await desk(t), far = await asksFar(e);
    await e.sessions.forget(e.NODE);
    const was = JSON.stringify(now(far.s).cards.map((c) => reads(c)));
    far.held.shift()!();
    await nap(100);
    assert.equal(JSON.stringify(now(far.s).cards.map((c) => reads(c))), was);
    assert.equal(d.posts("/respond").length + e.posts("/respond").length, 0);
  });
});

test("a look that names another chat, lacks the turn or lacks the key says nothing; an empty value is the desktop itself", async (t) => {
  const cases: [string, (b: Said) => void, string][] = [
    ["another chat", (b) => { b["session"].id = "0".repeat(32); }, "Run this command?"],
    ["no such turn", (b) => { b["turns"] = []; }, "Run this command?"],
    ["no key", (b) => { for (const x of b["turns"]) delete x.runtime; }, "Run this command?"],
    ["null", (b) => { for (const x of b["turns"]) x.runtime = null; }, "Run this command on Pantry?"],
  ];
  for (const [what, edit, title_] of cases) {
    const d = await desk(t);
    d.net.edit = (path, b) => { if (path.includes("cursor=1000000000") && path.includes("/sessions/")) edit(b); };
    const s = await d.made();
    await wants(d, "e-1", "ls");
    await until("the card", () => now(s).cards.length);
    await nap(150);
    assert.equal(title(s), title_, what);
    assert.equal(d.posts("/respond").length, 0);
  }
});

test("a yes given before the machine was known doesn't count for the card that names it", async (t) => {
  const d = await desk(t), { held, s } = await asksFar(d), before = card(s).key;
  // Tapped, and its machine comes in while the desktop is asked a last time.
  // The chat reads that turn by itself too, by the same path. So all of those reads wait: with only the first held, that could be the chat's own.
  const last: (() => void)[] = [], late = d.net.late;
  let holds = true;
  d.net.late = (path) => (holds && /\/run\/[^/]+\?/.test(path) && now(s).busy === "answer" ? new Promise<void>((go) => { last.push(go); }) : late?.(path));
  const tap = s.answerPermission(before, "allow");
  await until("the last look", () => last.length);
  held.shift()!();
  await until("the machine", () => title(s) === "Run this command via Cellar?");
  holds = false; for (const go of last) go();
  await tap;
  assert.match(now(s).notice?.text ?? "", /changed or went away before your answer\. Nothing was sent/);
  assert.equal(d.posts("/respond").length, 0);
  // And a tap that comes after it, on the card before.
  await s.answerPermission(before, "allow");
  assert.equal(d.posts("/respond").length, 0);
});

test("a name goes with this phone's pairing, and a new pairing brings its own", async (t) => {
  const d = await desk(t), { held, s } = await asksFar(d);
  held.shift()!();
  await until("the name", () => title(s) === "Run this command via Cellar?");
  const key = card(s).key;
  d.others.length = 0;
  await d.sessions.forget(CELLAR);
  await nap(50);
  assert.equal(title(s), "Run this command via another machine?");
  await s.answerPermission(key, "allow");
  assert.equal(d.posts("/respond").length, 0);
  d.others.push({ id: CELLAR, name: "Wine cellar" });
  await d.sessions.forget(CELLAR); // as the app does before it uses a new pairing
  await until("the new name", () => title(s) === "Run this command via Wine cellar?");
});

test("a Butler's card whose machine reads otherwise now is dropped, and a yes to it isn't sent", async (t) => {
  const d = await desk(t);
  await d.tell("knows", { machines: [{ id: CELLAR, name: "Cellar" }] });
  const { butler, task } = await d.tell("butler_chat", { node: CELLAR });
  await d.tell("runs_on", { runtime: `node:${CELLAR}` });
  await d.tell("turn", { chat: task, prompt: "Tidy" });
  await wants(d, "r-1", "rm basket.tmp", task);
  // `runtime`: as the page says it. Its command is still being explained, so an open card is read again.
  let runtime: unknown;
  d.net.edit = (path, b) => {
    if (path.includes(`/sessions/${task}?`)) for (const x of b.turns) { if (runtime === "gone") delete x.runtime; else x.runtime = runtime; }
    if (path.includes("/run/")) for (const x of b.pending ?? []) { x.cmd.explain = true; x.explain = { state: "loading", digest: x.cmd.digest }; }
  };
  const b = await d.board(butler), open = async (as: unknown) => {
    runtime = as;
    const row = b.getSnapshot().board!.tasks[0]!;
    await b.openCard(row, row.cards[0]!);
    const c = b.getSnapshot().card;
    assert.ok(c, b.getSnapshot().notice?.text);
    return c;
  };
  for (const [was, is, title_] of [["gone", `node:${CELLAR}`, "Run this command?"], [`node:${CELLAR}`, `node:${SHED}`, "Run this command via Cellar?"], [`node:${CELLAR}`, "gone", "Run this command via Cellar?"], [null, "gone", "Run this command on Pantry?"]] as const) {
    const c = await open(was);
    assert.equal(reads(c).title, title_);
    runtime = is;
    assert.equal(await b.answerPermission(c.key, "allow"), false);
    assert.match(b.getSnapshot().notice?.text ?? "", /Nothing was sent\. .*about the machine it is for\. Read it again/);
    assert.equal(b.getSnapshot().card, null);
  }
  const c = await open(`node:${CELLAR}`), stop = b.watch(40);
  t.after(stop);
  await nap(300);
  assert.equal(b.getSnapshot().card?.key, c.key, "the same machine, the same card");
  runtime = "gone";
  await until("it to go", () => !b.getSnapshot().card);
  assert.match(b.getSnapshot().notice?.text ?? "", /about the machine it is for/);
  stop();
  // No row for that turn: nothing opens.
  d.net.edit = (path, x) => { if (path.includes(`/sessions/${task}?`)) x.turns = []; };
  const row = b.getSnapshot().board!.tasks[0]!;
  await b.openCard(row, row.cards[0]!);
  assert.equal(b.getSnapshot().card, null);
  assert.equal(d.posts("/respond").length, 0);
});

test("what the bridge itself writes: one hop on the row, which its owner can make two", async (t) => {
  const d = await desk(t);
  await d.tell("knows", { machines: [{ id: CELLAR, name: "Cellar" }] });
  assert.deepEqual(await d.tell("relayed", { node: CELLAR }), {
    sent: `node:${CELLAR}`, came: `node:${CELLAR}`, adopted: true,
    had: null, // a row that was there without a machine keeps none. Its chat is set to that machine, so the phone calls it not known:
    peer_and_owner: [403, 200], went_on_to: [CELLAR],
  });
  assert.equal(placeOfTurn({ runtime: null, node: JSON.stringify({ id: CELLAR }) }, d.NODE).at, "unknown");
});
