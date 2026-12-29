/**
 * node --test contract/chatManagement/chatManagement.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the real handlers. The client is
 * played against it, and the mock is held to its statuses and fields. The rest is behaviour on the
 * mock, by an id each (C01…) for the report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { badTitle, chatLine, createChatManager, createStars, MANAGE_ROUTES, STARS_KEY, type ChatAction, type ChatManager, type LocalChat, type ManageResult } from "../../shared/chatManagement/index.ts";
import { createDesktopClient, createMystical, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { createSessions, type KeyValue } from "../../shared/sessions/index.ts";
import { createManagement, localOf, withStars } from "../../mobile/src/chatManagement/manage.ts";
import { createTrays } from "../../mobile/src/controls/tray.ts";
import { createDemoWorld, IDS, manualClock } from "../mock/index.ts";
import { addChatManagement, DEMO_ARCHIVED, demoChatManagement } from "./mock.ts";

interface Said { name: string; level: string; method: "GET" | "POST"; path: string; sent?: unknown; status: number; body: Record<string, any> }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };

const YES = { confirmed: true } as const, DONE: ChatAction = { do: "hide", as: "done" };
const val = <T>(r: ManageResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const kind = (r: ManageResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const whys = (r: ManageResult<unknown>) => (!r.ok && r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why) : [kind(r)]);
const QUIET: LocalChat = { sending: false, unsure: false, draft: false };

function demo() {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), desks = addChatManagement(world);
  const app = createMystical(world), here = { ...QUIET };
  const at = (nodeId: string): ChatManager => createChatManager({ link: world.link, desktop: app.desktop(nodeId), deviceId: async () => (await app.device()).deviceId, local: () => here });
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => [r.path.replace("/node/api/sessions/", "").replace(/^[^/]*/, "…"), r.body]);
  return { clock, world, app, here, at, posts, studio: at(IDS.studio), desk: world.desktop(IDS.studio), there: desks.get(IDS.studio)!, desks };
}
const CHAT = IDS.shortChat;

// ── Against the bridge's own answers ─────────────────────────────────────────

test("C01 the desktop answers as the client and the mock have it", async () => {
  const id = said("a new name").body.session.id as string, sent: LinkRequest[] = [];
  /** The recorded chat, whatever is asked first, and the recorded answer for the write. */
  const play = (name: string, before: string, work: (m: ChatManager) => Promise<unknown>) => {
    const link: NodeLink = { async request(r) {
      if (r.method === "POST") { sent.push(r); return said(name); }
      if (r.path === "/node/info") return { status: 200, body: { id: "a".repeat(32), name: "Real", level: "admin" } };
      const real = r.path.includes("/sessions/") ? (before === "open" ? "an open chat" : "an archived chat")
        : { sessions: "the lists", running: "what is busy", queue: "the queue", automations: "automations" }[r.path.replace("/node/api/", "").replace(/\?.*/, "")];
      return real ? said(real) : { status: 200, body: { projects: ["/shop"] } };
    } };
    return work(createChatManager({ link, desktop: createDesktopClient(link, "a".repeat(32)), deviceId: async () => "f0".repeat(16), local: () => QUIET }));
  };
  const once = (a: ChatAction) => async (m: ChatManager) => { const o = val(await m.confirm(val(await m.review(id, a)), YES)); assert.equal(o.state, "done"); };
  await play("a new name", "open", once({ do: "rename", title: "Basket and stock rules" }));
  await play("archived as done", "open", once(DONE));
  await play("reopened", "hidden", once({ do: "restore" }));
  assert.deepEqual(sent.map((r) => [r.path, r.body]), [[said("a new name").path, { title: "Basket and stock rules" }], ...["archived as done", "reopened"].map((n) => [said(n).path, said(n).sent])]);
  assert.deepEqual([said("archived as done").body, said("archived as abandoned").body, said("reopened").body], [{ ok: true, lifecycle: "done" }, { ok: true, lifecycle: "abandoned" }, { ok: true, lifecycle: null }]);
  assert.equal([...said("a name of 81 letters").body.session.title].length, 80, "it cuts, so the app counts");
  assert.equal(said("a name for a copy").status, 200, "the desktop would take it: only the app stands in front");
  assert.equal(said("archived at work").status, 403);
  for (const a of answers) {
    const route = MANAGE_ROUTES.find((r) => r.method === a.method && new RegExp(`^/node/api/${r.path.replace("<id>", "[^/]+")}(\\?|$)`).test(a.path));
    if (a.status === 403) assert.equal(route?.level, "admin", a.name);
  }

  const { world, there, desk } = demo();
  const mock = async (method: "GET" | "POST", path: string, body?: unknown) => world.link.request({ nodeId: IDS.studio, method, path: `/node/api/${path}`, body });
  const like = async (name: string, method: "GET" | "POST", path: string, body?: unknown) => {
    const got = await mock(method, path, body), real = said(name);
    assert.equal(got.status, real.status, name);
    const g = got.body as Record<string, unknown>;
    if (real.status !== 200) assert.equal(typeof g.error, "string", name);
    else for (const k of Object.keys(g)) assert.ok(k in real.body, `${name}: the real one has no "${k}"`);
    return g;
  };
  await like("a new name", "POST", `sessions/${CHAT}/retitle`, { title: "  New " });
  assert.equal(there.chat(CHAT).title, "New");
  await like("a name for no chat", "POST", "sessions/nowhere/retitle", { title: "New" });
  assert.deepEqual(await like("archived as done", "POST", `sessions/${CHAT}/lifecycle`, { lifecycle: "done" }), said("archived as done").body);
  assert.deepEqual(await like("reopened", "POST", `sessions/${CHAT}/lifecycle`, { lifecycle: null }), said("reopened").body);
  await like("a word it doesn't know", "POST", `sessions/${CHAT}/lifecycle`, { lifecycle: "finished" });
  await like("automations", "GET", "automations");
  await like("the board of a chat that is no Butler", "GET", `butler?session=${CHAT}`);
  desk.experimental = false;
  await like("automations, switched off", "GET", "automations");
  desk.setLevel("work");
  await like("archived at work", "POST", `sessions/${CHAT}/lifecycle`, { lifecycle: "done" });
  await like("automations at work", "GET", "automations");
});

