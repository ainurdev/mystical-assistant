/**
 * node --test contract/butlerSetup/butlerSetup.check.ts: making a Butler from the phone and back,
 * against the mock. What each case counts is the writes that left, and which chat they named.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMystical, withholdReceived, type Level, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { asRoleBoard, createButlerSetup, modeOf, saySetupProblem, unheardWord, unsureMore, unsureWord, type BlockWhy, type LocalChat, type SetupResult } from "../../shared/butlerSetup/index.ts";
import { createButlerSetups, localOf } from "../../mobile/src/butlerSetup/setup.ts";
import { createDemoWorld, IDS, manualClock, type DemoName, type MockWorld } from "../mock/index.ts";
import { addButlerSetup } from "./mock.ts";

const ME = "f0".repeat(16), YES = { confirmed: true } as const, CHAT = IDS.shortChat;
interface Way { on?: DemoName; level?: Level; local?: LocalChat; held?: () => string | null; wrap?: (l: NodeLink) => NodeLink }
function setup(o: Way = {}, had?: { world: MockWorld; mocks: ReturnType<typeof addButlerSetup> }) {
  const world = had?.world ?? createDemoWorld({ clock: manualClock(), latencyMs: 0, paired: ["studio", "laptop", "attic", "tower"] });
  const mocks = had?.mocks ?? addButlerSetup(world, { now: () => 1000 });
  const nodeId = IDS[o.on ?? "studio"], d = world.desktop(nodeId), mock = mocks.get(nodeId)!;
  if (!had) d.experimental = true;
  if (o.level) d.setLevel(o.level);
  const link = withholdReceived(o.wrap ? o.wrap(world.link) : world.link), app = createMystical({ link, pairing: world.pairing });
  const s = createButlerSetup({ link, desktop: app.desktop(nodeId), deviceId: async () => ME, local: () => o.local ?? { sending: false, unsure: false }, held: o.held });
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => [r.nodeId, r.path.slice("/node/api/".length), r.body] as const);
  return { world, mocks, d, mock, link, app, s, posts, nodeId };
}
function good<T>(r: SetupResult<T>): T { assert.ok(r.ok, JSON.stringify(r)); return r.value; }
function whys(r: SetupResult<unknown>): BlockWhy[] | string { return r.ok ? "ok" : r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why) : r.problem.kind; }
const kind = (r: SetupResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);
const NEW = { project: "/shop", butler: true };
const isNew = (r: LinkRequest) => r.method === "POST" && r.path.endsWith("/sessions");
const isRole = (r: LinkRequest) => /butler\/(elevate|step-down)$/.test(r.path) && r.method === "POST";
/** Changes an answer on its way to the phone. */
const bend = (match: (r: LinkRequest) => boolean, f: (body: any) => unknown) => (l: NodeLink): NodeLink => ({ ...l, async request(r) { const got = await l.request(r); return match(r) ? { ...got, body: f(got.body) } : got; } }); // eslint-disable-line @typescript-eslint/no-explicit-any

test("the mock answers as the bridge's own handlers did", async () => {
  type Told = { name: string; level: Level; method: "GET" | "POST"; path: string; sent?: Record<string, unknown>; status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Told[] };
  const { d, mock } = setup(), ids: Record<string, string> = {};
  const told = (n: string): Told => { const a = answers.find((x) => x.name === n); assert.ok(a, n); return a; };
  const plain: string = told("made one").sent!.session_id as string, helper = told("made one of a helper").sent!.session_id as string, task = told("made one of a task").sent!.session_id as string, team = told("made one of a teammate's chat, at run").sent!.session_id as string;
  Object.assign(ids, { [plain]: CHAT, [helper]: IDS.longChat, [task]: IDS.editorChat, [team]: IDS.mirrorChat });
  mock.rows.set(IDS.longChat, { parent_session: CHAT }); mock.rows.set(IDS.editorChat, { butler_of: { butler: CHAT } });
  let on = false;
  for (const a of answers) {
    if (a.name === "no chat, switched on") on = true;
    d.experimental = on; d.setLevel(a.level);
    if (a.name === "made one of a helper") mock.tasks.set(CHAT, [{ id: "1", seq: 1, state: "done" }, { id: "2", seq: 2, state: "queued" }, { id: "3", seq: 3, state: "running" }]);
    const swap = (s: string) => Object.entries(ids).reduce((x, [from, to]) => x.replaceAll(from, to), s);
    const got = d.handle({ deviceId: ME, route: "lan" }, a.method, swap(a.path), a.sent && JSON.parse(swap(JSON.stringify(a.sent)))), b = got.body as Told["body"];
    assert.equal(got.status, a.status, a.name);
    assert.equal(b.error, a.body.error, a.name);
    if (a.name === "a new Butler") { ids[a.body.session.id as string] = b.session.id as string; for (const k of ["title", "origin", "butler", "device", "team", "parent_session"]) assert.deepEqual(b.session[k], a.body.session[k], k); }
    if ("butler" in a.body) {
      const view = (x: unknown) => { const r = asRoleBoard(x); assert.ok(r, a.name); return r.state === "none" ? r : { ...r, id: "", tasks: r.tasks }; };
      assert.deepEqual(view(b), view(a.body), a.name);
    }
  }
});

