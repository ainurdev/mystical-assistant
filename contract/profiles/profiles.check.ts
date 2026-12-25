/**
 * node --test contract/profiles/profiles.check.ts
 *
 * answers.json is the independent side: contract/profiles/real_answers.py got it from the real
 * handlers. The mock is held to its statuses, words and fields, and the client to what it was
 * sent. The rest is behaviour on synthetic desktops, by an id each (A01…) for the report.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical, type NodeLink } from "../../shared/node/index.ts";
import { askChange, askMove, createProfilesClient, modeView, needsCare, recentOnly, sayMoved, sayOutcome, sayProfileProblem, tellApart,
  type AgentMove, type AgentProfile, type Asked, type Change, type Fields, type Outcome, type ProfileResult, type Review } from "../../shared/profiles/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createProfilesDemo } from "./mock.ts";

interface Said { name: string; level: "run" | "work" | "admin"; method: "GET" | "POST"; path: string; sent?: Record<string, unknown>; status: number; body: Record<string, any> }
const { answers, facts } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[]; facts: Record<string, Record<string, unknown>> };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const YES = { confirmed: true } as const, CHAT = IDS.shortChat;
const val = <T>(r: ProfileResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => (r.ok ? "ok" : r.problem!.kind);
const all = (a: Asked): string => a.lines.map((l) => l.text).join("\n");
const F = (more: Partial<Fields> = {}): Fields => ({ name: "Fresh", account: "", model: "", mode: "default", effort: "", ...more });
const WRITES = /\/(profiles|project\/profile|session\/profile)$/;

function demo(o: Parameters<typeof createProfilesDemo>[0] = {}) {
  const { world, profiles } = createProfilesDemo({ clock: manualClock(), latencyMs: 0, ...o }), app = createMystical(world);
  const at = (id: string) => ({ c: createProfilesClient(world.link, app.desktop(id)), there: profiles.get(id)!, desk: world.desktop(id) });
  /** The writes that left, and what was in them. */
  const wrote = () => world.traffic.filter((r) => r.method === "POST" && WRITES.test(r.path)).map((r) => ({ to: r.nodeId, path: r.path.replace("/node/api/", ""), body: r.body as Record<string, unknown> }));
  return { world, app, at, wrote, ...at(IDS.studio) };
}
type Demo = ReturnType<typeof demo>;
const profile = async (c: Demo["c"], id: string): Promise<AgentProfile> => val(await c.list()).profiles.find((p) => p.id === id)!;
const edit = async (c: Demo["c"], id: string, fields: Partial<Fields>): Promise<Change> => { const was = await profile(c, id); return { do: "edit", was, fields: { ...was, ...fields } }; };

// ── Against the bridge's own answers ─────────────────────────────────────────