// ── Names ────────────────────────────────────────────────────────────────────

test("C02 a name is cleaned, checked, sent once and shown; a running turn is left alone", async () => {
  const { studio, there, posts, desk } = demo();
  assert.ok(badTitle(" \n ") && badTitle("ü".repeat(81)) && badTitle("half \ud83d") && !badTitle("😀".repeat(80)));
  assert.equal(kind(await studio.review(CHAT, { do: "rename", title: "  " })), "invalid");
  const turn = desk.sendThere(CHAT, "Go on");
  const r = val(await studio.review(CHAT, { do: "rename", title: " Reading\n list " }));
  assert.deepEqual([r.desktop, r.chat.projectName, r.chat.title, r.action], ["Studio", "notes", "Tidy the reading list", { do: "rename", title: "Reading list" }]);
  assert.equal(kind(await studio.confirm(r, undefined as never)), "invalid", "no yes, nothing sent");
  assert.deepEqual(posts(), []);
  const [a, b] = await Promise.all([studio.confirm(r, YES), studio.confirm(r, YES)]);
  assert.equal(val(a).state, "done");
  assert.equal(kind(b), "stale", "a second tap");
  assert.deepEqual(posts(), [["…/retitle", { title: "Reading list" }]]);
  assert.equal(there.chat(CHAT).title, "Reading list");
  assert.equal(desk.turnsOf(CHAT).at(-1)!.id, turn);
  assert.equal(desk.turnsOf(CHAT).at(-1)!.status, "running");
});

test("C03 a chat renamed or archived there since the look is left alone", async () => {
  const { studio, there, posts } = demo();
  const r = val(await studio.review(CHAT, { do: "rename", title: "Mine" }));
  there.chat(CHAT).title = "Theirs";
  assert.equal(kind(await studio.confirm(r, YES)), "stale");
  const h = val(await studio.review(CHAT, DONE));
  there.extra.set(CHAT, { lifecycle: "abandoned" }); there.chat(CHAT).archived = 1;
  assert.equal(kind(await studio.confirm(h, YES)), "stale");
  assert.equal(kind(await studio.review("nowhere", DONE)), "not_found");
  assert.deepEqual(posts(), []);
});

// ── Out of the lists, and back ───────────────────────────────────────────────