test("a new Butler: nothing is sent before the yes, and then one write and no more", async () => {
  const { s, posts, mock, nodeId } = setup();
  const r = good(await s.reviewNew("/shop"));
  assert.deepEqual([r.nodeId, r.desktop, r.project, r.projectName, r.others, r.runs], [nodeId, "Studio", "/shop", "Shop", [], { agent: "claude", profile: null, account: "", mode: null }]);
  assert.ok(modeOf(r.runs).care, "a mode nobody told is said to be unknown");
  assert.match(r.notes.join("\n"), /Nothing starts and nothing is spent/);
  assert.equal(posts().length, 0);
  assert.equal(kind(await s.create(r, {} as never)), "invalid");
  const [one, two] = await Promise.all([s.create(r, YES), s.create(r, YES)]);
  const made = good(one);
  assert.ok(made.state === "made" && made.heard && made.seen && !made.differs);
  assert.equal(kind(two), "stale", "the second tap finds nothing");
  assert.ok(mock.isButler(made.made.chatId));
  assert.deepEqual(posts(), [[nodeId, "sessions", NEW]], "no prompt, no pin");
  assert.deepEqual(good(await s.reviewNew("/shop")).others, ["Butler · shop"]);
});

test("a new Butler at work, at run and as a guest, where a chat may be made", async () => {
  for (const [on, project, level, others] of [["laptop", "/shop", "work", []], ["laptop", "/shop", "run", null], ["attic", "/backups", "run", null]] as const) {
    const { s, posts } = setup({ on, level }), r = good(await s.reviewNew(project));
    assert.deepEqual(r.others, others);
    assert.match(r.notes.at(-1)!, /Do that on the desktop/);
    assert.ok(good(await s.create(r, YES)).state === "made");
    assert.equal(posts().length, 1);
    const back = (await s.reviewRole(IDS.laptopChat));
    assert.equal(kind(back), "access", "changing a role needs full access");
    assert.equal(posts().length, 1);
  }
});

test("no Butlers there: Experimental off, or a desktop from before them, sends nothing", async () => {
  const off = setup(); off.d.experimental = false;
  const said = await off.s.reviewNew("/shop");
  assert.ok(!said.ok && said.problem.kind === "unavailable" && said.problem.why === "experimental_off");
  assert.match(saySetupProblem(said.problem, "Studio"), /switched off on Studio/);
  assert.equal(kind(await off.s.reviewRole(CHAT)), "unavailable");
  const old = setup(); old.d.lacks.add("butler");
  for (const r of [await old.s.reviewNew("/shop"), await old.s.reviewRole(CHAT)]) assert.ok(!r.ok && r.problem.kind === "unavailable" && r.problem.why === "desktop");
  // Either happens between the look and the yes.
  for (const change of [(x: typeof off) => { x.d.experimental = false; }, (x: typeof off) => { x.d.lacks.add("butler"); }]) {
    const x = setup(), n = good(await x.s.reviewNew("/shop")), c = good(await x.s.reviewRole(CHAT));
    change(x);
    assert.equal(kind(await x.s.create(n, YES)), "unavailable");
    assert.equal(kind(await x.s.change(c, YES)), "unavailable");
    assert.equal(x.posts().length, 0);
  }
  assert.equal(off.posts().length + old.posts().length, 0);
});