test("A01 the mock says what the bridge said", async () => {
  const { world, there, desk } = demo(), link = world.link, ids = new Map<unknown, string>();
  desk.spec.profiles = []; there.picked = null; desk.experimental = false;
  const run = async (name: string, sent?: Record<string, unknown>, path = said(name).path) => {
    const a = said(name);
    desk.setLevel(a.level);
    const got = await link.request({ nodeId: IDS.studio, method: a.method, path, ...(sent ?? a.sent ? { body: sent ?? a.sent } : {}) });
    const body = got.body as Record<string, any>;
    assert.equal(got.status, a.status, name);
    assert.equal(body.error, a.body.error, name);
    for (const k of Object.keys(body)) assert.ok(k in a.body, `${name}: the bridge sends no "${k}"`);
    for (const k of ["profile", "session"]) for (const f of Object.keys(body[k] ?? {})) assert.ok(f in a.body[k], `${name}: no "${f}" in its ${k}`);
    if (a.body.profile) ids.set(a.body.profile.id, body.profile.id);
    return body;
  };
  const mapped = (name: string) => Object.fromEntries(Object.entries(said(name).sent!).map(([k, v]) => [k, ids.get(v) ?? v]));
  const again = (...names: string[]) => names.reduce((p, n) => p.then(() => run(n, mapped(n))), Promise.resolve<unknown>(null));
  assert.equal((await run("no profiles")).default, null);
  await again("made below admin", "the first profile");
  assert.equal((await run("the first is the default")).default, ids.get(said("the first profile").body.profile.id), "nobody picked it");
  const born = (await run("a new chat on that default")).session;
  assert.deepEqual([born.profile_id, born.permission_mode], [ids.get(said("a new chat on that default").body.session.profile_id), said("a new chat on that default").body.session.permission_mode]);
  await again("one without a mode", "one for Codex", "a name that is taken", "no name", "a login nobody has", "a mode nobody has",
    "only the mode changed", "another agent for a profile", "an edit of one that's gone", "an edit below admin", "the default picked", "a default nobody has",
    "a project's own", "a project's own below admin", "a project's own nobody has", "a project that isn't there", "a project's own taken off", "a word it doesn't know");
  const codex = ids.get(said("one for Codex").body.profile.id)!, careful = ids.get(said("the first profile").body.profile.id)!;
  const look = (name: string, chat: string, p = codex) => run(name, undefined, `/node/api/session/handoff?session=${chat}&profile=${p}`);
  const move = (name: string, chat: string, p = codex) => run(name, { ...said(name).sent, session_id: chat, profile_id: p });
  await run("one chat", undefined, `/node/api/session/brief?session=${CHAT}`);
  await run("one chat below admin", undefined, `/node/api/session/brief?session=${CHAT}`);
  await run("one chat that's gone");
  await look("a look with Experimental off", CHAT);
  await move("a move with Experimental off", CHAT);
  desk.experimental = true;
  await look("a look", CHAT);
  await look("a look at one that's gone", CHAT, "p_none");
  await move("moved, the last turns", CHAT);
  assert.deepEqual(there.handoffs.get(CHAT), { from: "claude", to: "codex", scope: facts["what the next turn is told"]!.scope });
  assert.equal((await look("a look back", CHAT, careful)).resumes, true);
  await move("moved back", CHAT, careful);
  there.helpers.add(CHAT);
  await move("a move of a helper", CHAT);
  await again("a Codex profile removed", "removed twice");
});

test("A02 the client sends what the bridge was sent, and only what differs", async () => {
  const { c, wrote } = demo();
  const keys = (name: string) => Object.keys(said(name).sent!).sort();
  await c.apply(val(await c.review({ do: "create", agent: "claude", fields: F() })), YES);
  await c.apply(val(await c.review(await edit(c, "p_careful", { mode: "acceptEdits" }))), YES);
  await c.apply(val(await c.review({ do: "default", to: await profile(c, "p_plain") })), YES);
  await c.apply(val(await c.review({ do: "project", project: "/shop", to: await profile(c, "p_codex") })), YES);
  await c.apply(val(await c.review({ do: "remove", was: await profile(c, "p_free") })), YES);
  await c.move(val(await c.reviewMove(CHAT, "p_codex")), "recent", YES);
  assert.deepEqual(wrote().map((w) => Object.keys(w.body).sort()),
    ["the first profile", "only the mode changed", "the default picked", "a project's own", "a Codex profile removed", "moved, the last turns"].map(keys));
  assert.deepEqual(wrote()[1]!.body, { action: "update", id: "p_careful", mode: "acceptEdits" });
});

test("A03 what no answer says is still how the bridge does it", () => {
  assert.deepEqual(facts["a chat whose Codex profile was removed"], { effort: null, handoff: null, model: null, permission_mode: null, profile_id: null }, "on Claude, and Claude isn't told");
  assert.equal(facts["a chat whose Claude profile was removed"]!.permission_mode, "acceptEdits");
  assert.deepEqual([said("a look at a chat from the editor").body.turns, said("a move of a chat from the editor").status], [0, 200], "its history is lost without a word");
});

// ── Scope and warnings ───────────────────────────────────────────────────────