test("C04 archive and reopen are each other's undo, and touch one chat", async () => {
  const { studio, app, posts, there, desk } = demo();
  const before = JSON.stringify(desk.turnsOf(CHAT));
  for (const as of ["done", "abandoned"] as const) {
    const o = val(await studio.confirm(val(await studio.review(CHAT, { do: "hide", as })), YES));
    assert.ok(o.state === "done" && o.chat.hidden && o.chat.tag === as && !o.startedMeanwhile);
    const list = await app.desktop(IDS.studio).chats();
    assert.ok(list.ok && !list.value.sessions.some((c) => c.id === CHAT) && list.value.sessions.some((c) => c.id === IDS.longChat));
    assert.ok(val(await studio.hidden()).chats.some((c) => c.chatId === CHAT && c.tag === as));
    assert.equal(kind(await studio.review(CHAT, DONE)), "stale", "archived already");
    const back = val(await studio.confirm(val(await studio.review(CHAT, { do: "restore" })), YES));
    assert.ok(back.state === "done" && !back.chat.hidden && back.chat.tag === null);
  }
  assert.equal(kind(await studio.review(CHAT, { do: "restore" })), "stale", "in the lists already");
  assert.deepEqual(posts(), ["done", null, "abandoned", null].map((lifecycle) => ["…/lifecycle", { lifecycle }]), "never `archive`, which takes helpers along");
  assert.equal(JSON.stringify(desk.turnsOf(CHAT)), before);
  assert.equal(there.chat(CHAT).title, "Tidy the reading list");
});

