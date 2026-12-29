/* What a search over all chats calls the chat it found words in. The desktop answers with the chat's stored title (89bc66d1,
   bridge/chat_search.py search), and a job's is the first words of its prompt. A chat the lists have goes by its row there. One
   they leave out, such as an archived one, has only the hit. The words found are the person's own to read and stay as they are.
   In the app itself first (app.ts says what is real in there), then at the link. Everything is invented. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { withholdReceived, type NodeLink } from "../../shared/node/index.ts";
import { createTranscriptSearch } from "../../mobile/src/controls/search.ts";
import { pinChat } from "../messagePins/mock.ts";
import type { MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, SHOW = "Show it in the chat", NAME = "Invented lighthouse job", RAW = /SENTINEL/;
const JOB = { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" };
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const quays = () => [1, 2].map((i) => ({ prompt: `Quay ${i} please`, events: [{ type: "text", text: `Quay ${i} is done.` }, { type: "result", result: `Quay ${i} is done.`, cost: 0, elapsed: 3, is_error: false }] as MockChat["events"] }));

/** Studio: a job, a job only by its record, an ordinary chat. All archived. Laptop: ordinary chats with the very same ids, archived too. */
async function setup(t: TestContext) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  const put = (at: string, n: number, title: string, more: object) => { const c = pinChat(n, title, quays()); Object.assign(c.chat, { archived: 1, job: null }, more); chats(at).set(c.chat.id, c); return c; };
  const job = put(S, 1, "SENTINEL-JOB words", { origin: "rivendell:team", job: JOB });
  put(S, 2, "You are an invented SENTINEL reviewer", { job: { ...JOB, title: "Invented harbour job" } }); put(S, 3, "You are here, a harbour map", {});
  for (const n of [1, 2, 3]) put(L, n, `Laptop twin ${n}`, {});
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.settle();
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const clean = (when: string) => assert.deepEqual(out().filter((s) => RAW.test(s)), [], when);
  const across = async (words: string) => { const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle(); };
  return { ...x, out, clean, across, job };
}

test("archived chats in a search: a job goes by its name in the row, read out, over its message and in its chat; others and the other desktop's by their own", async (t) => {
  const x = await setup(t);
  assert.ok(!x.has(new RegExp(`^${NAME}`)), "not in the sidebar");
  const from = x.world.traffic.length;
  await x.across("Quay 2 please"); await x.until(() => x.has(/^Laptop twin 1/), "the hits");
  const asked = x.world.traffic.slice(from);
  assert.equal(asked.filter((r) => /chats-search/.test(r.path)).length, 2, "one search for each desktop"); assert.ok(!asked.some((r) => /sessions\/./.test(r.path)), "no chat is read for its name");
  x.clean("the list"); for (const name of [NAME, "Invented harbour job", "You are here, a harbour map", "Laptop twin 2", "Laptop twin 3"]) assert.ok(x.has(new RegExp(`^${name}.*Quay 2 please`)) && x.sees(name), name);
  const reads = () => x.world.traffic.filter((r) => /sessions\/./.test(r.path)).length, before = reads();
  await x.tap(new RegExp(`^${NAME}`)); x.clean("on its way"); await x.until(() => x.has(SHOW), "its message"); assert.ok(reads() > before); x.clean("over its message");
  await x.tap(SHOW); await x.settle(); assert.ok(x.sees(NAME)); x.clean("its chat"); assert.equal(x.writes().length, 0);
  await x.tap(/^Back to the sidebar/); await x.settle(); x.clean("back"); await x.tap(/^Laptop twin 1/); await x.until(() => x.has(SHOW), "Laptop's message"); assert.ok(x.sees("Laptop twin 1")); x.clean("Laptop's");
});

test("words of a job's own prompt that are found in a message stay to be read, under the job's name", async (t) => {
  const x = await setup(t); x.job.turns[0]!.prompt = "SENTINEL-JOB words, in the message itself";
  await x.across("SENTINEL-JOB"); await x.until(() => x.has(new RegExp(`^${NAME}`)), "the hit");
  assert.ok(x.has(new RegExp(`^${NAME}.*says: SENTINEL-JOB words, in the message itself`)));
  assert.ok(!x.out().some((s) => /^SENTINEL-JOB words(?!, in)/.test(s)), "its title is nowhere");
});

test("unpaired there, and paired again: which chats are jobs was forgotten, so a hit says no more than that, and nothing is asked for its name", async (t) => {
  const x = await setup(t); await x.across("Quay 1 please"); await x.until(() => x.has(new RegExp(`^${NAME}`)), "the hits");
  x.world.desktop(S).removeDevice(); await x.refresh(); await wait(50); await x.settle(); x.clean("without access");
  await x.across("Quay 2 please"); assert.ok(!x.has(new RegExp(`^${NAME}`)), "it isn't asked"); assert.ok(x.has(/^Laptop twin 1/)); x.clean("the other's alone");
  x.world.pairNow(S, DEMO_PAIRING.studio.grant); const from = x.world.traffic.length; await x.across(""); await x.refresh(); await x.until(() => x.has(/^Tidy the reading list.*Studio/), "Studio's lists again"); x.clean("its lists"); await x.across("Quay 1 please");
  await x.until(() => x.has(/^Rivendell job,.*Quay 1 please/), "its hits again"); x.clean("again");
  assert.ok(x.has(/^Chat, name not shown \(id …000002\)/)); assert.ok(x.has(/^Laptop twin 1/)); assert.ok(!x.world.traffic.slice(from).some((r) => /session\/brief/.test(r.path)));
});

