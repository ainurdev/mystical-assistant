/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/team.check.ts
   The Agents tab's parts on the app's own link, controls, folder pins and lists, put together as App.tsx does, over every
   sample desktop's mock at once as in dev/mock.tsx. The rules of each ask are contract/team's own checks. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addBackground } from "../../../contract/backgroundControls/mock.ts";
import { BUTLER_IDS, withButlers } from "../../../contract/butler/index.ts";
import { BUTLER_CHATS, withButlerActivity } from "../../../contract/butlerActivity/mock.ts";
import { addCardDetails } from "../../../contract/cardDetails/mock.ts";
import { ASIDE, asideChats, MockAside } from "../../../contract/chatAside/mock.ts";
import { demoCopyMove } from "../../../contract/chatCopyMove/mock.ts";
import { demoChatManagement } from "../../../contract/chatManagement/mock.ts";
import { addReports } from "../../../contract/chatReports/mock.ts";
import { MockSuggestions } from "../../../contract/composerSuggestions/mock.ts";
import { addDeviceRuns, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { EVENT_CHATS, withEvents } from "../../../contract/eventRows/mock.ts";
import { MockNamedFiles, NAMED, namedChats } from "../../../contract/fileReferences/mock.ts";
import { addFiles, demoFiles } from "../../../contract/files/mock.ts";
import { addGit, demoGit } from "../../../contract/git/mock.ts";
import { addPins, PIN_CHATS, withPins } from "../../../contract/messagePins/mock.ts";
import { createMockWorld, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addDocs, withDocs } from "../../../contract/projectDocs/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addTeam, HELPERS, STUDIO } from "../../../contract/team/mock.ts";
import { ENDING_CHATS, withEndings } from "../../../contract/turnOutcomes/mock.ts";
import { createMystical, withholdReceived, type Chat, type NodeLink, type QueueItem } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createDesk, createTeamClient, heldOf, type Ask, type Board, type TeamClient, type TeamResult } from "../../../shared/team/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { accessAt } from "./latest.ts";
import { anyHold, folderCheck, pressStop, teamPlace } from "./team.ts";