test("C05 what would be cut off or go on unseen keeps a chat in the lists", async () => {
  type Demo = ReturnType<typeof demo>;
  const now = (d: Demo) => d.clock.now() / 1000;
  const tool = (name: string, summary = "") => (d: Demo) => d.there.event(CHAT, { type: "tool", name, summary }, now(d) - 60);
  const row = (x: object) => (d: Demo) => { d.there.extra.set(CHAT, x); };
  /** The other chat is in this state, in a turn that began so many seconds from the end of this chat's. */
  const other = (d: Demo, state: string, from: number) => {
    const at = d.there.lastEnd(CHAT) + from;
    d.there.status.set(IDS.longChat, { state });
    d.there.extra.set(IDS.longChat, { asked: at });
    d.there.lastBegan(IDS.longChat, at);
  };
  const ask = (d: Demo) => { d.there.status.set(CHAT, { state: "asking" }); d.there.event(CHAT, { type: "result", result: "Shall I go on?" }, now(d) - 60); };
  const stopped = (d: Demo) => { d.there.extra.set(CHAT, { ended: "interrupted" }); d.there.event(CHAT, { type: "stopped" }, now(d) - 60); };
  const cases: [string, (d: Demo) => void, string[]][] = [
    ["a turn", (d) => { d.desk.sendThere(CHAT, "Go on"); }, ["busy"]],
    ["out of credits", (d) => { d.there.status.set(CHAT, { state: "credits" }); }, ["busy"]],
    ["parked", (d) => { d.there.status.set(CHAT, { state: "parked" }); }, ["busy"]],
    ["waiting for a chat", (d) => { d.there.status.set(CHAT, { state: "waiting", on: IDS.longChat }); }, ["busy"]],
    ["a word nobody knows", (d) => { d.there.status.set(CHAT, { state: "dreaming" }); }, ["busy"]],
    ["open in an editor", (d) => { d.there.status.set(CHAT, { state: "live" }); }, ["busy"]],
    ["another waits for it", (d) => { d.there.status.set(IDS.longChat, { state: "waiting", on: CHAT }); }, ["dependent"]],
    ["one spun off still works", (d) => { d.there.extra.set(IDS.longChat, { spun_from: { session: CHAT } }); d.there.status.set(IDS.longChat, { state: "working" }); }, ["dependent"]],
    ["queued behind a pause", (d) => { d.desk.pauseQueue(CHAT, true); d.desk.queueThere(CHAT, "Later"); }, ["queue"]],
    ["an automation", (d) => { d.there.automations = [{ id: "a", name: "Mornings", enabled: true, running: false, chat: "same", session_id: CHAT }]; }, ["automation"]],
    ["a goal", row({ goal: { state: "active" } }), ["busy"]],
    ["a Butler", row({ butler: "{}" }), ["belongs"]],
    ["a part", row({ ticket_of: { session: "x" } }), ["belongs"]],
    ["a job", row({ job: { id: "x" } }), ["belongs"]],
    ["a helper", row({ parent_session: IDS.longChat }), ["belongs"]],
    ["a Butler's open task", (d) => { row({ butler_of: { butler: IDS.longChat } })(d); d.there.boards.set(IDS.longChat, [{ id: "t", session: CHAT, state: "running" }]); }, ["belongs"]],
    ["a task on no board", row({ butler_of: { butler: IDS.longChat } }), ["unconfirmed"]],
    ["ended to wait", tool("mcp__mystical__wait_for", "kind=pr"), ["unconfirmed"]],
    ["the same through call_tool", tool("mcp__mystical__call_tool", "server=mystical · tool=wait_for"), ["unconfirmed"]],
    ["a question over a wait for a chat, days old", (d) => { d.there.status.set(CHAT, { state: "asking" }); d.there.event(CHAT, { type: "tool", name: "mcp__goals__WaitForSession", summary: "" }, now(d) - 3 * 86_400); }, ["unconfirmed"]],
    ["a helper behind a question", (d) => { d.there.status.set(CHAT, { state: "asking" }); d.there.status.set(IDS.longChat, { state: "working" }); d.there.extra.set(IDS.longChat, { parent_session: CHAT }); d.there.unlisted.add(IDS.longChat); }, ["dependent"]],
    ["one spun off that isn't listed", (d) => { d.there.status.set(IDS.longChat, { state: "parked" }); d.there.extra.set(IDS.longChat, { spun_from: { session: CHAT } }); d.there.unlisted.add(IDS.longChat); }, ["dependent"]],
    ["a busy chat nobody can read", (d) => { d.there.status.set("gone", { state: "working" }); }, ["unconfirmed"]],
    ["not in the list", (d) => { d.there.unlisted.add(CHAT); }, ["unconfirmed"]],
    ["checks with no result", tool("mcp__mystical__run_checks", "npm test"), ["unconfirmed"]],
    ["checks behind twelve newer turns", (d) => { tool("mcp__mystical__run_checks", "npm test")(d); d.there.turns(CHAT, 12, now(d) - 50); }, ["unconfirmed"]],
    ["new checks, and an old one's result", (d) => { d.there.event(CHAT, { type: "checks", id: "chk-0", ok: true, ms: 5000 }, now(d) - 7200); tool("mcp__mystical__run_checks")(d); }, ["unconfirmed"]],
    ["more turns in an hour than are read", (d) => { d.there.turns(CHAT, 60, now(d) - 600); }, ["unconfirmed"]],
    ["checks of a Butler's task, in line for hours", (d) => { d.there.extra.set(CHAT, { butler_of: { butler: IDS.longChat } }); d.there.boards.set(IDS.longChat, [{ id: "t", session: CHAT, state: "done" }]); d.there.event(CHAT, { type: "tool", name: "mcp__mystical__run_checks", summary: "" }, now(d) - 5 * 3600); }, ["unconfirmed"]],
    ["a question here, and one that ended on a question too", (d) => { ask(d); other(d, "asking", -60); }, ["unconfirmed"]],
    ["the same hours later, no longer asking here", (d) => { d.there.event(CHAT, { type: "result", result: "Shall I go on?" }, now(d) - 3 * 3600); other(d, "asking", -2 * 3600); }, ["unconfirmed"]],
    ["stopped here, and one with background tasks", (d) => { stopped(d); other(d, "background", -120); }, ["unconfirmed"]],
    ["stopped here, and one the list leaves out", (d) => { stopped(d); other(d, "asking", -120); d.there.unlisted.add(IDS.longChat); }, ["unconfirmed"]],
    ["its turns run elsewhere", (d) => { d.there.chat(CHAT).node = "c".repeat(32); }, ["other_machine"]],
    ["another phone's", (d) => { d.there.chat(CHAT).origin = `node:${"c".repeat(32)}`; }, ["other_machine"]],
    ["a list from before", (d) => { d.there.staleList = true; }, ["unconfirmed"]],
    ["no queue there", (d) => { d.desk.lacks.add("queue"); }, ["unconfirmed"]],
    ["no automations there", (d) => { d.desk.lacks.add("automations"); }, ["unconfirmed"]],
    ["this phone is sending", (d) => { d.here.sending = true; }, ["phone"]],
    ["this phone isn't sure", (d) => { d.here.unsure = true; }, ["phone"]],
  ];
  for (const [name, make, want] of cases) {
    const d = demo();
    make(d);
    assert.deepEqual([...new Set(whys(await d.studio.review(CHAT, DONE)))], want, name);
    assert.deepEqual(d.posts(), [], name);
  }
  // And what doesn't.
  const fine: [string, (d: Demo) => void][] = [
    ["a draft", (d) => { d.here.draft = true; }],
    ["somebody else's busy chat, not listed", (d) => { d.there.status.set(IDS.longChat, { state: "working" }); d.there.unlisted.add(IDS.longChat); }],
    ["a turn that ended on a question", (d) => { d.there.status.set(CHAT, { state: "asking" }); }],
    ["the switch for automations is off", (d) => { d.desk.experimental = false; }],
    ["a command that only names it", tool("Bash", "grep wait_for run_checks")],
    ["a wait of two days ago", (d) => d.there.event(CHAT, { type: "tool", name: "mcp__mystical__wait_for", summary: "" }, now(d) - 2 * 86_400)],
    ["checks with their result", (d) => { tool("mcp__mystical__run_checks")(d); d.there.event(CHAT, { type: "checks", id: "chk-1", ok: true }, now(d)); }],
    ["checks of two hours ago with no result", (d) => d.there.event(CHAT, { type: "tool", name: "mcp__mystical__run_checks", summary: "" }, now(d) - 7200)],
    ["twelve turns since checks with their result", (d) => { tool("mcp__mystical__run_checks")(d); d.there.event(CHAT, { type: "checks", id: "chk-1", ok: true, ms: 5000 }, now(d) - 55); d.there.turns(CHAT, 12, now(d) - 50); }],
    ["an answer here, and one that asks", (d) => { d.there.event(CHAT, { type: "result", result: "All done." }, now(d) - 60); other(d, "asking", -60); }],
    ["stopped here, and one that began later", (d) => { stopped(d); other(d, "asking", 30); }],
    ["a question here, and one that shows what it waits for", (d) => { ask(d); d.there.status.set(IDS.longChat, { state: "waiting", on: "x" }); }],
    ["a question here, and a terminal elsewhere", (d) => { ask(d); d.there.status.set(IDS.longChat, { state: "working", source: "native" }); }],
    ["a task that is over", (d) => { row({ butler_of: { butler: IDS.longChat } })(d); d.there.boards.set(IDS.longChat, [{ id: "t", session: CHAT, state: "done" }]); }],
  ];
  for (const [name, make] of fine) { const d = demo(); make(d); const r = await d.studio.review(CHAT, DONE); assert.equal(kind(r), "ok", `${name}: ${JSON.stringify(r)}`); assert.ok(!val(r).notes.some((n) => n.includes("is working")), name); }

  // One that works right now can have called for a wait a moment ago. That is said, not refused, and never new after the yes.
  const d = demo();
  ask(d);
  const before = val(await d.studio.review(CHAT, DONE));
  other(d, "working", -60);
  assert.equal(kind(await d.studio.confirm(before, YES)), "stale");
  const told = val(await d.studio.review(CHAT, DONE));
  assert.match(told.notes[0]!, /is working\. If one of its last steps was to wait for this chat/);
  assert.deepEqual(d.posts(), []);
  // No other chat's words are read for any of this.
  d.there.unlisted.add(IDS.longChat);
  d.world.traffic.length = 0;
  assert.equal(val(await d.studio.confirm(told, YES)).state, "done");
  const reads = d.world.traffic.filter((r) => r.path.includes(`/sessions/${IDS.longChat}`)).map((r) => r.path.replace(/.*\?/, ""));
  assert.deepEqual(reads, ["cursor=1000000000000"]);
});