for (const to of ["work", "run", "removed"] as const) test(`hits on screen when Studio's access ${to === "removed" ? "ends" : `is lowered to ${to}`}: they go, Laptop's of the same ids stay, and they come back by a new search alone`, async (t) => {
  const x = await setup(t), studio = x.world.desktop(S); await x.across("Quay 1 please"); await x.until(() => x.has(new RegExp(`^${NAME}`)) && x.has(/^Laptop twin 1/), "the hits");
  const of = () => ["Invented lighthouse job", "Invented harbour job", "You are here, a harbour map", "Chat, name not shown"].filter((s) => x.has(new RegExp(`^${s}`))), searches = () => x.world.traffic.filter((r) => /chats-search/.test(r.path)).length, n = searches();
  if (to === "removed") studio.removeDevice(); else studio.setLevel(to);
  await x.refresh(); await wait(50); await x.settle(); assert.deepEqual(of(), []); x.clean("without it"); for (const i of [1, 2, 3]) assert.ok(x.has(new RegExp(`^Laptop twin ${i}.*Quay 1 please`)));
  if (to === "removed") x.world.pairNow(S, DEMO_PAIRING.studio.grant); studio.setLevel("admin"); await x.refresh(); await wait(50); await x.settle();
  assert.deepEqual(of(), [], "not by themselves"); assert.equal(searches(), n); x.clean("with it again");
  await x.across(""); await x.across("Quay 1 please"); await x.until(() => x.has(/^You are here, a harbour map|^Chat, name not shown/), "found anew"); x.clean("found anew"); assert.ok(x.has(/^Laptop twin 1/));
});

test("a desktop that is left while its answer is on its way adds nothing, and the other one's hits stay", async () => {
  let go = () => {}; const gate = new Promise<void>((ok) => { go = ok; }), id = "chat-000001", named: string[] = [];
  const s = createTranscriptSearch({ level: async () => "admin", lists: () => [{ id, origin: "dashboard", device: null, team: null }], nameOf: async (n, c) => { named.push(`${n}/${c}`); return `Named on ${n}`; },
    client: (nodeId) => ({ controls: { async searchChats() { if (nodeId === "a") await gate; return { ok: true, value: [{ nodeId, chatId: id, project: "/p", title: "SENTINEL", at: 1, snippet: "the quay", kind: "prompt", message: { nodeId, chatId: id, turnId: "t", seq: null } }] }; } } }) as never });
  const machine = (m: string) => ({ id: m, name: m.toUpperCase(), state: "online" as const, workspaces: [] }), done = s.search("quay", { machine: null, workspace: null }, { machines: [machine("a"), machine("b")], chats: [], projects: [] });
  await wait(5); s.leave("a"); go(); await done;
  assert.deepEqual(s.get()!.hits.map((h) => [h.machine, h.title]), [["b", "Named on b"]]); assert.deepEqual([s.get()!.missed, s.get()!.loading], [["A"], false]); assert.ok(!named.includes(`a/${id}`));
  s.leave("a"); s.leave("c"); assert.deepEqual(s.get()!.missed, ["A"]); s.leave("b"); assert.deepEqual(s.get()!.hits, []);
});

type Row = { id: string; title: string; origin?: string | null; [k: string]: unknown };
/** A desktop's list, its history and its briefs, and a search that finds every chat under its stored title. `part`: only a history has it, which says nothing of a job. */
function desk(of: Record<string, { row: Row; part?: boolean }[]>) {
  const asked: string[] = []; let gate = Promise.resolve();
  const link = withholdReceived({ async request(r) {
    const sub = r.path.replace("/node/api/", ""), all = of[r.nodeId]!, whole = (x: Row) => ({ device: null, team: null, job: null, project: "/p", archived: 1, ...x });
    asked.push(`${r.nodeId} ${sub}`);
    if (sub === "sessions") return { status: 200, body: { sessions: [] } };
    if (sub === "history") return { status: 200, body: { sessions: all.map(({ row: { job: _, ...x } }) => ({ project: "/p", archived: 1, ...x })) } };
    if (sub.startsWith("session/brief")) { const one = all.find((x) => sub.endsWith(x.row.id)); return one ? { status: 200, body: { session: whole(one.row) } } : { status: 404, body: {} }; }
    await gate;
    return { status: 200, body: { hits: all.map(({ row }) => ({ session_id: row.id, title: row.title, project: "/p", at: 1, snippet: "the quay", kind: "text", turn: "t", seq: 1 })) } };
  } } as NodeLink);
  const get = (nodeId: string, sub: string) => link.request({ nodeId, method: "GET", path: `/node/api/${sub}` }).then((r) => r.body as { hits: { title: string; snippet: string }[] });
  return { link, asked, titles: async (nodeId: string) => (await get(nodeId, "chats-search?q=quay")).hits.map((h) => { assert.equal(h.snippet, "the quay"); return h.title; }), get, hold() { let go = () => {}; gate = new Promise((ok) => { go = ok; }); return go; } };
}
const held = (id: string) => `Chat, name not shown (id …${id.slice(-6)})`;