test("a desktop that ignores the word: the chat is said to be an ordinary one", async () => {
  const asPlain = setup({ wrap: bend(isNew, (b) => ({ session: { ...b.session, butler: false } })) });
  const got = good(await asPlain.s.create(good(await asPlain.s.reviewNew("/shop")), YES));
  assert.equal(got.state, "ordinary");
  // Its row says Butler, and its board doesn't.
  const x = setup({ wrap: bend((r) => /butler\?session=.+/.test(r.path), () => ({ butler: null, tasks: [], error: "" })) });
  assert.equal(good(await x.s.create(good(await x.s.reviewNew("/shop")), YES)).state, "ordinary");
  const blind = setup({ wrap: bend((r) => /butler\?session=.+/.test(r.path), () => "?") }), b = good(await blind.s.create(good(await blind.s.reviewNew("/shop")), YES));
  assert.ok(b.state === "made" && !b.seen);
});

test("a new one's agent, login and project: what can't be known or used is no Butler", async () => {
  const x = setup({ on: "laptop" });
  assert.equal(good(await x.s.reviewNew("/shop")).runs.profile?.name, "Careful");
  assert.equal(kind(await x.s.reviewNew("/nowhere")), "not_found");
  const r = good(await x.s.reviewNew("/shop"));
  x.d.spec.projectDefaults = { "/shop": "p_free" };
  assert.equal(kind(await x.s.create(r, YES)), "stale", "another profile since the look");
  x.d.spec.projectDefaults = { "/shop": "p_gone" };
  assert.deepEqual(whys(await x.s.reviewNew("/shop")), ["unconfirmed"]);
  x.d.spec.profiles = [{ ...x.d.spec.profiles![0]!, id: "p_gone", agent: "sample-agent" }];
  assert.deepEqual(whys(await x.s.reviewNew("/shop")), ["agent"]);
  const held = setup({ held: () => "A profile is being changed." });
  assert.deepEqual(whys(await held.s.reviewNew("/shop")), ["phone"]);
  assert.equal(x.posts().length + held.posts().length, 0);
});

test("a new one whose answer is lost is looked for and never sent again", async () => {
  const x = setup(); x.world.lose("reply", isNew);
  const got = good(await x.s.create(good(await x.s.reviewNew("/shop")), YES));
  assert.ok(got.state === "made" && !got.heard && x.mock.isButler(got.made.chatId));
  assert.equal(x.posts().length, 1);

  const gone = setup(); gone.world.lose("request", isNew);
  assert.equal(good(await gone.s.create(good(await gone.s.reviewNew("/shop")), YES)).state, "unsure");
  assert.equal(gone.posts().length, 1);
  assert.match(good(await gone.s.reviewNew("/shop")).notes[0]!, /earlier try was lost/);

  const blind = setup({ on: "laptop", level: "run" }); blind.world.lose("reply", isNew);
  assert.equal(good(await blind.s.create(good(await blind.s.reviewNew("/shop")), YES)).state, "unsure", "at run there is no list to find it in");
  assert.equal(blind.posts().length, 1);
  // An answer that can't be read is a lost one.
  const odd = setup({ wrap: bend(isNew, () => ({ session: { id: 7 } })) }), o = good(await odd.s.create(good(await odd.s.reviewNew("/shop")), YES));
  assert.ok(o.state === "made" && !o.heard);
});

test("a chat made a Butler, and an ordinary chat again: one write each, for that chat", async () => {
  const { s, posts, mock, nodeId } = setup();
  const up = good(await s.reviewRole(CHAT));
  assert.deepEqual([up.to, up.title, up.project, up.chatId], ["butler", "Tidy the reading list", "/notes", CHAT]);
  assert.match(up.notes.join("\n"), /tools for editing files are off/);
  assert.equal(posts().length, 0);
  const [a, b] = await Promise.all([s.change(up, YES), s.change(up, YES)]);
  assert.deepEqual([good(a), kind(b)], [{ state: "done", heard: true, now: "butler", open: 0 }, "stale"]);
  mock.stepDownThere(CHAT); mock.elevateThere(CHAT, { pinned: true, name: "Reading" });
  mock.tasks.set(CHAT, [{ id: "1", seq: 1, state: "done" }]); mock.retro = { id: "r", seq: 1, state: "ready" };
  const down = good(await s.reviewRole(CHAT));
  assert.equal(down.to, "chat");
  assert.match(down.notes.join("\n"), /its pin, its name “Reading” and any picture/);
  assert.match(down.notes.join("\n"), /finished task stays[\s\S]*Retro stays/);
  assert.deepEqual(good(await s.change(down, YES)), { state: "done", heard: true, now: "chat", open: 0 });
  assert.deepEqual(posts(), [[nodeId, "butler/elevate", { session_id: CHAT }], [nodeId, "butler/step-down", { session_id: CHAT }]]);
});