test("C06 a turn between the look and the yes stops it, one right at the write is told", async () => {
  const { studio, desk, there, posts } = demo();
  let r = val(await studio.review(CHAT, DONE));
  desk.sendThere(CHAT, "One more thing");
  assert.deepEqual(whys(await studio.confirm(r, YES)), ["busy"]);
  assert.deepEqual(posts(), []);
  const d = demo();
  r = val(await d.studio.review(CHAT, DONE));
  d.there.beforeWrite = () => { d.desk.sendThere(CHAT, "One more thing"); };
  const o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "done" && o.startedMeanwhile);
  assert.equal(d.desk.turnsOf(CHAT).at(-1)!.status, "running", "and it runs on");
  assert.ok(there);
});

test("C07 a lost answer is looked up and never sent again", async () => {
  const lifecycle = (r: { path: string }) => r.path.endsWith("/lifecycle");
  let d = demo(), r = val(await d.studio.review(CHAT, DONE));
  d.world.lose("reply", lifecycle);
  let o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "done" && o.read, "the chat shows it");
  assert.equal(d.posts().length, 1);
  d = demo(); r = val(await d.studio.review(CHAT, DONE));
  d.world.lose("request", lifecycle);
  o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "unsure" && o.seen && !o.seen.hidden);
  assert.equal(d.posts().length, 1);
  assert.equal(kind(await d.studio.confirm(r, YES)), "stale", "the old yes is spent");
  d = demo(); r = val(await d.studio.review(CHAT, DONE));
  d.world.lose("reply", lifecycle); d.there.beforeWrite = () => { d.world.lose("reply", (x) => x.path.includes(`sessions/${CHAT}`) && x.method === "GET"); };
  o = val(await d.studio.confirm(r, YES));
  assert.ok(o.state === "unsure" && o.seen === null, "neither could be read");
});