test("A04 a first profile says that it becomes the default, before it is made", async () => {
  const { c, there, wrote } = demo();
  there.desktop.spec.profiles = []; there.desktop.spec.chats.forEach((x) => { x.chat.profile_id = null; });
  const r = val(await c.review({ do: "create", agent: "claude", fields: F({ mode: "bypassPermissions" }) })), a = askChange(r, "Studio");
  assert.equal(r.becomesDefault, true);
  assert.deepEqual(r.newChats?.projects, ["/labs/weather", "/notes", "/shop"]);
  assert.match(all(a), /becomes it by itself[\s\S]*every project[\s\S]*Bypass/);
  assert.ok(a.care && !wrote().length, "a look sends nothing");
  const codex = val(await c.review({ do: "create", agent: "codex", fields: F({ mode: "ask" }) }));
  assert.equal(codex.becomesDefault, false, "the desktop's own default is a Claude one");
  const o = await c.apply(r, YES);
  assert.ok(o.state === "done" && o.now.default === o.now.profiles[0]!.id);
  assert.match(sayOutcome(r, o, "Studio").body, /now start on "Fresh"/);
});

test("A05 an edit names its chats, their queues, and who keeps a mode set by hand", async () => {
  const { c, desk } = demo();
  desk.pauseQueue(CHAT, true); desk.queueThere(CHAT, "Then sort the shelves"); desk.queueThere(CHAT, "And the magazines");
  const free = await edit(c, "p_careful", { mode: "bypassPermissions" });
  let r = val(await c.review(free)), a = askChange(r, "Studio");
  assert.deepEqual([r.chats.map((x) => x.title), r.waiting?.prompts], [["Tidy the reading list"], 2]);
  assert.match(all(a), /Ask first → Bypass[\s\S]*Tidy the reading list[\s\S]*next turn[\s\S]*asks less than now[\s\S]*2 prompts wait in this chat[\s\S]*Bypass/);
  desk["chats"].get(CHAT)!.chat.permission_mode = "plan";
  r = val(await c.review(free)); a = askChange(r, "Studio");
  assert.equal(r.chats[0]!.then.id, "plan");
  assert.match(all(a), /keeps what was set there by hand/);
  assert.equal(r.waiting?.prompts, 0, "its queue runs in Plan still");
});