test("two reviews of one chat: the second write waits for no one, it isn't sent", async () => {
  const { s, posts } = setup(), one = good(await s.reviewRole(CHAT)), two = good(await s.reviewRole(CHAT));
  const got = await Promise.all([s.change(one, YES), s.change(two, YES)]);
  assert.deepEqual(got.map(kind), ["ok", "conflict"]);
  assert.equal(posts().length, 1);
});

test("chats that aren't this phone's to change", async () => {
  const cases: [object, BlockWhy[]][] = [
    [{ parent_session: IDS.longChat }, ["belongs"]], [{ member: { part: 1 } }, ["belongs"]], [{ origin: "helper" }, ["belongs"]],
    [{ butler_of: { butler: IDS.longChat } }, ["belongs"]], [{ origin: "butler" }, ["belongs"]], [{ job: { id: 1 } }, ["belongs"]], [{ origin: "rivendell:x" }, ["belongs"]],
    [{ tickets: [1] }, ["belongs"]], [{ archived: 1 }, ["belongs"]], [{ missing: true }, ["belongs"]],
    [{ mirror: { node: "9" } }, ["other_machine"]], [{ origin: `node:${"9".repeat(32)}` }, ["other_machine"]], [{ node: "9".repeat(32) }, ["other_machine"]],
    [{ origin: "something-new" }, ["unconfirmed"]], [{ origin: null, device: undefined }, ["unconfirmed"]],
    [{ agent: "sample-agent" }, ["agent"]], [{ goal: { state: "active" } }, ["busy"]],
  ];
  for (const [row, want] of cases) {
    const { s, mock, posts, world } = setup();
    mock.rows.set(CHAT, row);
    assert.deepEqual(whys(await s.reviewRole(CHAT)), want, JSON.stringify(row));
    assert.equal(posts().length, 0);
    if (want[0] !== "agent" && want[0] !== "busy") assert.ok(!world.traffic.some((r) => r.path.includes(`session=${CHAT}`)), "it isn't opened to find out");
  }
  for (const row of [{ team: { name: "T" }, origin: "team:t" }, { device: { name: "D" }, origin: "device-run:d" }]) {
    const { s, mock, posts } = setup(); mock.rows.set(CHAT, row);
    const got = await s.reviewRole(CHAT);
    assert.ok(!got.ok, "a teammate's");
    assert.equal(posts().length, 0);
  }
  const mirror = setup();
  assert.deepEqual(whys(await mirror.s.reviewRole(IDS.mirrorChat)), ["other_machine"]);
  assert.deepEqual(whys(await mirror.s.reviewRole("nowhere")), ["unconfirmed"]);
  assert.equal(kind(await mirror.s.reviewRole("../projects")), "invalid");
});