test("C08 access, copies, a teammate's, another machine and a removed phone", async () => {
  const { studio, at, there, desk, world, posts } = demo();
  assert.equal(kind(await at(IDS.laptop).review(IDS.laptopChat, DONE)), "access", "reads there, no more");
  assert.equal(val(await at(IDS.laptop).look(IDS.laptopChat)).canManage, false);
  for (const a of [DONE, { do: "rename", title: "Mine" }, { do: "restore" }] as ChatAction[]) {
    if (a.do === "restore") there.chat(IDS.mirrorChat).archived = 1;
    assert.deepEqual(whys(await studio.review(IDS.mirrorChat, a)), ["other_machine"], a.do);
  }
  there.chat(CHAT).origin = "team:sample";
  assert.deepEqual(whys(await studio.review(CHAT, { do: "rename", title: "Mine" })), ["other_machine"]);
  there.chat(CHAT).origin = "dashboard";
  let r = val(await studio.review(CHAT, DONE));
  desk.setLevel("work");
  assert.equal(kind(await studio.confirm(r, YES)), "access", "lowered since");
  desk.setLevel("admin");
  r = val(await studio.review(CHAT, DONE));
  world.impostors.add(IDS.studio);
  assert.equal(kind(await studio.confirm(r, YES)), "wrong_machine");
  world.impostors.clear();
  r = val(await studio.review(CHAT, DONE));
  desk.removeDevice();
  assert.equal(kind(await studio.confirm(r, YES)), "refused");
  assert.deepEqual(posts(), []);
});

test("C09 after the background, or an unpairing, an old yes counts for nothing", async () => {
  const { studio, posts, app, world, there } = demo();
  const r = val(await studio.review(CHAT, DONE));
  studio.suspend();
  assert.equal(kind(await studio.confirm(r, YES)), "stale");
  const late = studio.review(CHAT, DONE);
  studio.suspend();
  assert.equal(kind(await late), "stale", "read while away");
  const mid = val(await studio.review(CHAT, DONE)), going = studio.confirm(mid, YES);
  studio.suspend();
  assert.equal(kind(await going), "stale", "away before it was sent");
  assert.deepEqual(posts(), []);

  const store = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); }, removeItem: async (k) => { store.delete(k); }, getAllKeys: async () => [...store.keys()] };
  const sessions = createSessions({ app, storage }), manage = createManagement({ app, link: world.link, sessions, storage, files: () => createTrays().of("", "").get(), blocked: () => null });
  const mine = manage.at(IDS.studio), s = await sessions.session(IDS.studio, CHAT);
  sessions.release(s);
  await manage.stars.set({ nodeId: IDS.studio, chatId: CHAT }, true);
  const old = mine.review(CHAT, DONE);
  await manage.clear(IDS.studio);
  assert.equal(kind(await old), "stale");
  assert.equal(kind(await mine.look(CHAT)), "stale");
  assert.ok(!manage.stars.has({ nodeId: IDS.studio, chatId: CHAT }) && manage.at(IDS.studio) !== mine);
  assert.equal(there.chat(CHAT).archived, 0);
  await sessions.suspend();
});