const S = IDS.studio, L = IDS.laptop, BASKET = { chatId: IDS.longChat }, BOOKS = { chatId: IDS.shortChat }, YES = { confirmed: true, free: true } as const;
const val = <T>(r: TeamResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const why = (r: TeamResult<unknown>): string => (r.ok ? "ok" : `${r.problem.kind}: ${"message" in r.problem ? r.problem.message : ""}`);
const on = (b: Board) => { assert.equal(b.team.state, "on"); return b.team as Extract<Board["team"], { state: "on" }>; };

async function setup() {
  const clock = manualClock(), specs = withPins(withDocs(withEndings(withButlerActivity(withEvents(demoDesktops()))))), wake = withButlers(specs);
  const studio = specs.find((d) => d.id === S)!, laptop = specs.find((d) => d.id === L)!;
  // The same chat id on both, as after a copied state folder.
  laptop.chats[0]!.chat.id = IDS.shortChat;
  studio.chats.push(...namedChats(clock.now() / 1000));
  addReceived(studio);
  for (const s of [studio, laptop]) s.chats.push(...asideChats(clock.now() / 1000));
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  world.pairNow(S, { network: "both", level: "admin", kind: "mine" });
  world.pairNow(L, { network: "tailscale", level: "admin", kind: "mine" });
  const places = demoProjects(), projects = addProjects(world, places);
  addProfiles(world); addCardDetails(world); wake(world); addBackground(world); addDocs(world); addReports(world); demoChatManagement(world); demoCopyMove(world, projects); addDeviceRuns(world);
  addGit(world, demoGit()); addFiles(world, demoFiles()); new MockNamedFiles(world.desktop(S)); addPins(world);
  for (const d of world.desktops.values()) new MockSuggestions(d);
  for (const id of [S, L]) new MockAside(world.desktop(id));
  world.desktop(L).experimental = true;
  const books = STUDIO.chats![IDS.shortChat]!, there = addTeam(world, { [S]: STUDIO, [L]: { on: true, chats: { [IDS.shortChat]: { helpers: [{ ...books.helpers![0]!, brief: "Another desk's table." }] } } } }, clock);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const placed = withholdReceived(quietLink(world.link)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), stopRoute: (id, chatId) => kept(id).stopRoute({ chatId }), lists: placed.rows, now: clock.now }), { app } = controls;
  const desktops = createDesktops(app, storage, { link, guard: controls, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  const flow = { why: null as string | null }, carried: string[][] = [];
  const teamOn = (id: string): TeamClient => createTeamClient({ link: pins.link, desktop: app.desktop(id), guard: anyHold(controls.blocked, (n) => controls.blocked(n), () => flow.why), folder: folderCheck(pins, id), carry: (ids, act) => { carried.push([...ids]); return controls.carrying(id, ids, act); } });
  const clients = new Map<string, TeamClient>(), kept = (id: string): TeamClient => { let c = clients.get(id); if (!c) clients.set(id, c = teamOn(id)); return c; };
  await desktops.refresh();
  const sent = () => world.traffic.filter((r) => r.method === "POST" && /api\/(?:channel|chat\/config|run|queue)/.test(r.path)).map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.replace("/node/api/", "")}`);
  return { clock, world, projects, controls, desktops, link, storage: had, teamOn, kept, there, sent, flow, carried, desk: createDesk() };
}
type Phone = Awaited<ReturnType<typeof setup>>;
const plan = async (c: TeamClient, at: { chatId: string }, ask: Ask) => val(await c.prepare(at, ask));

test("with every mock at once the team, each agent's rules and the other parts' answers are there, and no id is used twice", async () => {
  const k = await setup(), c = k.teamOn(S), b = val(await c.open(BASKET));
  assert.deepEqual(b.rows.filter((r) => r.kind === "member").map((r) => r.name), ["Tests", "Docs", "Reader", "Prices"]);
  assert.equal(b.chat!.cwd, k.projects.get(S)!.folderOf(IDS.longChat, "/shop"), "the folder is the projects mock's");
  const rules = val(await c.rules(BASKET));
  assert.deepEqual([rules.git?.level, rules.board.chat!.disabled_tools], ["off", ["WebFetch"]]);
  const ids = [...Object.values(IDS), ...Object.values(BUTLER_IDS), ...Object.values(BUTLER_CHATS), ...Object.values(ASIDE), ...Object.values(EVENT_CHATS), ...Object.values(PIN_CHATS), ...Object.values(NAMED), ...Object.values(RUNS), ...Object.values(ENDING_CHATS), TEAM_CHAT].filter((x): x is string => typeof x === "string");
  for (const h of Object.values(HELPERS)) assert.ok(!ids.includes(h), h);
  // A helper's own chat opens, where its card is answered.
  const s = await k.desktops.sessions.session(S, HELPERS.docs);
  for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual([s.getSnapshot().title, s.getSnapshot().chat?.origin, s.getSnapshot().received], ["Docs", "helper", null]);
  await k.desktops.sessions.suspend();
});

test("the same chat, helper and message ids on two desktops never cross", async () => {
  const k = await setup(), s = k.teamOn(S), l = k.teamOn(L), tables = { id: HELPERS.tables, name: "Tables" };
  const mine = await plan(l, BOOKS, { do: "message", to: tables, text: "Only here." });
  assert.equal(why(await s.commit(mine, YES)), "invalid: This was made for another desktop.");
  assert.equal(k.desk.send(s, mine, YES), null);
  val(await l.commit(mine, YES));
  assert.deepEqual(k.sent(), ["L channel/send"]);
  assert.deepEqual([k.there(S).reached.length, k.there(L).reached.length], [0, 1]);
  k.desk.putDraft(S, "x", { text: "for Studio" }); k.desk.putDraft(L, "x", { text: "for Laptop" });
  k.desk.leave(S);
  assert.deepEqual([k.desk.draft(S, "x"), k.desk.draft(L, "x")], [null, { text: "for Laptop" }]);
});

test("a start waits for every hold, also one that comes at the last moment, and a stop for none", async () => {
  const k = await setup(), c = k.teamOn(S), tables: Ask = { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Go on." };
  const ready = await plan(c, BOOKS, tables);
  k.flow.why = "A flow has this chat.";
  assert.equal(why(await c.commit(ready, YES)), "blocked: A flow has this chat.");
  k.flow.why = null;
  k.controls.moved({ nodeId: S, chatId: IDS.shortChat });
  assert.match(why(await c.prepare(BOOKS, tables)), /^blocked: This chat may run on another agent/);
  val(await c.commit(await plan(c, BOOKS, { do: "stop-all" }), YES));
  assert.deepEqual(k.sent(), ["S channel/stop"]);
});

test("a turn of main in a worktree doesn't start through that desktop's queue, a helper's own does, and a release that reaches main is held to it too", async () => {
  const k = await setup(), c = k.teamOn(S), there = k.there(S), main = { id: IDS.shortChat, name: "main" };
  const b = val(await c.open(BOOKS)), held = heldOf(on(b).messages);
  await plan(c, BOOKS, { do: "release", seen: held });                    // in the main checkout
  const tree = k.projects.get(S)!.repos.get("/shop")!.trees.find((t) => t.path !== "/home/you/work/shop")!.path;
  const ready = await plan(c, BOOKS, { do: "message", to: main, text: "Go on." });
  k.projects.get(S)!.moveChat(IDS.shortChat, tree);
  assert.match(why(await c.commit(ready, YES)), /^(?:blocked|changed)/);
  for (const ask of [{ do: "message", to: main, text: "Go on." }, { do: "release", seen: held }] as Ask[]) assert.match(why(await c.prepare(BOOKS, ask)), /^blocked: /);
  assert.deepEqual([k.sent(), there.reached], [[], []]);
  val(await c.commit(await plan(c, BOOKS, { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Go on." }), YES));
  assert.deepEqual(there.reached.map((r) => r.who), ["Tables"]);
  assert.deepEqual(k.carried, [[IDS.shortChat, HELPERS.tables]]);
});

/** Tests works in the basket's team, and main there in a worktree. */
const stopTests = async (c: TeamClient): Promise<Ask> => ({ do: "stop", who: { id: HELPERS.tests, name: "Tests" }, job: val(await c.open(BASKET)).jobs![HELPERS.tests]! });

test("a stop whose report would start an idle main in a worktree isn't sent; on hold it is, and nothing starts", async () => {
  const k = await setup(), c = k.teamOn(S), there = k.there(S), one = await stopTests(c);
  for (const ask of [one, { do: "stop-all" }] as Ask[]) assert.match(why(await c.prepare(BASKET, ask)), /^blocked: Not stopped.*worktree of its own.*Hold the messages first.*Or stop on Studio/);
  assert.deepEqual([k.sent(), there.config(IDS.longChat).held], [[], false], "nothing is held for you either");
  val(await c.commit(await plan(c, BASKET, { do: "hold" }), YES));
  const ready = await plan(c, BASKET, one);
  assert.deepEqual(ready.runs, []);
  val(await c.commit(ready, YES));
  assert.deepEqual([there.reached, there.config(IDS.longChat).held, there.messages(IDS.longChat).at(-1)!.state], [[{ how: "stop", who: "Tests", text: "" }], true, "held"]);
  // The report that waits is held to the folder again at its release.
  assert.match(why(await c.prepare(BASKET, { do: "release", seen: heldOf(there.messages(IDS.longChat)) })), /^blocked: .*worktree of its own/);
});

test("a stop whose report goes into a busy main's turn is sent, and not once that main is idle or held", async () => {
  const k = await setup(), c = k.teamOn(S);
  k.world.desktop(S).sendThere(IDS.longChat, "Work on.");
  const one = await stopTests(c), ready = await plan(c, BASKET, one);
  assert.deepEqual(ready.runs.map((r) => [r.name, r.when]), [["main", "into"]]);
  k.controls.moved({ nodeId: S, chatId: IDS.longChat });
  assert.match(why(await c.commit(ready, YES)), /^blocked: Not stopped.*another agent or login/);
  assert.deepEqual(k.sent(), []);
  const u = await setup(), d = u.teamOn(S);
  u.world.desktop(S).sendThere(IDS.longChat, "Work on.");
  val(await d.commit(await plan(d, BASKET, await stopTests(d)), YES));
  assert.deepEqual(u.there(S).reached.map((r) => [r.how, r.who]), [["stop", "Tests"], ["steer", "main"]]);
});

test("a helper's own chat has no second way to stop it: its queue row sends nothing, and the review also works with helpers off", async () => {
  const k = await setup(), c = k.teamOn(S), chat = { id: HELPERS.tests, project: "/shop", origin: "helper" } as Chat, q = k.controls.queue(S, chat);
  await q.stop({ id: "row", status: "running", text: "x", can: ["cancel"], automatic: false } as unknown as QueueItem);
  assert.match(q.get().note!.text, /Not stopped from here/);
  assert.deepEqual(k.sent(), []);
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /stop: async \(now, plain\) => \{ if \(now\.turn\.id\) await pressStop\(teamOn\(now\.nodeId\), /); assert.match(app, /stopRoute: \(id, chatId\) => teamOn\(id\)\.stopRoute\(\{ chatId \}\)/);
  const asks: Ask[] = [];
  await pressStop(c, { chatId: HELPERS.tests, job: "j", helper: "Tests" }, () => assert.fail("a helper's never goes as it is"), (a) => asks.push(a));
  assert.deepEqual(asks, [{ do: "stop", who: { id: HELPERS.tests, name: "Tests" }, job: "j" }]);
  k.world.desktop(S).experimental = false;
  const b = val(await c.open({ chatId: HELPERS.tests })), job = b.jobs![HELPERS.tests]!;
  assert.deepEqual([b.team.state, b.chat!.origin], ["off", "helper"], "what TeamDetail offers its own Stop by");
  const ready = await plan(c, { chatId: HELPERS.tests }, { do: "stop", who: { id: HELPERS.tests, name: "Tests" }, job });
  assert.deepEqual([ready.runs, ready.cares], [[], []], "nothing is reported there then");
  val(await c.commit(ready, YES));
  assert.deepEqual(k.sent(), [`S run/${job}/interrupt`]);
});

test("a stop that lets the next queued prompt run is held to the folder and the holds, and a paused queue to neither", async () => {
  const k = await setup(), c = k.teamOn(S), desk = k.world.desktop(S), tree = k.projects.get(S)!.repos.get("/shop")!.trees.find((t) => t.path !== "/home/you/work/shop")!.path;
  desk.sendThere(IDS.shortChat, "Work on."); desk.queueThere(IDS.shortChat, "And then this.");
  const one: Ask = { do: "stop", who: { id: IDS.shortChat, name: "main" }, job: val(await c.open(BOOKS)).jobs![IDS.shortChat]! };
  const seen = await plan(c, BOOKS, one);
  assert.deepEqual([seen.runs.map((r) => [r.name, r.when]), seen.prompts.map((p) => p.text)], [[["main", "turn"]], ["And then this."]]);
  desk.queueThere(IDS.shortChat, "One nobody saw.");
  assert.match(why(await c.commit(seen, YES)), /^changed: What can start after this stop changed/);
  k.flow.why = "A flow has this chat.";
  assert.match(why(await c.prepare(BOOKS, one)), /^blocked: Not stopped.*A flow has this chat\. Pause the queue of main/);
  k.flow.why = null;
  const ready = await plan(c, BOOKS, one);
  k.projects.get(S)!.moveChat(IDS.shortChat, tree);
  assert.match(why(await c.commit(ready, YES)), /^blocked: Not stopped.*Pause the queue of main/);
  assert.deepEqual(k.sent(), []);
  desk.pauseQueue(IDS.shortChat, true); k.flow.why = "A flow has this chat.";
  const quiet = await plan(c, BOOKS, one);
  assert.deepEqual([quiet.runs, quiet.prompts], [[], []]);
  val(await c.commit(quiet, YES));
  assert.equal(k.sent().length, 1); assert.match(k.sent()[0]!, /interrupt$/);
  k.clock.step(5000);                                        // a stopped turn ends a moment later
  const last = desk.turnsOf(IDS.shortChat).at(-1)!;
  assert.equal(last.prompt, "Work on.", "nothing that waited ran"); assert.notEqual(last.status, "running");
});

/** Both ways to stop main in its own chat, on the app's own session and queue. "led": the review it asked for instead. */
async function stops(k: Phone, chatId: string) {
  const s = await k.desktops.sessions.session(S, chatId), settle = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  const seen = s.getSnapshot(), chat = { id: chatId, project: seen.project ?? "", origin: seen.chat?.origin } as Chat, q = k.controls.queue(S, chat), led: Ask[] = [];
  await q.read();
  const row = q.get().list!.items.find((i) => i.status === "running");
  return {
    led, row, q, job: seen.turn.id!,
    composer: async () => { await pressStop(k.kept(S), { chatId, job: seen.turn.id!, helper: null }, () => (s.getSnapshot().turn.id === seen.turn.id ? s.stop() : undefined), (a) => led.push(a)); await settle(); },
    fromQueue: () => q.stop(row!),
    end: () => k.desktops.sessions.suspend(),
  };
}

test("main's Stop goes as it is where it starts nobody, and to the review where it can or where nobody can say", async () => {
  const k = await setup(), c = k.kept(S), desk = k.world.desktop(S), there = k.there(S), cfg = there.config(IDS.shortChat), route = (id: string = IDS.shortChat) => c.stopRoute({ chatId: id });
  desk.sendThere(IDS.shortChat, "Work on.");
  assert.deepEqual([await route(), await route(IDS.longChat), await route(HELPERS.tests)], ["plain", "review", "review"], "on hold with an empty queue; helpers at work; a helper");
  desk.queueThere(IDS.shortChat, "And then this.");
  assert.equal(await route(), "review", "a queue goes on, also on hold");
  desk.pauseQueue(IDS.shortChat, true); cfg.held = false;
  assert.equal(await route(), "plain", "paused, nothing in line and nobody at work");
  there.deaf.add("main"); there.agentSays(IDS.shortChat, "Tables", "main", "Which year?");
  assert.equal(await route(), "review", "in line"); cfg.held = true; assert.equal(await route(), "plain", "and on hold it stays there");
  // A chat without a team stops as it always did, also with prompts in its queue.
  desk.sendThere(IDS.editorChat, "Look."); desk.queueThere(IDS.editorChat, "Then this.");
  assert.equal(await route(IDS.editorChat), "plain");
  cfg.helpers = "off"; desk.pauseQueue(IDS.shortChat, false); assert.equal(await route(), "review", "no new helpers says nothing of those there are");
  desk.experimental = false;
  assert.equal(await route(), "review", "off now, and this app saw its helpers");
  const p = await plan(c, BOOKS, { do: "stop", who: { id: IDS.shortChat, name: "main" }, job: val(await c.open(BOOKS)).jobs![IDS.shortChat]! });
  assert.deepEqual([p.runs.map((r) => r.name), p.prompts.map((x) => x.text)], [["main"], ["And then this."]]); assert.match(p.cares.join(" "), /Helpers are off there now/);
  desk.experimental = true;
  k.world.lose("reply", (r) => r.path.includes("/channel?")); assert.equal(await route(), "review", "unread is not safe");
  desk.setLevel("work");
  assert.deepEqual([await route(), await route(IDS.editorChat)], ["review", "plain"]);
  assert.match(why(await c.prepare(BOOKS, p.ask)), /^blocked: Not stopped.*access there doesn't show them/);
  c.end(); assert.equal(await route(IDS.editorChat), "review", "access changed");
  assert.deepEqual(k.sent(), []);
});

test("both of main's own Stops lead to the review, with the turn that was seen, and send nothing", async () => {
  const k = await setup(), desk = k.world.desktop(S);
  desk.queueThere(IDS.shortChat, "First."); desk.queueThere(IDS.shortChat, "Second.");
  const m = await stops(k, IDS.shortChat);
  assert.equal(m.row!.job_id, m.job);
  await m.composer();
  assert.equal(await m.fromQueue(), m.job);
  assert.deepEqual(m.led, [{ do: "stop", who: { id: IDS.shortChat, name: "main" }, job: m.job }]); assert.match(m.q.get().note!.text, /Not stopped from here/);
  assert.deepEqual(k.sent(), []);
  // The hold is the same, and the queue was paused by nobody.
  assert.deepEqual([k.there(S).config(IDS.shortChat).held, m.q.get().list!.paused], [true, false]);
  const c = k.kept(S), ready = await plan(c, BOOKS, m.led[0]!);
  assert.deepEqual(ready.prompts.map((p) => p.text), ["Second."]);
  val(await c.commit(ready, YES));
  assert.deepEqual(k.sent(), [`S run/${m.job}/interrupt`]);
  await m.end();
});

test("where it starts nobody, each of main's own Stops is one request for that turn, and a later turn is left alone", async () => {
  for (const how of ["composer", "fromQueue"] as const) {
    const k = await setup(), desk = k.world.desktop(S), there = k.there(S);
    desk.queueThere(IDS.shortChat, "First."); desk.queueThere(IDS.shortChat, "Second."); desk.pauseQueue(IDS.shortChat, true);
    const m = await stops(k, IDS.shortChat);
    await m[how]();
    assert.deepEqual([k.sent(), m.led], [[how === "composer" ? `S run/${m.job}/interrupt` : "S queue/cancel"], []], how);
    k.clock.step(5000); await m.q.read();
    const [first, second] = m.q.get().list!.items;
    assert.deepEqual([first!.text, first!.status === "running", second!.text, second!.status], ["First.", false, "Second.", "queued"], how);
    assert.deepEqual([there.reached, there.config(IDS.shortChat).held, m.q.get().list!.paused], [[], true, true], how);
    // Another turn runs by now: what was seen is over, and this one goes on.
    desk.sendThere(IDS.shortChat, "A later one.");
    const n = k.sent().length;
    if (how === "fromQueue") { await m.fromQueue(); assert.match(m.q.get().note!.text, /ended already/); } else await m.composer();
    // The composer may not have heard of the end yet: what it then sends still names the old turn.
    assert.deepEqual(k.sent().slice(n).filter((x) => x !== `S run/${m.job}/interrupt`), [], how);
    const later = desk.turnsOf(IDS.shortChat).at(-1)!;
    assert.deepEqual([later.prompt, later.status, later.id !== m.job], ["A later one.", "running", true], how);
    await m.end();
  }
});

test("a review of main's stop is over once its turn, the hold or a folder changed, and what helpers do later is told apart", async () => {
  const k = await setup(), c = k.kept(S), desk = k.world.desktop(S), there = k.there(S), cfg = there.config(IDS.shortChat);
  const ask = async (at: { chatId: string }): Promise<Ask> => ({ do: "stop", who: { id: at.chatId, name: "main" }, job: val(await c.open(at)).jobs![at.chatId]! });
  desk.sendThere(IDS.shortChat, "Work on."); there.deaf.add("main"); cfg.held = false; there.agentSays(IDS.shortChat, "Tables", "main", "Which year?"); cfg.held = true;
  const held = await plan(c, BOOKS, await ask(BOOKS));
  assert.deepEqual([held.runs, held.prompts], [[], []]);
  cfg.held = false;
  assert.match(why(await c.commit(held, YES)), /^changed: What can start after this stop changed/, "released since");
  const line = await plan(c, BOOKS, await ask(BOOKS));
  assert.deepEqual([line.runs.map((r) => [r.name, r.when]), line.prompts.map((p) => p.text)], [[["main", "turn"]], ["Which year?"]]);
  k.projects.get(S)!.moveChat(IDS.shortChat, k.projects.get(S)!.repos.get("/shop")!.trees.find((t) => t.path !== "/home/you/work/shop")!.path);
  assert.match(why(await c.commit(line, YES)), /^blocked: Not stopped.*another folder than before.*Hold the messages first/);
  assert.deepEqual(k.sent(), []);
  desk.sendThere(IDS.longChat, "Work on.");
  const main = await plan(c, BASKET, await ask(BASKET));
  assert.deepEqual([main.runs, main.prompts], [[], []]); assert.match(main.cares.join(" "), /Not part of this stop: Tests, Docs go on\. When one of them ends/);
  val(await c.commit(main, YES)); k.clock.step(5000);
  assert.deepEqual([k.sent().length, there.reached], [1, []], "the stop alone starts nobody and stops nobody else");
  there.finish(IDS.longChat, "Docs");
  assert.deepEqual(there.reached.map((r) => [r.how, r.who]), [["turn", "main"]], "and this is that desktop's own doing");
});

test("the review names the folder a turn starts in, and the one its commands last ran in as that", async () => {
  const k = await setup(), last = "/home/you/work/.worktrees/shop/elsewhere", link: NodeLink = { async request(r) {
    const got = await k.world.link.request(r), b = got.body as { session?: object };
    return r.path.includes("session/brief") && b.session ? { ...got, body: { ...b, session: { ...b.session, work_cwd: last } } } : got;
  } }, c = createTeamClient({ link, desktop: createMystical({ link, pairing: k.world.pairing }).desktop(S), guard: () => null });
  const [run] = (await plan(c, BOOKS, { do: "message", to: { id: IDS.shortChat, name: "main" }, text: "x" })).runs;
  assert.deepEqual([run!.folder, run!.last], [k.projects.get(S)!.folderOf(IDS.shortChat, val(await c.open(BOOKS)).chat!.project), last]);
});

test("a lost reply is one message, and only a look follows it", async () => {
  const k = await setup(), c = k.teamOn(S), ready = await plan(c, BOOKS, { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Once." });
  k.world.lose("reply", (r) => r.path.endsWith("channel/send"));
  assert.equal((await k.desk.send(c, ready, YES)!).phase, "unsure");
  assert.equal(k.desk.send(c, await plan(c, BOOKS, { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Twice." }), YES), null);
  await k.desk.look(c, ready.target);
  const act = k.desk.act(S, ready.target);
  assert.equal(act?.phase === "unsure" && act.fate?.state, "looks_done");
  assert.deepEqual(k.sent(), ["S channel/send"]);
  // Left with no answer: the words go, and that something may have gone out stays known.
  k.desk.leave(S);
  assert.deepEqual([k.desk.act(S, ready.target), k.desk.loose(S, ready.target)], [null, true]);
});

/** The ways this phone's say in a desktop ends, as its lists hear of them. */
const LOST: [string, "ended" | "work" | "run", (k: Phone) => Promise<void>][] = [
  ["lowered to Work", "work", (k) => { k.world.desktop(S).setLevel("work"); return k.desktops.refresh(); }],
  ["lowered to Run", "run", (k) => { k.world.desktop(S).setLevel("run"); return k.desktops.refresh(); }],
  ["taken off its list", "ended", (k) => { k.world.desktop(S).removeDevice(); return k.desktops.refresh(); }],
  ["another machine answers", "ended", (k) => { k.world.impostors.add(S); return k.desktops.refresh(); }],
  ["forgotten here", "ended", (k) => k.desktops.clear(S)],
];

test("what was prepared before access fell never leaves, not even while its yes is looked at again, and silence gives nothing back", async () => {
  for (const [name, may, lose] of LOST) {
    const k = await setup(), c = k.teamOn(S), ready = await plan(c, BOOKS, { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Go on." });
    assert.deepEqual([ready.runs.map((r) => r.name), ready.nodeId], [["Tables"], S], `${name}: a whole review was there before`);
    const posts = () => k.world.traffic.filter((r) => r.method === "POST").length, before = posts();
    await lose(k);
    assert.equal(accessAt(k.desktops, S), may, name);
    assert.equal(teamPlace("Studio", may, { access: "drive", received: null }).ok, may === "work", name);
    c.end();                                                   // what App.tsx does with that news
    assert.match(why(await c.commit(ready, YES)), /^changed/, name);
    assert.deepEqual(k.sent(), [], name);
    k.world.down.add("lan"); k.world.down.add("tailscale"); k.world.down.add("cloudflare");
    await k.desktops.refresh();
    assert.equal(accessAt(k.desktops, S), name === "forgotten here" ? "unknown" : may, `${name}, then silence`);
    assert.match(why(await c.commit(ready, YES)), /^(?:changed|conflict)/, `${name}, then silence`);
    assert.deepEqual([posts() - before, k.there(S).reached], [0, []], `${name}: no write at all, before or after the silence`);
    if (may === "ended") assert.equal(teamPlace("Studio", accessAt(k.desktops, S), { access: "drive", received: null }).ok, false);
  }
  const k = await setup(), c = k.teamOn(S), ready = await plan(c, BOOKS, { do: "message", to: { id: HELPERS.tables, name: "Tables" }, text: "Go on." });
  k.there(S).before("channel", () => c.end());
  assert.match(why(await c.commit(ready, YES)), /^changed/);
  assert.deepEqual(k.sent(), []);
});

test("another machine at its address, then silence, stays shut until the desktop itself answers", async () => {
  const k = await setup();
  k.world.impostors.add(S); await k.desktops.refresh();
  k.world.impostors.delete(S); k.world.down.add("lan"); await k.desktops.refresh();
  assert.equal(accessAt(k.desktops, S), "ended");
  k.world.down.delete("lan"); await k.desktops.refresh();
  assert.equal(accessAt(k.desktops, S), "admin");
});

test("who may see the tab", () => {
  const drive = { access: "drive", received: null } as const, say = (...a: Parameters<typeof teamPlace>) => { const p = teamPlace(...a); return p.ok ? "ok" : p.say; };
  assert.equal(say("Studio", "admin", drive), "ok");
  assert.equal(say("Studio", "work", { access: "mirror", received: null }), "ok");
  for (const [may, now] of [["ended", drive], ["unknown", drive], ["run", drive], ["admin", null], ["admin", { access: "none", received: null }], ["admin", { access: "received", received: null }]] as const) assert.notEqual(say("Studio", may, now), "ok", may);
});