test("a teammate's, an ambiguous, a changed or a lowered target is refused at the look and at the yes, and nothing moves", async () => {
  type S = ReturnType<typeof setup> & { lists: { twice: boolean; gone: boolean } };
  const row = (r: object) => (x: S) => { x.mock.rows.set(CHAT, r); };
  const cases: Record<string, (x: S) => void> = {
    "a teammate's": row({ team: { name: "T" }, origin: "team:t" }), "a teammate's run": row({ device: { name: "D" }, origin: "device-run:d" }), "a team without its origin": row({ team: { name: "T" } }),
    "another device's": row({ origin: `node:${"9".repeat(32)}` }), "a copy": row({ mirror: { node: "9" } }), "hosted elsewhere": row({ node: "9".repeat(32) }), "a helper": row({ parent_session: IDS.longChat }), "a Butler's task": row({ butler_of: { butler: IDS.longChat } }),
    "an unknown kind": row({ origin: "something-new" }), "no origin and no word on whose": row({ origin: null, team: undefined }), "listed twice": (x) => { x.lists.twice = true; }, "not listed": (x) => { x.lists.gone = true; },
    "a list and a board that disagree": (x) => row({ butler: !x.mock.isButler(CHAT) })(x), "that role already": (x) => { if (x.mock.isButler(CHAT)) x.mock.stepDownThere(CHAT); else x.mock.elevateThere(CHAT); },
    "lowered to work": (x) => x.d.setLevel("work"), "lowered to run": (x) => x.d.setLevel("run"), "a guest now": (x) => { x.d.device = { ...x.d.device!, kind: "guest", level: "run" }; }, "unpaired": (x) => x.d.removeDevice(), "Experimental off": (x) => { x.d.experimental = false; },
  };
  for (const to of ["butler", "chat"] as const) for (const [name, change] of Object.entries(cases)) for (const when of ["look", "yes"]) {
    const lists = { twice: false, gone: false }, says = `${name}, to ${to}, at the ${when}`;
    const x = { ...setup({ wrap: bend((r) => r.path.endsWith("/sessions"), (b) => ({ ...b, sessions: b.sessions.flatMap((c: { id: string }) => (c.id !== CHAT ? [c] : lists.gone ? [] : lists.twice ? [c, c] : [c])) })) }), lists };
    if (to === "chat") x.mock.elevateThere(CHAT);
    x.mock.tasks.set(CHAT, [{ id: "1", seq: 1, state: "done" }]);
    const r = when === "yes" ? good(await x.s.reviewRole(CHAT, to)) : null;
    change(x);
    const was = [x.mock.isButler(CHAT), JSON.stringify(x.mock.tasks.get(CHAT)), x.d.turnsOf(CHAT).length];
    const got = r ? await x.s.change(r, YES) : await x.s.reviewRole(CHAT, to);
    assert.ok(!got.ok, says);
    assert.notEqual(got.problem.kind, "uncertain", says);
    if (r) assert.equal(kind(await x.s.change(r, YES)), "stale", `${says}: that yes is used up`);
    assert.equal(x.posts().length, 0, says);
    assert.deepEqual([x.mock.isButler(CHAT), JSON.stringify(x.mock.tasks.get(CHAT)), x.d.turnsOf(CHAT).length], was, says);
  }
});

test("busy, a queue, an automation, open tasks, a Retro and this phone's own loose ends stop it, before the look and after it", async () => {
  type S = ReturnType<typeof setup>;
  const auto = (more: object) => ({ id: "a", name: "Sample", enabled: true, session_id: CHAT, ...more });
  const cases: [BlockWhy, (x: S) => void, "butler"?][] = [
    ["busy", (x) => { assert.ok(x.d.sendThere(CHAT, "long read")); }],
    ["queue", (x) => { x.d.pauseQueue(CHAT, true); x.d.queueThere(CHAT, "next"); }],
    ["automation", (x) => { x.mock.automations = [auto({})]; }],
    ["automation", (x) => { x.mock.automations = [auto({ enabled: false, running: true })]; }],
    ["tasks", (x) => { x.mock.tasks.set(CHAT, [{ id: "1", seq: 1, state: "waiting" }]); }],
    ["tasks", (x) => { x.mock.tasks.set(CHAT, [{ id: "1", seq: 1, state: "a-new-word" }]); }, "butler"],
    ["retro", (x) => { x.mock.retro = { id: "r", seq: 1, state: "building" }; }, "butler"],
  ];
  for (const [why, change, was] of cases) {
    const x = setup();
    if (was) x.mock.elevateThere(CHAT);
    const r = good(await x.s.reviewRole(CHAT));
    change(x);
    assert.ok((whys(await x.s.reviewRole(CHAT)) as string[]).includes(why), why);
    assert.ok((whys(await x.s.change(r, YES)) as string[]).includes(why), `${why} after the look`);
    assert.equal(x.posts().filter((p) => p[1].startsWith("butler/")).length, 0, why);
  }
  const idle = setup(); idle.mock.automations = [auto({ enabled: false }), auto({ session_id: IDS.longChat })];
  assert.equal(whys(await idle.s.reviewRole(CHAT)), "ok");
  for (const local of [{ sending: true, unsure: false }, { sending: false, unsure: true }]) assert.deepEqual(whys(await setup({ local }).s.reviewRole(CHAT)), ["phone"]);
  assert.deepEqual(whys(await setup({ held: () => "A profile is being changed." }).s.reviewRole(CHAT)), ["phone"]);
  const calm = { busy: null, cards: [], draft: { unsure: undefined } } as never, tray = { busy: null, doubt: null };
  assert.deepEqual([localOf(calm, tray), localOf(calm, { ...tray, doubt: "" })], [{ sending: false, unsure: false }, { sending: false, unsure: true }]);
});