test("C10 names shared by chats and desktops stay apart", async () => {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0, paired: ["studio", "laptop"] });
  const desks = demoChatManagement(world), app = createMystical(world);
  world.desktop(IDS.laptop).setLevel("admin");
  // The same id on both, as after a copied state folder.
  const m = (nodeId: string) => createChatManager({ link: world.link, desktop: app.desktop(nodeId), deviceId: async () => "f".repeat(32), local: () => QUIET });
  const studio = m(IDS.studio), list = val(await studio.hidden()).chats, twins = list.filter((c) => c.title === DEMO_ARCHIVED);
  assert.equal(twins.length, 2);
  assert.notEqual(chatLine(twins[0]!, list), chatLine(twins[1]!, list));
  assert.ok(list.every((c) => c.nodeId === IDS.studio));
  const other = val(await m(IDS.laptop).hidden()).chats;
  assert.deepEqual(other.map((c) => [c.nodeId, c.title]), [[IDS.laptop, DEMO_ARCHIVED]]);
  val(await studio.confirm(val(await studio.review(twins[0]!.chatId, { do: "restore" })), YES));
  assert.equal(desks.get(IDS.studio)!.chat(twins[1]!.chatId).archived, 1);
  assert.equal(desks.get(IDS.laptop)!.chat(other[0]!.chatId).archived, 1);
});

// ── Stars ────────────────────────────────────────────────────────────────────

test("C11 stars are this phone's: by desktop, kept, told when not saved, and gone with the pairing", async () => {
  const kept = new Map<string, string>();
  let broken = false;
  const store = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { if (broken) throw new Error("full"); kept.set(k, v); } };
  const a = { nodeId: IDS.studio, chatId: CHAT }, b = { nodeId: IDS.laptop, chatId: CHAT };
  const stars = createStars(store);
  assert.deepEqual(await Promise.all([stars.set(a, true), stars.set(b, true), stars.set(b, false)]), [true, true, true]);
  assert.deepEqual([stars.has(a), stars.has(b)], [true, false]);
  broken = true;
  assert.equal(await stars.set(b, true), false);
  assert.equal(stars.has(b), false);
  broken = false;
  const again = createStars(store);
  await again.ready;
  assert.ok(again.has(a));
  const row = (machine: string) => ({ machine, id: CHAT, workspace: "default", project: "/notes", title: "x", at: 1 });
  assert.deepEqual(withStars([row(IDS.studio), row(IDS.laptop)], again).map((c) => !!c.starred), [true, false]);
  assert.ok(await again.forget(IDS.studio) && !again.has(a));
  assert.equal(kept.get(STARS_KEY), "[]");
});

// ── What stays on the phone, and what never shows ────────────────────────────

test("C12 unsent words and staged files outlive archive and reopen; a file in doubt holds the chat", async () => {
  const { app, world, there } = demo(), store = new Map<string, string>(), trays = createTrays(), at = [IDS.studio, CHAT] as const;
  const storage: KeyValue = { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); }, removeItem: async (k) => { store.delete(k); }, getAllKeys: async () => [...store.keys()] };
  const sessions = createSessions({ app, storage }), manage = createManagement({ app, link: world.link, sessions, storage, files: (n, c) => trays.of(n, c).get(), blocked: () => null });
  let s = await sessions.session(...at);
  s.setDraft("Not sent yet");
  const { key } = s.getSnapshot().draft;
  await trays.add(...at, [{ name: "plan.txt", mime: "text/plain", size: 3, read: async () => "YWJj" }]);
  const staged = trays.of(...at).get().files;
  assert.equal(staged.length, 1);
  const m = manage.at(IDS.studio);
  assert.equal(val(await m.confirm(val(await m.review(CHAT, DONE)), YES)).state, "done");
  sessions.release(s);                                     // the shell leaves the chat
  assert.ok((await sessions.chats(IDS.studio)).ok);        // and reads its lists again
  assert.equal(val(await m.confirm(val(await m.review(CHAT, { do: "restore" })), YES)).state, "done");
  s = await sessions.session(...at);
  assert.deepEqual([s.getSnapshot().draft.text, s.getSnapshot().draft.key], ["Not sent yet", key]);
  assert.deepEqual(trays.of(...at).get().files, staged);
  // Files sent with a card's answer can be in doubt while the words are not.
  await trays.carry(...at, "x", async () => null, () => "unsure");
  assert.deepEqual(whys(await m.review(CHAT, DONE)), ["phone"]);
  assert.equal(localOf(s.getSnapshot(), { ...trays.of(...at).get(), doubt: null, busy: "reading" }).sending, true);
  assert.equal(there.chat(CHAT).archived, 0);
  sessions.release(s);
  await sessions.suspend();
});