test("where only a history told of a chat, a title that opens like a prompt is held back, any other isn't, and nothing more is asked", async () => {
  const k = desk({ a: [{ row: { id: "chat-000001", title: "You are an invented SENTINEL", origin: "terminal", job: JOB } }, { row: { id: "chat-000002", title: "Drawings of the pier", origin: "terminal" } }], b: [{ row: { id: "chat-000001", title: "You are here, a map", origin: "terminal" } }] });
  await k.get("a", "history"); const n = k.asked.length;
  assert.deepEqual(await k.titles("a"), [held("chat-000001"), "Drawings of the pier"]); assert.deepEqual(k.asked.slice(n), ["a chats-search?q=quay"]);
  assert.deepEqual(await k.titles("b"), ["You are here, a map"], "its own brief says it is no job");
  k.link.forget("a"); assert.deepEqual(await k.titles("a"), [NAME, "Drawings of the pier"], "paired again, its brief tells the job");
});

test("a chat that goes on with a returned share is named by what the shares told, on that desktop only", async () => {
  const own = "chat-00job1", on = "chat-00cont", rows = () => [{ row: { id: own, title: "SENTINEL a", origin: "rivendell:team", job: JOB } }, { row: { id: on, title: "SENTINEL b", origin: "dashboard" } }];
  const k = desk({ a: rows(), b: [{ row: { id: on, title: "Laptop's own notes", origin: "dashboard" } }] });
  k.link.continued("a", [{ chat: on, thread: createHash("sha256").update(`team-thread:${own}`).digest("hex").slice(0, 16) }]);
  assert.deepEqual(await k.titles("a"), [NAME, `${NAME}, continued (id …${on.slice(-6)})`]); assert.deepEqual(await k.titles("b"), ["Laptop's own notes"]);
});

test("a copy of another machine's job goes by the job; an answer from before the access ended names nothing", async () => {
  const k = desk({ a: [{ row: { id: "chat-000003", title: "SENTINEL c", origin: "mirror:m", mirror: { node: "m", origin: "rivendell:team" }, job: JOB } }, { row: { id: "chat-000004", title: "SENTINEL d", origin: "dashboard", job: JOB } }] });
  assert.deepEqual(await k.titles("a"), [NAME, NAME]);
  const go = k.hold(), late = k.titles("a"); await wait(5); k.link.unname("a"); go();
  assert.deepEqual(await late, [held("chat-000003"), held("chat-000004")]);
});

test("what a hit goes by is worked out anew from what is known by then: a later record overrules an earlier one, a teammate's chat goes, and nothing is asked", async () => {
  const own = "chat-00job1", plain = "chat-0plain", on = "chat-00cont", thread = (id: string) => createHash("sha256").update(`team-thread:${id}`).digest("hex").slice(0, 16), rows = [{ row: { id: own, title: "SENTINEL a", origin: "rivendell:team", job: JOB } }, { row: { id: plain, title: "Pier notes", origin: "dashboard" } }, { row: { id: on, title: "Pier notes, sent", origin: "dashboard" } as Row }];
  const k = desk({ a: rows, b: [{ row: { id: on, title: "Laptop's own notes", origin: "dashboard" } }] }), name = (n = "a") => k.link.hitName(n, on);
  assert.equal(await name(), undefined, "no search told of it"); await k.titles("a"); await k.titles("b"); const n = k.asked.length;
  assert.equal(await name(), "Pier notes, sent"); k.link.continued("a", [{ chat: on, thread: thread(own) }]); assert.equal(await name(), `${NAME}, continued (id …${on.slice(-6)})`); assert.equal(await name("b"), "Laptop's own notes");
  k.link.continued("a", [{ chat: on, thread: thread(plain) }]); assert.equal(await name(), "Pier notes, sent", "its own again"); assert.equal(k.asked.length, n);
  rows[2]!.row.origin = "team:x"; await k.get("a", `session/brief?session=${on}`); assert.equal(await name(), null, "a teammate's after all");
  k.link.unname("a"); assert.equal(await k.link.hitName("a", own), undefined); assert.equal(await name("b"), "Laptop's own notes"); k.link.forget("b"); assert.equal(await name("b"), undefined);
});