test("what changed since the look stops the yes: role, title, login, access, pairing, a turn", async () => {
  type S = ReturnType<typeof setup>;
  const cases: [string, (x: S) => void][] = [
    ["stale", (x) => x.mock.elevateThere(CHAT)], ["stale", (x) => { x.mock.rows.set(CHAT, { title: "Another name" }); }], ["stale", (x) => { x.mock.rows.set(CHAT, { account: "2" }); }],
    ["stale", (x) => { x.mock.rows.set(CHAT, { permission_mode: "bypassPermissions" }); }], ["stale", (x) => { x.mock.rows.set(CHAT, { asked: 5 }); }],
    ["access", (x) => x.d.setLevel("work")], ["refused", (x) => x.d.removeDevice()], ["wrong_machine", (x) => { x.world.impostors.add(x.nodeId); }], ["unreachable", (x) => { x.world.down.add("lan"); }],
    ["stale", (x) => x.s.suspend()], ["stale", (x) => x.s.close()],
  ];
  for (const [want, change] of cases) {
    const x = setup(), r = good(await x.s.reviewRole(CHAT));
    change(x);
    assert.equal(kind(await x.s.change(r, YES)), want, String(change));
    assert.equal(x.posts().length, 0);
  }
  const n = setup(), r = good(await n.s.reviewNew("/shop"));
  n.d.setLevel("work");
  assert.equal(kind(await n.s.create(r, YES)), "stale");
  n.mock.elevateThere(IDS.longChat);
  assert.deepEqual(good(await n.s.reviewNew("/shop")).others, ["Split the basket rules"]);
  assert.equal(n.posts().length, 0);
  const b = setup(); b.mock.elevateThere(CHAT);
  assert.equal(kind(await b.s.reviewRole(CHAT, "butler")), "stale", "it is one already");
});