test("A06 a mode that is missing, unfamiliar or asks nothing is never told as a careful one", async () => {
  for (const [agent, id, named] of [["claude", null, false], ["claude", "auto", false], ["claude", "dontAsk", true], ["claude", "bypassPermissions", true], ["codex", "full-access", true], ["kimi", "auto", true], ["claude", "constructor", true], ["kimi", "yolo", true]] as const) {
    assert.ok(needsCare(modeView(agent, id, named)), `${agent} ${id}`);
  }
  assert.ok(!needsCare(modeView("claude", "default", true)) && !needsCare(modeView("codex", "read-only", true)));
  const { c, desk } = demo();
  desk.fallbackMode = "bypassPermissions";
  const a = askChange(val(await c.review(await edit(c, "p_careful", { mode: "" }))), "Studio");
  assert.match(all(a), /Studio's own, now Bypass\. It can be changed there/);
  assert.ok(a.care);
  const lonely = askChange(val(await c.review({ do: "remove", was: await profile(c, "p_careful") })), "Studio");
  assert.match(all(lonely), /picks another one itself/, "the default goes with it");
});

test("A07 defaults: the project alone, or every project but those with their own", async () => {
  const { c, desk } = demo();
  const one = askChange(val(await c.review({ do: "project", project: "/shop", to: await profile(c, "p_codex") })), "Studio");
  assert.match(all(one), /New chats in Shop start on "Codex" from now on, instead of "Careful"[\s\S]*run on Codex, not Claude[\s\S]*keep what they have/);
  desk.spec.projectDefaults!["/shop"] = "p_careful";
  const r = val(await c.review({ do: "default", to: await profile(c, "p_free") }));
  assert.deepEqual(r.newChats?.projects, ["/labs/weather", "/notes"]);
  assert.match(all(askChange(r, "Studio")), /New chats on Studio, except in Shop, start on "Hands off"/);
  assert.equal(kind(await c.review({ do: "project", project: "/nowhere", to: await profile(c, "p_codex") })), "not_found", "the desktop would take it");
  assert.equal(kind(await c.review({ do: "default", to: await profile(c, "p_careful") })), "invalid", "it is that already");
});

test("A08 removing another agent's profile says that Claude hasn't read its chats", async () => {
  const { c, desk } = demo();
  await c.move(val(await c.reviewMove(CHAT, "p_codex")), "whole", YES);
  const r = val(await c.review({ do: "remove", was: await profile(c, "p_codex") })), a = askChange(r, "Studio");
  assert.match(all(a), /goes on with Claude[\s\S]*hasn't read what Codex did/);
  assert.equal((await c.apply(r, YES)).state, "done");
  assert.deepEqual([desk["brief"](desk["chats"].get(CHAT)!.chat).agent], ["claude"]);
});

// ── Nothing goes out on an old yes, and nothing twice ────────────────────────

test("A09 a stale choice sends nothing", async () => {
  const { c, there, desk, wrote } = demo();
  const change = await edit(c, "p_careful", { effort: "high" }), r = val(await c.review(change));
  there.edit("p_careful", { mode: "bypassPermissions" });
  assert.equal((await c.apply(r, YES)).state, "stale", "the profile");
  assert.equal(kind(await c.review(change)), "conflict", "the form was opened on another record");
  const d = val(await c.review({ do: "default", to: await profile(c, "p_plain") }));
  desk.fallbackMode = "bypassPermissions";
  assert.equal((await c.apply(d, YES)).state, "stale", "the mode behind a missing one");
  const m = val(await c.reviewMove(CHAT, "p_codex"));
  there.edit("p_codex", { mode: "full-access" });
  assert.equal((await c.move(m, "whole", YES)).state, "stale", "the target's mode");
  const g = val(await c.review({ do: "remove", was: await profile(c, "p_free") }));
  desk.spec.profiles = desk.spec.profiles!.filter((p) => p.id !== "p_free");
  assert.equal((await c.apply(g, YES)).state, "stale", "gone already");
  const again = val(await c.reviewMove(CHAT, "p_codex"));
  assert.equal((await c.move(again, "whole", {} as typeof YES)).state, "refused", "nobody said yes");
  assert.deepEqual(wrote(), []);
});

test("A10 access lowered in between: nothing is sent, and a guest may only look", async () => {
  const { c, desk, wrote, at } = demo();
  const r = val(await c.review({ do: "create", agent: "claude", fields: F() })), m = val(await c.reviewMove(CHAT, "p_codex"));
  desk.setLevel("work");
  for (const o of [await c.apply(r, YES), await c.move(m, "whole", YES)]) assert.ok(o.state === "refused" && o.problem.kind === "access");
  assert.equal(val(await c.list()).rights.level, "work");
  const attic = at(IDS.attic).c;
  assert.equal(val(await attic.list()).rights.level, "run");
  assert.equal(kind(await attic.review({ do: "create", agent: "claude", fields: F() })), "access");
  assert.deepEqual(wrote(), []);
  // Lowered at the very moment of the write: the desktop's no is final.
  desk.setLevel("admin");
  const { link } = demo().world, late: NodeLink = { request: async (q) => (q.method === "POST" ? { status: 403, body: { error: "this device's access (work) doesn't include that" } } : link.request(q)) };
  const l = createProfilesClient(late, createMystical({ link: late, pairing: demo().world.pairing }).desktop(IDS.studio));
  const o = await l.apply(val(await l.review({ do: "create", agent: "claude", fields: F() })), YES);
  assert.ok(o.state === "refused" && o.problem.kind === "access");
});

test("A11 two desktops with one name, one profile id and one profile name stay apart", async () => {
  const d = demo({ twins: true }), tower = d.at(IDS.tower), nodes = await d.app.machines();
  const [a, b] = [tellApart(nodes, IDS.studio), tellApart(nodes, IDS.tower)];
  assert.deepEqual([a, b, tellApart(nodes, IDS.laptop)], ["Studio (192.168.1.20)", "Studio (192.168.1.31)", "Laptop"]);
  assert.notEqual(tellApart(nodes.map((n) => ({ ...n, endpoint: nodes[0]!.endpoint })), IDS.studio), tellApart(nodes.map((n) => ({ ...n, endpoint: nodes[0]!.endpoint })), IDS.tower));
  const r = val(await d.c.review(await edit(d.c, "p_careful", { effort: "high" })));
  assert.equal((await tower.c.apply(r, YES)).state, "refused", "the other Studio has the same profile");
  assert.deepEqual(d.wrote(), []);
  assert.equal((await d.c.apply(r, YES)).state, "done");
  assert.deepEqual([d.there.get("p_careful")!.effort, tower.there.get("p_careful")!.effort], ["high", ""]);
  assert.deepEqual(d.wrote().map((w) => w.to), [IDS.studio]);
});

test("A12 a lost reply: read again, never sent again, and success only when it shows", async () => {
  for (const what of ["reply", "request"] as const) {
    const { c, world, wrote } = demo(), cut = () => world.lose(what, (r) => r.method === "POST" && WRITES.test(r.path));
    const changes: Change[] = [{ do: "create", agent: "claude", fields: F() }, await edit(c, "p_careful", { effort: "high" }), { do: "default", to: await profile(c, "p_plain") },
      { do: "project", project: "/shop", to: await profile(c, "p_codex") }, { do: "remove", was: await profile(c, "p_free") }];
    for (const [i, change] of changes.entries()) {
      const r = val(await c.review(change));
      cut();
      const o = await c.apply(r, YES), t = sayOutcome(r, o, "Studio");
      assert.equal(o.state, what === "reply" ? "done" : "unsure", `${change.do}, ${what} lost`);
      assert.ok(o.state === "done" || o.state === "unsure" ? !o.heard : false);
      assert.equal(t.tone, what === "reply" ? "ok" : "warn");
      assert.equal(wrote().length, i + 1, "once");
    }
    const m = val(await c.reviewMove(CHAT, "p_codex"));
    cut();
    const o = await c.move(m, "whole", YES);
    assert.equal(o.state, what === "reply" ? "done" : "unsure");
    assert.match(sayMoved(m, o, "Studio").body, what === "reply" ? /shows that it moved/ : /may yet arrive/);
    assert.equal(wrote().length, changes.length + 1);
  }
});

test("A13 cut off entirely: not known, whatever the desktop said", async () => {
  const { c, world, there, wrote } = demo(), r = val(await c.review(await edit(c, "p_careful", { effort: "high" })));
  there.atWrite = () => { world.down.add("lan"); };
  const o = await c.apply(r, YES);
  assert.deepEqual(o, { state: "unsure", now: null, heard: true });
  assert.match(sayOutcome(r, o, "Studio").title, /isn't known/);
  assert.equal(wrote().length, 1);
});

test("A14 somebody else's change at that very moment isn't called success", async () => {
  const { c, there } = demo(), r = val(await c.review(await edit(c, "p_careful", { effort: "high" })));
  there.atWrite = () => there.edit("p_careful", { mode: "bypassPermissions" });
  const o = await c.apply(r, YES);
  assert.equal(o.state, "other");
  assert.equal(sayOutcome(r, o, "Studio").tone, "warn");
  const m = val(await c.reviewMove(CHAT, "p_codex"));
  there.atWrite = () => there.edit("p_codex", { mode: "full-access" });
  const moved = await c.move(m, "whole", YES);
  assert.equal(moved.state, "other");
  assert.match(sayMoved(m, moved, "Studio").body, /Full access/);
});

test("A15 a login, style and tools set there survive an edit from here", async () => {
  const { c, there } = demo();
  there.edit("p_careful", { style: "Explanatory", tools: ["WebSearch"], account: "2" });
  assert.equal((await c.apply(val(await c.review(await edit(c, "p_careful", { name: "Careful too" }))), YES)).state, "done");
  assert.deepEqual([there.get("p_careful")!.style, there.get("p_careful")!.tools, there.get("p_careful")!.account], ["Explanatory", ["WebSearch"], "2"]);
  for (const name of ["", "x".repeat(33), "Hands off"]) assert.equal(kind(await c.review(await edit(c, "p_careful", { name }))), "invalid", name);
});

// ── A chat to another agent ──────────────────────────────────────────────────

test("A16 a chat that ran: what goes along, to whom, and in which mode", async () => {
  const { c, desk, there, wrote } = demo();
  desk["chats"].get(CHAT)!.chat.permission_mode = "plan";
  desk.pauseQueue(CHAT, true); desk.queueThere(CHAT, "Then sort the shelves");
  there.edit("p_codex", { mode: "" });
  const { to } = val(await c.targets(CHAT));
  assert.deepEqual(to.map((p) => p.id), ["p_codex"], "the same agent's are the composer's");
  const m = val(await c.reviewMove(CHAT, "p_codex")), a = askMove(m, "Studio");
  assert.match(all(a), /starts a new session[\s\S]*1 turn[\s\S]*Codex's provider[\s\S]*Mode now: Plan\. After it: Studio's own, now Auto[\s\S]*asks less than now[\s\S]*dropped: mode[\s\S]*1 prompt waits[\s\S]*written for Claude/);
  assert.equal(recentOnly(m), null, "one turn is the whole chat");
  assert.equal((await c.move(m, "whole", YES)).state, "done");
  assert.deepEqual([wrote().length, there.handoffs.get(CHAT)?.scope], [1, "whole"]);
  const back = askMove(val(await c.reviewMove(CHAT, "p_careful")), "Studio");
  assert.match(all(back), /picks up the session it had here/);
});

test("A17 a long chat can take its last turns only", async () => {
  const { c, there } = demo(), m = val(await c.reviewMove(IDS.longChat, "p_codex"));
  assert.match(recentOnly(m) ?? "", /last 5 turns only/);
  await c.move(m, "recent", YES);
  assert.equal(there.handoffs.get(IDS.longChat)?.scope, "recent");
  const big: AgentMove = { ...m, history: { ...m.history!, tokens: 300_000, budget: 140_000, fits: false } };
  assert.match(all(askMove(big, "Studio")), /more than Codex takes at once \(140k\)/);
});

test("A18 a chat that never ran just changes, and hands nothing over", async () => {
  const { c, app, there } = demo(), chat = await app.desktop(IDS.studio).createChat({ project: "/shop" });
  assert.ok(chat.ok);
  const m = val(await c.reviewMove(chat.value.id, "p_codex"));
  assert.equal(m.history, null);
  assert.equal((await c.move(m, "whole", YES)).state, "done");
  assert.equal(there.handoffs.size, 0);
});

test("A19 what can't move says why, unsent", async () => {
  const { c, desk, there, wrote, at } = demo();
  const why = async (chat: string, p = "p_codex") => { const r = await c.reviewMove(chat, p); return r.ok ? "ok" : sayProfileProblem(r.problem, "Studio"); };
  assert.match(await why(IDS.editorChat), /began outside Mystical/);
  assert.match(await why(IDS.mirrorChat), /runs on another machine/);
  desk.sendThere(CHAT, "long");
  assert.match(await why(CHAT), /turn is running/);
  there.helpers.add(IDS.longChat);
  assert.match(await why(IDS.longChat), /helper stays/);
  there.helpers.clear();
  desk.experimental = false;
  assert.match(await why(IDS.longChat), /experimental features on[\s\S]*new chat/);
  desk.experimental = true;
  desk["chats"].get(IDS.longChat)!.chat.origin = "rivendell:sample";
  assert.match(await why(IDS.longChat), /Rivendell job/);
  assert.equal(kind(await at(IDS.laptop).c.targets(IDS.laptopChat)), "access");
  assert.deepEqual(wrote(), []);
});

test("A20 an older desktop, one that is off, and an impostor", async () => {
  const { c, desk, world } = demo(), r = val(await c.review({ do: "create", agent: "claude", fields: F() }));
  desk.lacks.add("profiles");
  assert.equal(kind(await c.list()), "unavailable");
  desk.lacks.clear();
  world.down.add("lan");
  let o: Outcome<unknown> = await c.apply(r, YES);
  assert.ok(o.state === "refused" && o.problem.kind === "unreachable");
  world.down.clear(); world.impostors.add(IDS.studio);
  o = await c.apply(r, YES);
  assert.ok(o.state === "refused" && o.problem.kind === "wrong_machine");
});

test("A21 no release file reaches the mock, and the screens hold at large text", () => {
  for (const dir of ["../../shared/profiles", "../../mobile/src/profiles"]) for (const f of readdirSync(new URL(dir, import.meta.url))) {
    const s = readFileSync(new URL(`${dir}/${f}`, import.meta.url), "utf8");
    assert.ok(!/from "[^"]*contract\//.test(s), `${f} imports contract/`);
    if (f.endsWith(".tsx")) assert.ok(!/numberOfLines|lines=\{|allowFontScaling|maxFontSizeMultiplier|[^a-zA-Z](height|maxHeight): /.test(s), `${f} cuts text off or fixes a height`);
  }
});

export type { Review };
