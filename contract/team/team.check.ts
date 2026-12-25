/**
 * node --test contract/team/team.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the bridge's own handlers.
 * First the mock is held to the shapes and words in it, so neither drifts with the other. The rest is
 * what must never go wrong: a message to somebody else, a lost answer, an agent nobody said yes to.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical, type NodeLink } from "../../shared/node/index.ts";
import { actWords, controlBlock, createDesk, createTeamClient, delegationCard, deliveryWords, DESKTOP_ONLY, everyone, heldOf, helperChoice, HELPERS_WORDS, kindWords, machineOf, nameBlock, rowsWords, ruleWords, runWords, statusWords, TEAM_ROUTES, teamLine, toolLabels, type AgentRow, type Ask, type Board, type Channel, type Message, type StartGuard, type TeamResult } from "../../shared/team/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createTeamWorld, HELPERS, STUDIO, type TeamSpec } from "./mock.ts";

type Body = Record<string, any>;
interface Said { name: string; level: string; method: string; path: string; sent?: Body; status: number; body: Body; got?: string[][] }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: TeamResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: TeamResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);
const long = { chatId: IDS.longChat }, short = { chatId: IDS.shortChat }, YES = { confirmed: true, free: true } as const;

function setup(o: { guard?: StartGuard; specs?: Record<string, TeamSpec> } = {}) {
  const clock = manualClock(), world = createTeamWorld({ clock, latencyMs: 0, ...(o.specs ? { specs: o.specs } : {}) }), app = createMystical(world), desktop = app.desktop(IDS.studio), asked: string[] = [];
  const client = createTeamClient({ link: world.link, desktop, guard: (n, c) => { asked.push(c); return o.guard?.(n, c) ?? null; } });
  return { clock, world, app, desktop, client, asked, there: world.team(IDS.studio), posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => ({ sub: r.path.replace("/node/api/", ""), body: r.body as Body })) };
}
const cfg = (b: Board) => { assert.equal(b.team.state, "on"); return (b.team as Extract<Board["team"], { state: "on" }>); };
const tests = { id: HELPERS.tests, name: "Tests" }, reader = { id: HELPERS.reader, name: "Reader" };

test("each route needs the access this says, and the client doesn't ask below it", async () => {
  for (const r of TEAM_ROUTES) for (const level of ["run", "work"] as const) {
    const all = answers.filter((x) => x.level === level && x.method === r.method && x.path.split("?")[0] === `/node/api/${r.path}`);
    assert.ok(all.length, `${r.method} ${r.path} at ${level} isn't recorded`);
    for (const a of all) assert.equal(a.status === 403, level === "run" || r.level === "admin", `${r.path} at ${level}`);
  }
  const t = setup(), there = t.world.desktop(IDS.studio);
  there.setLevel("work");
  const b = val(await t.client.open(long));
  assert.equal(b.team.state, "look"); assert.equal(b.chat, null); assert.equal(b.jobs, null); assert.equal(b.rows.length, 7);
  assert.match(controlBlock(b)!, /look/);
  for (const ask of [{ do: "message", to: tests, text: "x" }, { do: "hold" }, { do: "stop-all" }] as Ask[]) assert.equal(kind(await t.client.prepare(long, ask)), "access");
  assert.equal(kind(await t.client.prepare(long, { do: "stop", who: tests, job: "ab" })), "blocked", "with where to stop it instead");
  assert.equal(kind(await t.client.rules(long)), "access");
  there.setLevel("run");
  assert.equal(kind(await t.client.open(long)), "access");
  assert.deepEqual(t.posts(), []);
  assert.ok(t.world.traffic.every((r) => !DESKTOP_ONLY.some((x) => r.path.includes(x))));
});

test("the mock answers with the bridge's fields and words", async () => {
  const t = setup(), ask = async (path: string, body?: unknown) => { const r = await t.world.link.request({ nodeId: IDS.studio, method: body ? "POST" : "GET", path: `/node/api/${path}`, ...(body ? { body } : {}) }); return { status: r.status, body: r.body as Body }; };
  const has = (real: Body, mock: Body, what: string) => assert.deepEqual(Object.keys(mock).filter((k) => !(k in real)), [], `${what}: the bridge has no such field`);
  const real = said("a team").body as unknown as Channel, mock = (await ask(`channel?session=${IDS.longChat}`)).body as Channel;
  has(real, mock, "channel"); has(real.config, mock.config, "config"); has(real.main, mock.main, "main"); has(real.rows[0]!, mock.rows[0]!, "helper");
  has(said("the messages after").body.messages[0], mock.messages[0]!, "message");
  has(said("a helper").body.session, (await ask(`session/brief?session=${HELPERS.tests}`)).body.session, "brief");
  has(said("read agents at work").body, (await ask(`agents?session=${IDS.longChat}`)).body, "agents");
  has(said("read agents/activity at work").body, (await ask(`agents/activity?session=${IDS.longChat}&agent=agent-a1f3`)).body, "activity");
  assert.equal((await ask(`channel?session=${HELPERS.tests}`)).body.chat, IDS.longChat);
  const S = { session_id: IDS.longChat };
  for (const [name, sub, body] of [["to nobody here", "channel/send", { to: "Nobody", text: "x" }], ["nothing at all", "channel/send", { to: "main", text: " " }], ["a dropped one changed", "channel/edit", { id: "x", body: "x" }],
    ["too many", "chat/config", { config: { max_agents: 21 } }], ["too few messages", "chat/config", { config: { max_hops: 0 } }], ["a word it doesn't know", "chat/config", { config: { helpers: "maybe" } }]] as const) {
    const a = said(name), m = await ask(sub, { ...S, ...body });
    assert.deepEqual([m.status, m.body], [a.status, a.body], name);
  }
  const sent = await ask("channel/send", { ...S, to: "Reader", text: "Read it again." });
  assert.equal(sent.body.message.state, said("to one that is done").body.message.state);
  assert.equal(said("to one that is done").got![0]![0], "turn"); assert.equal(said("to one at work").got![0]![0], "steer");
  assert.deepEqual(t.there.reached, [{ how: "turn", who: "Reader", text: "Read it again." }]);
  // The bridge's own refusals to merge come as 200, which is why the app doesn't offer it.
  assert.deepEqual([said("a merge that can't be").status, said("a merge that can't be").body.ok], [200, true]);
});

test("the three kinds of agents, and what each does", async () => {
  const t = setup(), b = val(await t.client.open(long)), by = (n: string) => b.rows.find((r) => r.name === n)!;
  assert.deepEqual(b.rows.map((r) => r.kind), ["member", "member", "member", "member", "subagent", "subagent", "subagent"]);
  assert.equal(by("Find every use of applyDiscount").activity, "Grep applyDiscount");
  assert.equal(by("Check the callers' tests").owner, "Find every use of applyDiscount");
  assert.equal(statusWords(by("Docs")).tone, "care"); assert.match(teamLine(b)!.text, /Docs waits/);
  assert.ok(b.jobs![HELPERS.tests]);
  const row = by("Find every use of applyDiscount"), one = val(await t.client.activity(row, null)), two = val(await t.client.activity(row, one));
  assert.equal(one.lines.length, 4); assert.deepEqual(two.lines, one.lines); assert.equal(two.brief, one.brief);
  assert.equal(kind(await t.client.activity(by("Tests"), null)), "invalid");
  // From a helper's own chat it is the same team.
  assert.equal(val(await t.client.open({ chatId: HELPERS.tests })).chatId, IDS.longChat);
  const codex = val(await t.client.open({ chatId: IDS.editorChat }));
  assert.equal(codex.rows[0]!.kind, "opaque"); assert.match(statusWords(codex.rows[0]!).text, /Nobody can say/);
});

test("no team, an unknown team and a switched-off desktop are three things", async () => {
  const row: AgentRow = { key: "far1", kind: "member", name: "Far", status: "running", needs: false, detail: true, session_id: "far1" };
  const specs = { [IDS.studio]: { on: true, chats: { [IDS.shortChat]: { away: { node: IDS.attic, rows: null } }, [IDS.editorChat]: { away: { node: IDS.attic, rows: [row] } } } } };
  const t = setup({ specs });
  assert.match(rowsWords(val(await t.client.open(long)))!, /No other agent/);
  const dark = val(await t.client.open(short)), told = val(await t.client.open({ chatId: IDS.editorChat }));
  assert.deepEqual(dark.away, { how: "node", told: false }); assert.match(rowsWords(dark)!, /couldn't be reached/);
  assert.deepEqual(told.away, { how: "node", told: true }); assert.equal(told.rows[0]!.session_id, null); assert.equal(rowsWords(told), null);
  assert.equal(kind(await t.client.prepare(short, { do: "message", to: { id: IDS.shortChat, name: "main" }, text: "x" })), "conflict");
  const copy = val(await t.client.open({ chatId: IDS.mirrorChat }));
  assert.equal(copy.away?.how, "copy"); assert.match(rowsWords(copy)!, /copy/);
  t.world.desktop(IDS.studio).setLevel("work");
  assert.equal(val(await t.client.open(short)).away?.told, false);
  t.world.desktop(IDS.studio).setLevel("admin");

  const off = setup({ specs: { [IDS.studio]: { ...STUDIO, on: false } } }), b = val(await off.client.open(long));
  assert.equal(b.team.state, "off"); assert.deepEqual(new Set(b.rows.map((r) => r.kind)), new Set(["subagent"]));
  assert.equal(kind(await off.client.prepare(long, { do: "hold" })), "off");
  assert.deepEqual(off.posts(), []);
});

test("a message reaches whom it names, once, and says who works in what mode", async () => {
  const t = setup(), p = val(await t.client.prepare(long, { do: "message", to: tests, text: " Try refunds. " }));
  assert.deepEqual(p.runs.map((r) => [r.name, r.when, r.mode, r.git?.level]), [["Tests", "into", "acceptEdits", "ask"]]);
  assert.equal(p.needsFree, false); assert.ok(Object.isFrozen(p));
  val(await t.client.commit(p, YES));
  assert.deepEqual(t.posts(), [{ sub: "channel/send", body: { session_id: IDS.longChat, to: "Tests", text: "Try refunds." } }]);
  assert.equal(kind(await t.client.commit(p, YES)), "conflict");
  assert.equal(t.posts().length, 1);
  assert.deepEqual(t.there.reached, [{ how: "steer", who: "Tests", text: "Try refunds." }]);
  for (const bad of ["", "x".repeat(20_001)]) assert.equal(kind(await t.client.prepare(long, { do: "message", to: tests, text: bad })), "invalid");
});

test("Bypass, or a mode nobody knows, takes a yes of its own", async () => {
  const t = setup(), prices = { id: HELPERS.prices, name: "Prices" }, p = val(await t.client.prepare(long, { do: "message", to: prices, text: "Again." }));
  assert.equal(p.needsFree, true); assert.equal(p.runs[0]!.when, "turn"); assert.equal(p.runs[0]!.git!.level, "push");
  assert.equal(kind(await t.client.commit(p, { confirmed: true })), "invalid");
  assert.deepEqual(t.posts(), []);
  val(await t.client.commit(p, YES));                       // the refusal above sent nothing, so the plan is still good
  t.there.helper(IDS.longChat, "Reader").mode = null;
  assert.equal(val(await t.client.prepare(long, { do: "message", to: reader, text: "x" })).needsFree, true);
});

test("a name that moved to another helper, or that two share, gets nothing", async () => {
  const t = setup(), p = val(await t.client.prepare(long, { do: "message", to: reader, text: "Go on." })), h = t.there.helper(IDS.longChat, "Reader");
  h.id = "c".repeat(32);
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  const u = setup();
  u.there.addHelper(IDS.longChat, { id: "d".repeat(32), name: "tests", brief: "" });
  assert.equal(kind(await u.client.prepare(long, { do: "message", to: tests, text: "x" })), "invalid");
  u.there.addHelper(IDS.longChat, { id: "e".repeat(32), name: "Lead", brief: "" });
  assert.equal(kind(await u.client.prepare(long, { do: "message", to: { id: "e".repeat(32), name: "Lead" }, text: "x" })), "invalid");
  assert.equal(said("to lead").got![0]![1], "main");        // why: the bridge gives it to main
  assert.match(nameBlock("all", [])!, /somebody else/);
  assert.deepEqual([...t.posts(), ...u.posts()], []);
});

test("all is the team that was seen, idle ones too", async () => {
  const t = setup(), b = val(await t.client.open(long)), seen = everyone(b.chatId, b.rows), ask: Ask = { do: "message-all", seen, text: "Stop at noon." };
  assert.deepEqual(seen.map((o) => o.name), ["main", "Tests", "Docs", "Reader", "Prices"]);
  const p = val(await t.client.prepare(long, ask));
  assert.equal(p.runs.length, 5); assert.match(p.cares[0]!, /main, Reader, Prices aren't working now/); assert.equal(p.needsFree, true);
  t.there.before("channel", () => t.there.addHelper(IDS.longChat, { id: "f".repeat(32), name: "Late", brief: "" }));
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  assert.deepEqual(t.posts(), []);
});

test("what the app holds starts no agent, also when it is held at the last moment; a stop asks for whom it starts, and a hold for nobody", async () => {
  let why: string | null = "A flow waits here.";
  const t = setup({ guard: (_n, c) => (c === HELPERS.tests ? why : null) });
  assert.equal(kind(await t.client.prepare(long, { do: "message", to: tests, text: "x" })), "blocked");
  why = null;
  const p = val(await t.client.prepare(long, { do: "message", to: tests, text: "x" }));
  t.there.before("git-level", () => { why = "A profile change is unsettled."; });
  assert.equal(kind(await t.client.commit(p, YES)), "blocked");
  assert.deepEqual(t.posts(), []);
  const n = t.asked.length, b = val(await t.client.open(long));
  val(await t.client.commit(val(await t.client.prepare(long, { do: "stop", who: tests, job: b.jobs![HELPERS.tests]! })), YES));
  val(await t.client.commit(val(await t.client.prepare(long, { do: "stop-all" })), YES));
  val(await t.client.commit(val(await t.client.prepare(long, { do: "hold" })), YES));
  assert.deepEqual([...new Set(t.asked.slice(n))], [IDS.longChat], "main, who hears of it, and never the one that is stopped");
});

test("hold, change, drop and release act on the messages that were read", async () => {
  const t = setup(), b = val(await t.client.open(short)), [ask, yes] = heldOf(cfg(b).messages) as [Message, Message];
  assert.match(teamLine(b)!.text, /On hold: 2 messages/);
  const edit = val(await t.client.prepare(short, { do: "edit", seen: yes, text: "No, use initials." })), rel: Ask = { do: "release", seen: [ask, yes] }, old = val(await t.client.prepare(short, rel));
  assert.match(old.cares.join(" "), /2 held messages go out at once/); assert.deepEqual(old.runs.map((r) => r.name), ["main", "Tables"]);
  val(await t.client.commit(edit, YES));
  assert.equal(kind(await t.client.commit(old, YES)), "changed");
  assert.equal(kind(await t.client.prepare(short, { do: "drop", seen: yes })), "changed");
  assert.equal(kind(await t.client.prepare(short, { do: "edit", seen: ask, text: " " })), "invalid");
  val(await t.client.commit(val(await t.client.prepare(short, { do: "drop", seen: ask })), YES));
  assert.deepEqual(t.there.reached, []);
  const now = heldOf(cfg(val(await t.client.open(short))).messages);
  assert.deepEqual(now.map((m) => m.body), ["No, use initials."]);
  val(await t.client.commit(val(await t.client.prepare(short, { do: "release", seen: now })), YES));
  assert.deepEqual(t.there.reached, [{ how: "turn", who: "Tables", text: "No, use initials." }]);
  assert.equal(kind(await t.client.prepare(short, { do: "edit", seen: now[0]!, text: "Late" })), "changed");
  assert.equal(kind(await t.client.prepare(short, { do: "release", seen: [] })), "changed");
  val(await t.client.commit(val(await t.client.prepare(short, { do: "hold" })), YES));
  assert.equal(t.there.agentSays(IDS.shortChat, "main", "Tables", "And the year?").state, "held");
  assert.equal(kind(await t.client.prepare(short, { do: "hold" })), "changed");
});

test("a stop is for the turn that was seen, and main hears of it", async () => {
  const t = setup(), b = val(await t.client.open(long)), job = b.jobs![HELPERS.tests]!, p = val(await t.client.prepare(long, { do: "stop", who: tests, job }));
  t.there.finish(IDS.longChat, "Tests");
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  t.there.addHelper(IDS.longChat, { id: "a".repeat(32), name: "Next", brief: "" });
  const again = val(await t.client.open(long)), next = { id: "a".repeat(32), name: "Next" };
  assert.equal(kind(await t.client.prepare(long, { do: "stop", who: next, job })), "changed");
  const done = val(await t.client.commit(val(await t.client.prepare(long, { do: "stop", who: next, job: again.jobs![next.id]! })), YES));
  assert.match(done.notes[0]!, /asked to stop/); assert.equal(done.lost, undefined);
  assert.deepEqual(t.posts().map((x) => x.sub), [`run/${again.jobs![next.id]}/interrupt`]);
  // As the bridge does it: a stopped helper's report can start main.
  assert.deepEqual(said("a stopped helper's end").got![0]!.slice(0, 2), ["turn", "main"]);
  assert.match(val(await t.client.prepare(long, { do: "stop-all" })).cares.join(" "), /starts main again/);
});

test("limits: one at a time, from what was seen, and Auto takes its own yes", async () => {
  const t = setup(), go = (change: Extract<Ask, { do: "limit" }>["change"]) => t.client.prepare(long, { do: "limit", change });
  assert.deepEqual(cfg(val(await t.client.open(long))).config, { helpers: "ask", max_agents: 5, max_hops: 20, per_account: 3, held: false });   // that desktop's own, not the app's idea of them
  assert.equal(kind(await go({ key: "per_account", from: 5, to: 6 })), "changed");
  for (const to of [0, 21, 2.5, NaN]) assert.equal(kind(await go({ key: "max_agents", from: 5, to })), "invalid");
  const auto = val(await go({ key: "helpers", from: "ask", to: "auto" }));
  assert.equal(auto.needsFree, true); assert.match(auto.cares.join(" "), /\.env.*secrets/); assert.match(auto.cares.join(" "), /\/home\/you\/work\//); assert.match(auto.cares[0]!, /Studio/);
  assert.equal(kind(await t.client.commit(auto, { confirmed: true })), "invalid");
  t.there.before("channel", () => { t.there.config(IDS.longChat).helpers = "off"; });
  assert.equal(kind(await t.client.commit(auto, YES)), "changed");
  val(await t.client.commit(val(await go({ key: "per_account", from: 3, to: 5 })), YES));
  assert.deepEqual(t.posts().map((x) => x.body), [{ session_id: IDS.longChat, config: { per_account: 5 } }]);
  assert.equal(cfg(val(await t.client.open(short))).config.per_account, 3);
});

test("a lost answer is unsure, is never sent again, and a look finds what became of it", async () => {
  for (const lost of ["reply", "request"] as const) {
    const t = setup(), desk = createDesk(), ask: Ask = { do: "message", to: reader, text: "Once only." };
    desk.putDraft(IDS.studio, "d", { text: "Once only." });
    const plan = val(await t.client.prepare(long, ask));
    t.world.lose(lost);
    const a = await desk.send(t.client, plan, YES, "d")!;
    assert.equal(a.phase, "unsure");
    assert.equal(desk.send(t.client, val(await t.client.prepare(long, ask)), YES), null);
    assert.equal(desk.count(IDS.studio), 2);
    await desk.look(t.client, plan.target);
    const now = desk.act(IDS.studio, plan.target)!;
    assert.equal(now.phase === "unsure" && now.fate?.state, lost === "reply" ? "looks_done" : "not_seen");
    assert.equal(desk.draft(IDS.studio, "d") === null, lost === "reply");
    assert.equal(t.posts().length, 1); assert.equal(t.there.reached.length, lost === "reply" ? 1 : 0);
    assert.match(actWords(now).text, lost === "reply" ? /it arrived on Studio\. .*Nobody can say that it was read/ : /can still arrive/);
  }
  const t = setup();
  for (const ask of [{ do: "hold" }, { do: "stop-all" }, { do: "limit", change: { key: "max_agents", from: 5, to: 4 } }] as Ask[]) {
    const p = val(await t.client.prepare(long, ask));
    assert.equal((await t.client.find(p)).state, "not_seen");
    t.world.lose("reply");
    assert.equal(kind(await t.client.commit(p, YES)), "uncertain");
    assert.equal((await t.client.find(p)).state, "looks_done", ask.do);
  }
});

test("an unpaired desktop leaves nothing, also an answer that comes after", async () => {
  const t = setup(), desk = createDesk();
  desk.putDraft(IDS.studio, "d", { text: "Mine" }); desk.putDraft(IDS.laptop, "d", { text: "Other" });
  const going = desk.send(t.client, val(await t.client.prepare(long, { do: "hold" })), YES)!;
  desk.forget(IDS.studio);
  await going;
  assert.deepEqual(desk.acts(IDS.studio), []); assert.equal(desk.draft(IDS.studio, "d"), null); assert.deepEqual(desk.draft(IDS.laptop, "d"), { text: "Other" });
  // The same chat id on another desktop is another chat.
  const other = createTeamClient({ link: t.world.link, desktop: t.app.desktop(IDS.laptop), guard: () => null }), plan = val(await t.client.prepare(long, { do: "stop-all" }));
  assert.equal(kind(await other.commit(plan, YES)), "invalid"); assert.equal(desk.send(other, plan, YES), null);
  t.world.desktop(IDS.studio).removeDevice();
  assert.equal(kind(await t.client.open(long)), "refused");
  assert.equal(kind(await t.client.commit(plan, YES)), "refused");
  assert.equal(t.posts().length, 1);
});

test("an answer this app can't read is no answer", async () => {
  const link: NodeLink = { request: async (r) => (r.path === "/node/info" ? { status: 200, body: { id: IDS.studio, name: "Studio", level: "admin" } } : { status: 200, body: { config: {}, messages: [], rows: [] } }) } as NodeLink;
  const app = createMystical({ link, pairing: {} as never });
  assert.equal(kind(await createTeamClient({ link, desktop: app.desktop(IDS.studio), guard: () => null }).open(long)), "desktop");
});

test("the rules name what doesn't go along in this very chat", async () => {
  const t = setup(), r = ruleWords(val(await t.client.rules(long))), text = (title: string) => r.find((x) => x.title === title)!.text;
  assert.match(text("Git"), /may not commit or push\. For a helper the project's setting holds: a commit or push asks first/);
  assert.match(text("Where one that writes works"), /\.env files at the top of the repository are copied/);
  assert.match(text("Where one that reads works"), /on Studio, .*\/home\/you\/work\//);
  assert.match(text("Tools"), /For this chat alone: Tools switched off: WebFetch\. A helper doesn't have that/);
  assert.match(text("Who may start one"), /don't use a helper/);
  assert.match(text("Access"), /no lock/);
});

// ── What can start an agent that nobody looked at ───────────────────────────

test("when a card comes is told as the desktop decides it, and never as always", async () => {
  const table = said("when a helper asks first").body.table as { helpers: "off" | "ask" | "auto"; words: string; here: string; there: string }[], at = (h: string, w: string) => table.find((x) => x.helpers === h && x.words === w)!;
  assert.equal(at("ask", "no word of it").here, "card");
  for (const w of ["asks for one", "says no to one", "asked, then the panel says no"]) assert.equal(at("ask", w).here, "starts", w);
  assert.equal(at("ask", "the panel alone asks").here, "card");
  assert.ok(table.every((x) => (x.helpers === "off" ? x.here === "refused" && x.there === "refused" : x.there === "card") && (x.helpers !== "auto" || x.here === "starts")));
  const t = setup(), words = async (helpers: "off" | "ask" | "auto") => { t.there.config(IDS.longChat).helpers = helpers; const r = ruleWords(val(await t.client.rules(long))); return (title: string) => r.find((x) => x.title === title)?.text ?? ""; };
  const ask = await words("ask"), auto = await words("auto"), off = await words("off");
  assert.match(ask("Who may start one"), /When the main agent wants a helper/); assert.match(ask("Who may start one"), /What you write from this tab doesn't count/);
  for (const w of [ask, auto]) assert.match(w("On another machine"), /also with “Start without asking” and whatever your last prompt says/);
  assert.match(off("Who may start one"), /or on another machine/); assert.equal(off("On another machine"), "");
  for (const w of [ask, auto, off]) assert.match(w("An agent's own sub-agents"), /“Off” doesn't stop them/);
  assert.equal(HELPERS_WORDS.ask, "Ask, with exceptions");
  const b = val(await t.client.open(long));
  assert.match(helperChoice(b, "ask").join(), /unless/); assert.match(helperChoice(b, "off").join(), /aren't covered/); assert.match(helperChoice(b, "auto").join(), /Studio.*\.env.*project's Git setting.*another machine still asks/);
});

test("what a card's Allow reaches is said as the desktop does it", () => {
  const far = said("how far an Allow reaches").body, away = said("how far an Allow for another machine reaches").body, here = delegationCard("delegate")!, there = delegationCard("spawn_on_node")!;
  assert.deepEqual(far, { "not now starts": 0, "the same turn after": "starts", "the next turn after": "card", "helpers after for this chat": "auto", "a later turn": "starts", "another machine": "card" });
  assert.match(here.scopes.turn, /until the turn ends/); assert.match(here.scopes.chat, /this whole chat/);
  assert.deepEqual(away, { "the same folder": "starts", "another folder there": "card", here: "card", helpers: "ask" });
  assert.match(there.scopes.chat, /this same folder on that machine/);
  const one = said("the card for a helper").body, two = said("the card for a helper on another machine").body.card;
  assert.deepEqual(one.card.scopes, ["turn", "chat"]); assert.deepEqual(two.scopes, ["chat"]); assert.ok(two.target.path && two.target.machine);
  assert.ok(one.brief > 140 && one.card.detail.split("): ")[1].length === 140 && !("input" in one.card));
  assert.match(here.cares.join(" "), /first 140 characters.*\.env/); assert.equal(delegationCard("Bash"), null);
  const copy = said("what a writer's copy gets").body;
  assert.deepEqual(copy.got, [".env", ".env.local", "node_modules"]); assert.deepEqual(copy.linked, ["node_modules"]);
});

test("a stop says what can start after it, with and without a hold", async () => {
  assert.equal(said("a stop without hold").body.then[1][0], "turn");
  assert.deepEqual([said("a stop on hold").body.then.length, said("a stop on hold").body["at the release"][0][1]], [1, "main"]);
  const t = setup(), stop: Ask = { do: "stop-all" };
  assert.match(val(await t.client.prepare(long, stop)).cares.join(" "), /starts main again\. Hold the messages first/);
  t.there.deaf.add("Tests");
  t.there.agentSays(IDS.longChat, "main", "Tests", "Then the refunds.");
  const p = val(await t.client.prepare(long, stop));
  assert.deepEqual(p.prompts.map((x) => x.text), ["Then the refunds."]); assert.match(p.cares.join(" "), /can start by itself/);
  t.there.config(IDS.longChat).held = true;
  const held = val(await t.client.prepare(long, stop));
  assert.deepEqual(held.prompts, []); assert.match(held.cares.join(" "), /A release sends it, and that can start main/);
  t.there.reached.length = 0;
  val(await t.client.commit(p, YES));                       // the hold since doesn't get in its way
  assert.ok(t.there.reached.every((x) => x.how === "stop"));
  assert.ok(t.there.messages(IDS.longChat).some((m) => m.kind === "result" && m.state === "held"));
  // The report that waits is in the release's review, with whom it starts.
  const rel = val(await t.client.prepare(long, { do: "release", seen: heldOf(t.there.messages(IDS.longChat)) }));
  assert.ok(rel.runs.some((r) => r.name === "main")); assert.ok(rel.prompts.some((x) => /was stopped by the user/.test(x.text))); assert.ok(rel.prompts.some((x) => x.text === "Then the refunds." && /waits in line/.test(x.head)));
});

test("a release tells of the limit, of what waits in line, and of nobody there, and refuses what it can't show", async () => {
  const real = said("the limit of messages").body;
  assert.deepEqual([real["past the limit"], real["past the limit, released"], real["the next one after a release"], real["the next one after your word"]], ["held", "delivered", "held", "queued"]);
  const t = setup(), all = t.there.messages(IDS.shortChat), go = () => t.client.prepare(short, { do: "release", seen: heldOf(all) });
  t.there.config(IDS.shortChat).max_hops = 2;
  const p = val(await go());
  assert.match(p.cares.join(" "), /limit of 2 messages .* is reached.*held again, until you write/);
  assert.deepEqual(p.prompts.map((x) => x.text), heldOf(all).map((m) => m.body));
  all.push({ ...all[0]!, id: "q1", recipient: "Tables", sender: "main", body: "Waits.", state: "queued" });
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  all.push({ ...all[0]!, id: "q2", recipient: "Gone", sender: "main", body: "For nobody.", state: "held" });
  assert.match(val(await go()).cares.join(" "), /Nobody is called Gone now/);
  for (let i = 0; all.length < 230; i++) all.push({ ...all[0]!, id: `h${i}`, body: `More ${i}` });
  assert.equal(kind(await t.client.prepare(short, { do: "release", seen: heldOf(all.slice(-200)) })), "invalid");
  assert.deepEqual(t.posts(), []);
});

test("taken is never told as delivered", async () => {
  const real = said("yours on hold when it can't be taken").body;
  assert.deepEqual(real, { answered: "queued", stored: "queued", "after a turn's end on hold": "queued", "after the release": "delivered" });
  assert.deepEqual(said("the same words twice").body, { "an agent's": ["delivered", "dropped"], yours: ["delivered", "delivered"] });
  const t = setup(), desk = createDesk(), say = async (text: string) => { desk.putDraft(IDS.studio, "d", { text }); return (await desk.send(t.client, val(await t.client.prepare(long, { do: "message", to: tests, text })), YES, "d"))!; };
  const fine = await say("Same.");
  assert.match(actWords(fine).text, /Nobody can say that it was read/); assert.equal(desk.draft(IDS.studio, "d"), null);
  await say("Same.");
  assert.equal(t.there.reached.filter((x) => x.text === "Same.").length, 2);      // yours is never taken for a repeat
  t.there.config(IDS.longChat).held = true; t.there.deaf.add("Tests");
  const waits = await say("On hold.");
  assert.match(actWords(waits).text, /isn't delivered yet.*not while the messages are on hold.*Don't send it a second time/);
  t.there.dropNext = true;
  const lost = await say("Nobody.");
  assert.equal(lost.phase === "done" && lost.done.lost, true); assert.equal(actWords(lost).tone, "bad"); assert.deepEqual(desk.draft(IDS.studio, "d"), { text: "Nobody." });
  assert.match(deliveryWords(undefined, false).text, /isn't known/);
  // No answer and dropped there: the look says so, and the words stay.
  desk.putDraft(IDS.studio, "d", { text: "Gone." });
  const plan = val(await t.client.prepare(long, { do: "message", to: tests, text: "Gone." }));
  t.there.dropNext = true; t.world.lose("reply");
  assert.equal((await desk.send(t.client, plan, YES, "d"))!.phase, "unsure");
  await desk.look(t.client, plan.target);
  const now = desk.act(IDS.studio, plan.target)!;
  assert.equal(now.phase === "unsure" && now.fate?.state, "lost"); assert.deepEqual(desk.draft(IDS.studio, "d"), { text: "Gone." });
});

test("a stop and a hold go out while another answer is missing, and an open message is remembered", async () => {
  const t = setup(), desk = createDesk(), go = async (at: { chatId: string }, ask: Ask) => desk.send(t.client, val(await t.client.prepare(at, ask)), YES);
  t.world.lose("request");
  assert.equal((await go(short, { do: "release", seen: heldOf(t.there.messages(IDS.shortChat)) }))!.phase, "unsure");
  assert.equal(await go(short, { do: "release", seen: heldOf(t.there.messages(IDS.shortChat)) }), null);
  t.there.config(IDS.shortChat).held = false;               // it did arrive, late
  assert.equal((await go(short, { do: "hold" }))!.phase, "done");
  assert.equal(desk.loose(IDS.studio, `${IDS.shortChat} hold`), true);
  t.world.lose("request");
  assert.equal((await go(long, { do: "stop-all" }))!.phase, "unsure");
  assert.equal((await go(long, { do: "stop-all" }))!.phase, "done");
  t.world.lose("request");
  const ask: Ask = { do: "message", to: reader, text: "x" }, open = (await go(long, ask))!;
  desk.settle(IDS.studio, open.plan.target);
  assert.equal(desk.loose(IDS.studio, open.plan.target), true);
  desk.forget(IDS.studio);
  assert.equal(desk.loose(IDS.studio, open.plan.target), false);
});

test("what lets more start asks the app's holds, and what lets fewer never does", async () => {
  const t = setup({ guard: () => "A flow waits here." }), go = (change: Extract<Ask, { do: "limit" }>["change"]) => t.client.prepare(long, { do: "limit", change });
  assert.equal(kind(await go({ key: "helpers", from: "ask", to: "auto" })), "blocked"); assert.equal(kind(await go({ key: "max_agents", from: 5, to: 6 })), "blocked");
  for (const c of [{ key: "helpers", from: "ask", to: "off" }, { key: "max_agents", from: 5, to: 4 }] as const) assert.equal(kind(await go(c)), "ok");
  assert.equal(said("a new helper on hold").body.started, 1);
  assert.match(val(await t.client.prepare(long, { do: "hold" })).cares.join(" "), /doesn't stop main from starting a new helper/);
});

test("a helper on another machine is named as one, and a chat that came back isn't away", async () => {
  const id = "9".repeat(32), t = setup();
  t.there.addHelper(IDS.longChat, { id, name: "Far", brief: "", status: "done", write: true, node: IDS.attic });
  t.there.messages(IDS.longChat).push({ id: "b1", sender: "main", recipient: "Far", kind: "brief", body: "x", state: "delivered", at: 0, meta: { node: "Attic" } });
  const b = val(await t.client.open(long)), far = b.rows.find((r) => r.name === "Far")!;
  assert.equal(machineOf(far, cfg(b).messages), "Attic"); assert.match(kindWords(far, cfg(b).messages), /on Attic/);
  const run = val(await t.client.prepare(long, { do: "message", to: { id, name: "Far" }, text: "x" })).runs[0]!;
  assert.deepEqual([run.away, run.git, run.folder], [true, null, null]); assert.match(runWords(run, "Studio"), /that machine's Git setting/);
  for (const [node, away] of [['{"id": ""}', false], [`{"id": "${IDS.attic}"}`, true], ["", false]] as const) {
    const u = setup({ specs: { [IDS.studio]: { on: true, chats: { [IDS.longChat]: { away: { node, rows: null } } } } } });
    assert.equal(!!val(await u.client.open(long)).away, away, node);
    u.world.desktop(IDS.studio).setLevel("work");
    assert.equal(!!val(await u.client.open(long)).away, away, node);
  }
});

test("the folder is asked for what main gets or lets start, the request is carried whole, and an ended client sends nothing", async () => {
  const world = createTeamWorld({ clock: manualClock(), latencyMs: 0 }), there = world.team(IDS.studio), asked: [string, boolean][] = [], carried: string[][] = [];
  let off: string | null = null;
  const client = createTeamClient({ link: world.link, desktop: createMystical(world).desktop(IDS.studio), guard: () => null, folder: async (id, queued) => { asked.push([id, queued]); return off; }, carry: (ids, act) => { carried.push([...ids]); return act(); } });
  const main = { id: IDS.shortChat, name: "main" }, toMain: Ask = { do: "message", to: main, text: "x" }, tables = { id: HELPERS.tables, name: "Tables" };
  const ready = val(await client.prepare(short, toMain));
  assert.deepEqual(asked, [[IDS.shortChat, true]], "an idle main starts through the queue");
  off = "In a worktree.";
  assert.equal(kind(await client.commit(ready, YES)), "blocked");
  for (const change of [{ key: "helpers", from: "ask", to: "auto" }, { key: "max_agents", from: 5, to: 6 }] as const) assert.equal(kind(await client.prepare(short, { do: "limit", change })), "blocked");
  val(await client.commit(val(await client.prepare(short, { do: "limit", change: { key: "max_agents", from: 5, to: 4 } })), YES));
  val(await client.commit(val(await client.prepare(short, { do: "message", to: tables, text: "x" })), YES));
  assert.deepEqual(carried, [[], [IDS.shortChat, HELPERS.tables]]);
  const n = world.traffic.length, stop = val(await client.prepare(short, { do: "stop-all" }));
  client.end();
  const before = world.traffic.length;
  assert.deepEqual([kind(await client.commit(stop, YES)), kind(await client.prepare(short, toMain))], ["changed", "changed"]);
  assert.ok(before > n && world.traffic.length === before, "it doesn't even read");
  assert.equal(there.reached.length, 1);
});

test("a turn on another machine with helpers there isn't stopped unseen, and one that is told of none stops as before", async () => {
  const helper = { key: "x", kind: "member", name: "There", status: "running", needs: false, detail: true } as AgentRow;
  for (const [rows, route, end] of [[[helper], "review", "blocked"], [null, "plain", "ok"]] as const) {
    const t = setup({ specs: { [IDS.studio]: { on: true, chats: { [IDS.shortChat]: { away: { node: "other", rows: rows as AgentRow[] | null } } } } } });
    t.world.desktop(IDS.studio).sendThere(IDS.shortChat, "Work on.");
    const jobs = await t.desktop.running(); assert.ok(jobs.ok);
    const got = await t.client.prepare(short, { do: "stop", who: { id: IDS.shortChat, name: "main" }, job: jobs.value.jobs.find((j) => j.session_id === IDS.shortChat)!.job_id });
    assert.deepEqual([await t.client.stopRoute(short), kind(got)], [route, end]);
    if (!got.ok) assert.match((got.problem as { message: string }).message, /runs on another machine and has helpers there.*Stop it on that machine/);
    assert.deepEqual(t.posts(), []);
  }
});

test("of a tool rule only Claude's own tools are named; anything else is counted, and a change of it still counts", async () => {
  // Invented. None has brackets round its words, or not where a tool's rule has them.
  const odd = ["sk-invented-0042", "mcp__acme_payroll", "mcp__acme_payroll__export", "AcmeKey0042(x)", "/home/you/acme/secret.txt", "bash", " Bash", "Bash(rm)\nacme-0042", "constructor", "Bash Acme"];
  assert.deepEqual(toolLabels(["Bash", "WebFetch", "Edit(/home/you/acme/**)", ...odd]), ["Bash", "WebFetch", "Edit in part, by a rule", "2 rules for MCP servers", "8 other rules"]);
  assert.deepEqual([toolLabels([]), toolLabels(["x"])], [[], ["1 other rule"]]);
  const spec: TeamSpec = structuredClone(STUDIO), tables = spec.chats![IDS.shortChat]!.helpers![0]!;
  tables.toolsOff = ["WebFetch", ...odd]; spec.chats![IDS.shortChat]!.toolsOff = odd;
  const t = setup({ specs: { [IDS.studio]: spec } }), ask: Ask = { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "x" }, p = val(await t.client.prepare(short, ask)), rules = val(await t.client.rules(short));
  const shown = JSON.stringify([p, val(await t.client.open(short)), rules, ruleWords(rules), runWords(p.runs[0]!, "Studio")]);
  assert.doesNotMatch(shown, /acme|0042|constructor/i); assert.match(shown, /WebFetch, 2 rules for MCP servers, 8 other rules\. This phone doesn't show the words of a rule/);
  // The same labels, another rule: not what was looked at.
  t.there.helper(IDS.shortChat, "Tables").toolsOff = ["WebFetch", ...odd.slice(1), "sk-invented-0043"];
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  // Rules that can't be read are no rules to go by.
  t.there.helper(IDS.shortChat, "Tables").toolsOff = [{ rule: "Bash" }] as unknown as string[];
  assert.equal(kind(await t.client.prepare(short, ask)), "desktop");
  assert.deepEqual(t.posts(), []);
});

test("a writer whose copy is gone starts no turn, and a changed tool rule is a changed plan, its words kept nowhere", async () => {
  const spec: TeamSpec = structuredClone(STUDIO), tables = spec.chats![IDS.shortChat]!.helpers![0]!;
  tables.toolsOff = ["Bash(curl -H token-abc:*)"];
  const t = setup({ specs: { [IDS.studio]: spec } }), ask: Ask = { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "x" }, p = val(await t.client.prepare(short, ask));
  assert.deepEqual(p.runs[0]!.toolsOff, ["Bash in part, by a rule"]);
  assert.ok(![p, val(await t.client.open(short)), val(await t.client.open({ chatId: HELPERS.tables })), val(await t.client.rules(short))].some((x) => JSON.stringify(x).includes("token-abc")));
  const h = t.there.helper(IDS.shortChat, "Tables");
  h.toolsOff = ["Bash(curl -H token-xyz:*)"];
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  h.has_copy = false;
  const gone = await t.client.prepare(short, ask);
  assert.match(gone.ok ? "" : (gone.problem as { message: string }).message, /copy of the code of Tables isn't there/);
  assert.deepEqual(t.posts(), []);
});