test("after a role change: a lost answer, an error and an answer that isn't clearly about the chat are different words", () => {
  const now = null;
  assert.match(unsureWord("Studio", {}), /^Studio's answer was lost, .* not sent again\.$/);
  assert.match(unsureWord("Studio", { answer: "error" }), /^Studio answered with an error, so it isn't known/);
  assert.match(unsureWord("Studio", { answer: "unclear" }), /doesn't clearly fit this chat, so it isn't known/);
  assert.match(unsureMore("Studio", { now: "chat" }), /still an ordinary chat\. The change may still arrive/);
  assert.doesNotMatch(unsureMore("Studio", { now, answer: "error" }), /still|unchanged/);
  assert.match(unsureMore("Studio", { now, answer: "error" }), /Part of the change may have been made/);
  assert.deepEqual([unheardWord("Studio", {}), unheardWord("Studio", { answer: "error" })], ["The answer was lost, but the chat shows the change.", "Studio answered with an error, but the chat shows the change."]);
});

test("a role change whose answer is lost is read, never sent again", async () => {
  for (const [loss, want] of [["reply", { state: "done", heard: false, now: "butler", open: 0 }], ["request", { state: "unsure", now: "chat" }]] as const) {
    const x = setup(); x.world.lose(loss, isRole);
    assert.deepEqual(good(await x.s.change(good(await x.s.reviewRole(CHAT)), YES)), want);
    assert.equal(x.posts().length, 1);
  }
  const mute = setup({ wrap: bend(isRole, () => "?") });
  assert.deepEqual(good(await mute.s.change(good(await mute.s.reviewRole(CHAT)), YES)), { state: "done", heard: false, now: "butler", open: 0, answer: "unclear" });
  // The unpairing arrives while the answer is out.
  const cut = setup({ wrap: (l) => ({ ...l, async request(r) { const got = await l.request(r); if (isRole(r)) cut.s.close(); return got; } }) });
  assert.equal(kind(await cut.s.change(good(await cut.s.reviewRole(CHAT)), YES)), "stale");
});

test("answers that can't be read let nothing through", async () => {
  for (const [match, body] of [
    [/butler\?session=./, { butler: { id: CHAT }, tasks: [] }], [/butler\?session=./, { butler: { id: IDS.longChat, since: 1 }, tasks: [] }], [/automations/, { automations: "?" }], [/running/, {}],
  ] as const) {
    const x = setup({ wrap: bend((r) => match.test(r.path), () => body) }), got = await x.s.reviewRole(CHAT);
    assert.ok(!got.ok, String(match));
    assert.equal(x.posts().length, 0);
  }
  // Another Butler's board, idle and empty, says nothing of this one.
  const x = setup({ wrap: bend((r) => /butler\?session=./.test(r.path), (b) => ({ ...b, butler: { ...b.butler, id: IDS.longChat } })) }); x.mock.elevateThere(CHAT);
  assert.equal(kind(await x.s.reviewRole(CHAT)), "desktop");
  for (const b of [null, [], {}, { butler: {} }, { butler: { id: "a", since: "x" }, tasks: [] }, { butler: { id: "a", since: 1 }, tasks: [3] }, { butler: { id: "a", since: 1 }, tasks: [], retro: { state: "?" } }]) assert.equal(asRoleBoard(b), null);
});

test("the same chat id on two desktops: only the one that was looked at is changed, and an unpairing ends only its own", async () => {
  const world = createDemoWorld({ clock: manualClock(), latencyMs: 0 });
  const mocks = addButlerSetup(world), twin = world.desktop(IDS.laptop);
  // A copied state folder: Laptop holds Studio's chat id too, and lets this phone do everything.
  (twin as unknown as { chats: Map<string, unknown> }).chats.set(CHAT, structuredClone((world.desktop(IDS.studio) as unknown as { chats: Map<string, unknown> }).chats.get(CHAT)));
  twin.experimental = true; twin.setLevel("admin");
  const a = setup({}, { world, mocks }), born: unknown[] = [];
  const all = createButlerSetups({ app: a.app, link: a.link, blocked: () => null, files: () => ({ busy: null, doubt: null }), born: (n, c) => { born.push([n, c.id]); throw new Error("storage is full"); },
    sessions: { session: async () => ({ getSnapshot: () => ({ busy: null, cards: [], draft: {} }) }) as never, release() {} } });
  assert.equal(all.at(IDS.laptop), all.at(IDS.laptop));
  const here = good(await all.at(IDS.laptop).reviewRole(CHAT)), there = good(await all.at(IDS.studio).reviewRole(CHAT));
  assert.equal(kind(await all.at(IDS.studio).change(here, YES)), "stale", "a review is good on its own desktop only");
  good(await all.at(IDS.laptop).change(good(await all.at(IDS.laptop).reviewRole(CHAT)), YES));
  assert.deepEqual([mocks.get(IDS.laptop)!.isButler(CHAT), mocks.get(IDS.studio)!.isButler(CHAT)], [true, false]);
  assert.deepEqual(a.posts().map((p) => p[0]), [IDS.laptop]);

  const old = all.at(IDS.laptop);
  all.clear(IDS.laptop);
  assert.notEqual(all.at(IDS.laptop), old);
  assert.equal(kind(await old.change(here, YES)), "stale");
  assert.equal(good(await all.at(IDS.studio).change(there, YES)).state, "done");
  // The app hears of the new chat, and storage that fails doesn't make it undone.
  const made = good(await all.create(good(await all.at(IDS.studio).reviewNew("/shop"))));
  assert.ok(made.state === "made");
  assert.deepEqual(born, [[IDS.studio, made.made.chatId]]);
  const late = good(await all.at(IDS.studio).reviewNew("/shop"));
  all.suspend();
  assert.equal(kind(await all.create(late)), "stale");
});
