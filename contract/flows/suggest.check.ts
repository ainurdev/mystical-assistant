/**
 * node --test contract/flows/suggest.check.ts
 *
 * A suggested command (shared/flows/suggest.ts). The recorded answers are the bridge's own rules.
 * What must never go wrong: words that leave before a person's yes, anything leaving with them, and
 * an answer that does something or shows for other words, another chat or a lost access.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createFlowsClient, createSuggester, readSuggestion, saySuggestProblem, SUGGEST_MAX, suggestReview, type Board, type FlowResult, type SuggestReview, type Suggestion } from "../../shared/flows/index.ts";
import { createMystical } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createFlowsWorld } from "./mock.ts";

type Body = Record<string, any>;
interface Said { name: string; level: string; path: string; sent?: Body; status: number; body: Body }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: FlowResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: FlowResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);
const WORDS = "Add a filter for authors", YES = { confirmed: true } as const, at = { chatId: IDS.shortChat };
const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const world = createFlowsWorld({ clock: manualClock(), latencyMs: 0 }), desktop = createMystical(world).desktop(IDS.studio);
  // The guard says no to everything: a suggestion starts nothing, so it never asks it.
  const client = createFlowsClient({ link: world.link, desktop, guard: () => "nothing starts here" }), there = world.flows(IDS.studio), board = val(await client.open(at));
  world.traffic.length = 0;
  const review = (b: Board = board, text = WORDS): SuggestReview => { const r = suggestReview(b, text); assert.ok(r.ok, r.ok ? "" : r.why); return r.value; };
  return { world, client, there, board, review, posts: () => world.traffic.filter((r) => r.method === "POST") };
}

test("the bridge's own rules answer it, for full access only, and the client reads what they say", () => {
  for (const level of ["run", "work"]) assert.equal(said(`write route at ${level}`).status, 403);
  const add = readSuggestion(said("a command for something new").body.route)!;
  assert.deepEqual([add.command, add.others.map((x) => x.command)], ["/mattpocock-skills:grill-with-docs", ["/mattpocock-skills:prototype", "/mattpocock-skills:implement", "/mattpocock-skills:grill-me"]]);
  assert.equal(readSuggestion(said("a command for a fault").body.route)?.command, "/mattpocock-skills:diagnosing-bugs");
  for (const name of ["no command for these words", "a command while flows are off"]) assert.deepEqual(said(name).body, { route: null });
});

test("the mock answers with the bridge's fields", async () => {
  const t = await setup(), real = said("a command for something new").body.route as Body, mine = t.there.route(WORDS) as Body;
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(real).sort());
  assert.deepEqual(Object.keys(mine.alts[0]).sort(), Object.keys(real.alts[0]).sort());
  assert.deepEqual([mine.name, mine.why, mine.kind], [real.name, real.why, real.kind]);
  assert.deepEqual(Object.keys(said("a command for something new").sent!).sort(), ["project", "text"]);
});

test("nothing leaves while somebody writes, pastes, waits, looks or goes back; the yes sends the words once, and nothing else", async () => {
  const t = await setup(), s = createSuggester(t.client);
  for (let i = 1; i <= WORDS.length; i++) s.write(WORDS.slice(0, i));
  s.write(`  ${WORDS}\n`); s.see(t.board); await settled();
  s.ask();                                   // no review yet: not a yes to anything
  s.look(t.board); s.look(t.board); s.back(); s.look(t.board); await settled();
  assert.equal(t.world.traffic.length, 0);
  const now = s.now();
  assert.ok(now.at === "look"); assert.equal(now.review.text, WORDS);
  s.ask(); s.ask(); await settled(); s.ask(); await settled();
  assert.deepEqual(t.posts().map((r) => [r.path, r.body]), [["/node/api/route", { project: t.board.chat.project, text: WORDS }]]);
  const end = s.now();
  assert.ok(end.at === "answer"); assert.equal(end.got?.command, "/mattpocock-skills:grill-with-docs");
  assert.ok(t.world.traffic.filter((r) => r.method === "GET").every((r) => !decodeURIComponent(r.path).includes("filter")));
});

test("an answer does nothing: no turn, no flow, no mode, no goal, and what would act in it is left out", async () => {
  const t = await setup(), was = val(await t.client.open(at)), turns = t.world.desktop(IDS.studio).turnsOf(IDS.shortChat).length;
  t.there.route = () => ({ name: "mattpocock-skills:implement", desc: "x", why: "y", auto: true, arg: "words nobody asked for", fresh: true, kind: "start", alts: [] });
  assert.deepEqual(val(await t.client.suggest(t.review(), YES)), { command: "/mattpocock-skills:implement", about: "x", why: "y", others: [] });
  assert.deepEqual(val(await t.client.open(at)), was);
  assert.deepEqual([t.there.started, t.world.desktop(IDS.studio).turnsOf(IDS.shortChat).length, t.posts().map((r) => r.path)], [[], turns, ["/node/api/route"]]);
});

test("one review is one request, also past the page, and only with a yes on its own desktop", async () => {
  const t = await setup(), r = t.review();
  assert.equal(kind(await t.client.suggest(r, {} as typeof YES)), "invalid");
  assert.equal(kind(await t.client.suggest({ ...r, nodeId: IDS.laptop }, YES)), "invalid");
  assert.equal(t.world.traffic.length, 0);
  assert.deepEqual((await Promise.all([t.client.suggest(r, YES), t.client.suggest(r, YES)])).map(kind), ["ok", "conflict"]);
  assert.equal(t.posts().length, 1);
});

test("words that can't be asked about stay here, with why", async () => {
  const t = await setup(), why = (b: Board, text: string) => { const r = suggestReview(b, text); return r.ok ? null : r.why; }, chat = t.board.chat;
  assert.match(why(t.board, " \n ")!, /few words/);
  assert.match(why(t.board, "/implement it")!, /already/);
  assert.match(why(t.board, "x".repeat(SUGGEST_MAX + 1))!, /too long/);
  assert.equal(why(t.board, "x".repeat(SUGGEST_MAX)), null);
  assert.match(why({ ...t.board, chat: { ...chat, agent: "codex" } }, WORDS)!, /another agent/);
  assert.match(why({ ...t.board, chat: { ...chat, node: IDS.laptop } }, WORDS)!, /another machine/);
  assert.ok(t.board.settings.ok);
  assert.match(why({ ...t.board, settings: { ok: true, value: { ...t.board.settings.value, on: false } } }, WORDS)!, /switched off on Studio/);
  assert.equal(t.world.traffic.length, 0);
});

test("access, the desktop's name or the chat changed since the review: the words don't leave", async () => {
  for (const level of ["work", "run"] as const) {
    const t = await setup(), r = t.review();
    t.world.desktop(IDS.studio).setLevel(level);
    assert.equal(kind(await t.client.suggest(r, YES)), "access");
    assert.deepEqual(t.posts(), []);
  }
  const t = await setup(), r = t.review();
  for (const more of [{ desktop: "Attic" }, { project: "/elsewhere" }]) assert.equal(kind(await t.client.suggest({ ...r, ...more }, YES)), "changed");
  assert.equal(kind(await t.client.suggest({ ...r, chatId: "0".repeat(32) }, YES)), "not_found");
  assert.deepEqual(t.posts(), []);
});

test("another project, desktop or agent on screen takes the review and its answer away, and keeps the words", async () => {
  const t = await setup();
  for (const b of [{ ...t.board, desktop: "Attic" }, { ...t.board, nodeId: IDS.laptop }, { ...t.board, chat: { ...t.board.chat, project: "/elsewhere" } }, { ...t.board, chat: { ...t.board.chat, agent: "codex" } }]) {
    const s = createSuggester(t.client); s.write(WORDS); s.look(t.board); s.see(t.board);
    assert.equal(s.now().at, "look", "the same chat read again changes nothing");
    s.see(b);
    const n = s.now(); assert.ok(n.at === "write"); assert.equal(n.text, WORDS); assert.match(n.why!, /changed/);
    s.ask();
  }
  await settled();
  assert.deepEqual(t.posts(), []);
});

test("an answer that comes after going back, new words or leaving is dropped", async () => {
  const t = await setup(), out: ((r: FlowResult<Suggestion | null>) => void)[] = [], asked: SuggestReview[] = [];
  const s = createSuggester({ suggest: (r) => { asked.push(r); return new Promise((ok) => { out.push(ok); }); } }), old = { ok: true as const, value: { command: "/old", about: "", why: "", others: [] } };
  s.write(WORDS); s.look(t.board); s.ask();
  assert.equal(s.back(), true); s.write("Totals are broken since Monday"); s.look(t.board); s.ask();
  out[0]!(old); await settled();
  assert.equal(s.now().at, "asking", "the first answer isn't the second one's");
  out[1]!({ ok: true, value: null }); await settled();
  const n = s.now(); assert.ok(n.at === "answer"); assert.deepEqual([n.got, n.review.text], [null, "Totals are broken since Monday"]);
  s.look(t.board); s.ask(); s.drop(); out[2]!(old); await settled();
  assert.deepEqual([s.now(), asked.length, s.back()], [{ at: "write", text: "", why: null }, 3, false]);
});

test("a lost, missing or strange answer is no suggestion, says so, and is never asked for again by itself", async () => {
  for (const [fault, words] of [["reply", /No answer/], ["request", /No answer|can't be reached/]] as const) {
    const t = await setup(), s = createSuggester(t.client);
    t.world.lose(fault, (r) => r.path.endsWith("/route"));
    s.write(WORDS); s.look(t.board); s.ask(); await settled();
    const n = s.now(); assert.ok(n.at === "failed", fault);
    assert.match(saySuggestProblem(n.problem, "Studio"), words);
    const once = t.posts().length;
    assert.ok(once <= 1);
    s.look(t.board); await settled();
    assert.deepEqual([s.now().at, t.posts().length], ["look", once], "another try is another review");
  }
  const old = await setup();
  old.world.desktop(IDS.studio).lacks.add("route");
  assert.equal(kind(await old.client.suggest(old.review(), YES)), "unavailable");
  for (const bad of ["x", 5, {}, { name: "x y", kind: "start" }, { name: "a\nb", kind: "start" }, { name: "to-spec", kind: "next" }]) {
    const t = await setup(); t.there.route = () => bad;
    assert.equal(kind(await t.client.suggest(t.review(), YES)), "uncertain", JSON.stringify(bad));
  }
});

test("what is shown is short plain lines, whatever the desktop sends", () => {
  const r = readSuggestion({ name: "a:b", kind: "start", desc: `one\n‮two\u0007 ${"x".repeat(9000)}`, why: 7, alts: [null, { name: "../x" }, { name: "ok", why: "a\tb" }, { name: "late" }] })!;
  assert.equal([...r.about].length, 200);
  assert.ok(r.about.startsWith("one two x") && !/[\p{C}\n]/u.test(r.about));
  assert.deepEqual([r.command, r.why, r.others], ["/a:b", "", [{ command: "/ok", why: "a b" }]]);
});