test("C13 nothing else a reply carries is shown or logged", async (t) => {
  const secret = "PRIVATE-RULE", out: unknown[] = [], logs = (["log", "warn", "error", "info", "debug"] as const).map((k) => t.mock.method(console, k, () => {}));
  const { there, studio, desk } = demo();
  const fields = { chat_config: secret, disabled_tools: secret, fallback_policy: secret, handoff: secret, note: secret };
  /** `team` stands on every row too, and is null but on a chat a teammate sent. */
  const more = (r: { origin?: unknown }) => ({ ...r, ...fields, device: null, team: String(r.origin).startsWith("team:") ? { note: secret } : null });
  /** On every row and page, as a desktop sends them, and in the words of a refused write. */
  const inner = desk.handle.bind(desk);
  desk.handle = (from, method, path, sent) => {
    const got = inner(from, method, path, sent), b = got.body as Record<string, any>;
    if (got.status !== 200) return { status: got.status, body: { ...b, ...(method === "POST" ? { error: secret } : {}) } };
    return { status: 200, body: { ...b, ...(b.session ? { session: more(b.session) } : {}), ...(Array.isArray(b.sessions) ? { sessions: b.sessions.map(more) } : {}) } };
  };
  out.push(await studio.look(CHAT));
  const r = val(await studio.review(CHAT, DONE));
  out.push(r, await studio.confirm(r, YES), await studio.hidden(), await studio.confirm(val(await studio.review(CHAT, { do: "restore" })), YES));
  there.status.set(CHAT, { state: "waiting", label: secret, then: secret });
  out.push(await studio.review(CHAT, DONE));
  const name = val(await studio.review(CHAT, { do: "rename", title: "Mine" }));
  there.beforeWrite = () => { there.chat(CHAT).origin = "team:sample"; };
  const refused = await studio.confirm(name, YES);
  assert.equal(kind(refused), "conflict");
  out.push(refused);
  assert.equal(JSON.stringify(out).includes(secret), false);
  there.extra.set(CHAT, { lifecycle: secret });
  assert.equal(chatLine(val(await studio.look(CHAT)).chat, []).includes(secret), false, "a mark nobody knows");
  assert.ok(logs.every((l) => l.mock.callCount() === 0));
});

test("C14 a chat whose change of agent or login isn't settled isn't archived, and one that begins after the look stops the yes", async () => {
  const { app, world, posts } = demo(), store = new Map<string, string>();
  const storage: KeyValue = { getItem: async (k) => store.get(k) ?? null, setItem: async (k, v) => { store.set(k, v); }, removeItem: async (k) => { store.delete(k); }, getAllKeys: async () => [...store.keys()] };
  let held: string | null = null;
  const sessions = createSessions({ app, storage }), m = createManagement({ app, link: world.link, sessions, storage, files: () => createTrays().of("", "").get(), blocked: () => held }).at(IDS.studio);
  const seen = val(await m.review(CHAT, DONE));
  held = "Its change of login isn't settled.";
  const got = await m.confirm(seen, YES);
  assert.deepEqual(whys(got), ["held"]);
  assert.match(JSON.stringify(got), /isn't settled/);
  assert.deepEqual(whys(await m.review(CHAT, DONE)), ["held"]);
  assert.equal(kind(await m.review(CHAT, { do: "rename", title: "Another name" })), "ok", "a name touches none of it");
  assert.deepEqual(posts(), []);
  await sessions.suspend();
});
