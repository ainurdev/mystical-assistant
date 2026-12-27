/**
 * node --import ./shared/themes/extless.mjs --test contract/projects/laterStarts.check.ts
 *
 * One prompt now is one thing, what its desktop starts by itself afterwards another: a flow's next steps, a message in
 * line for an agent, helpers it may start, a resume at a usage limit, a prompt moved to another queue. The app's own
 * clients, put together as App.tsx does, over one mock desktop whose chats get the `node` text that real_placed.py
 * recorded, or a folder inside their checkout. What reaches the desktop is counted below everything of the phone's.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createPhoneControls } from "../../mobile/src/controls/phone.ts";
import { queueTargetFrom, waitingIn } from "../../mobile/src/controls/queue.ts";
import { quietLink, ruleless } from "../../mobile/src/data/quiet.ts";
import { createLimits } from "../../mobile/src/limitRecovery/limits.ts";
import { createAutos } from "../../mobile/src/shell/autos.ts";
import { createFlows } from "../../mobile/src/shell/flowHub.ts";
import { folderCheck } from "../../mobile/src/shell/team.ts";
import type { Contact } from "../../shared/deviceRuns/index.ts";
import type { Ask as FlowAsk } from "../../shared/flows/index.ts";
import { createMystical, withholdReceived, type Chat, type LinkRequest, type NodeLink } from "../../shared/node/index.ts";
import { pinWorktrees } from "../../shared/projects/index.ts";
import { createTeamClient, heldOf, type Ask as TeamAsk } from "../../shared/team/index.ts";
import { addAutomations, demoAutomations } from "../automations/mock.ts";
import { addFlows } from "../flows/mock.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../limitRecovery/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../mock/index.ts";
import { addProfiles } from "../profiles/mock.ts";
import { addTeam, HELPERS } from "../team/mock.ts";
import { addProjects, demoProjects } from "./mock.ts";
import { addSendTargets } from "./sendMock.ts";

type Obj = Record<string, any>;
type Place = "main" | "worktree" | "returned" | "within";
const RETURNED = (JSON.parse(readFileSync(new URL("./placed.json", import.meta.url), "utf8")) as { cases: Record<string, { page: { body: { session: { node: string } } } }> }).cases["came back"]!.page.body.session.node;
const S = IDS.studio, NOTES = IDS.shortChat, SHOP = IDS.longChat, WIND = IDS.editorChat, APPLES = LIMIT_CHATS.asks, BASE = "/home/you/work", TREE = `${BASE}/.worktrees/shop/wt-checkout`;
const YES = { confirmed: true, free: true, plain: true } as const, HELD: readonly Place[] = ["returned", "within"], NOW: readonly Place[] = ["main", "worktree"];
type Said = { ok: boolean; value?: unknown; problem?: { kind: string; message?: string } };
const said = (r: Said) => (r.ok ? "ok" : `${r.problem!.kind}: ${r.problem!.message ?? ""}`);
const val = <T,>(r: { ok: true; value: T } | { ok: false; problem: object }): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };

async function phone() {
  const clock = manualClock(), nowS = clock.now() / 1000, specs = demoDesktops();
  specs.find((d) => d.id === S)!.chats.push(...limitChats(nowS));
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(S).openCode(grant, code, true); world.pairNow(S, grant);
  const projects = addProjects(world, demoProjects()).get(S)!; addProfiles(world);
  const team = addTeam(world, undefined, clock)(S), flows = addFlows(world, undefined, clock)(S), limits = addLimits(world); stopLimitChats(limits, nowS);
  const autosThere = addAutomations(world, Object.fromEntries(Object.entries(demoAutomations()).map(([id, d]) => [id, { ...d, cwds: {}, trees: {} }])), clock).get(S)!;
  addSendTargets(world);
  const nodes = new Map<string, string>(), cwds = new Map<string, string>(), out: LinkRequest[] = [];
  const wire: NodeLink = { ...world.link, async request(r) {
    if (r.method === "POST" && !/preview$|session\/settings$|session\/choices$/.test(r.path)) out.push(r);
    // The sample desktop knows no folders inside a checkout. The real one takes them (T09).
    const b = r.body as Obj | undefined, inside = typeof b?.cwd === "string" && b.cwd.endsWith("/packages/till");
    const got = await world.link.request(inside ? { ...r, body: { ...b, cwd: undefined } } : r), one = (got.body as Obj | null)?.session as Obj | undefined, id = one?.id as string;
    if (one && /\/sessions\/[0-9a-f]{32}/.test(r.path)) {
      if (nodes.has(id)) one.node = nodes.get(id); // a page has the text, a list and a brief ""
      if (cwds.has(id)) one.cwd = cwds.get(id); // a helper's page is the team mock's, which doesn't know that it moved
    }
    return got;
  } };
  const kept = new Map<string, string>(), store = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k) };
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, store), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now });
  const got = await controls.app.desktop(S).connect(), contact: Contact = { desktop: got.ok ? got.value : null, problem: null, readAt: 1 };
  const hub = createFlows({ verifies: () => true, link, over: (l, id) => createMystical({ link: l, pairing: world.pairing }).desktop(id), contact: () => contact, pins, begin: controls.begin, starting: controls.starting, blocked: controls.blocked, staged: () => 0 }); hub.saw(S);
  const agents = createTeamClient({ link: pins.link, desktop: controls.app.desktop(S), guard: controls.blocked, folder: folderCheck(pins, S), carry: (ids, act) => controls.carrying(S, ids, act) });
  const limit = createLimits({ link, locked: () => null, barred: () => null, folder: pins.mayRun, held: () => null, store, now: clock.now }).at(S);
  const autos = createAutos({ link, contact: () => contact, onLost() {}, mayQueue: pins.mayQueue, mayRun: pins.mayRun, blocked: controls.blocked, starting: controls.starting });
  const put = (id: string, project: string, where: Place) => {
    if (where === "returned") nodes.set(id, RETURNED); else nodes.delete(id);
    const cwd = where === "worktree" ? TREE : where === "within" ? `${BASE}${project}/packages/till` : `${BASE}${project}`;
    cwds.set(id, cwd); projects.moveChat(id, cwd);
  };
  const row = async (id: string, project: string) => { const l = await controls.app.desktop(S).chats(project); assert.ok(l.ok); return l.value.sessions.find((c) => c.id === id) as Chat; };
  return { clock, world, desk: world.desktop(S), there: { team, flows, limits: limits.get(S)!, autos: autosThere }, pins, controls, flows: hub.on(S), team: agents, limit, autos: autos.on(S), put, row, out, sent: () => out.map((r) => r.path.replace("/node/api/", "")) };
}
type Kit = Awaited<ReturnType<typeof phone>>;
const flow = (): FlowAsk => ({ do: "flow", flow: "fix", prompt: "Sort them once more", bold: false, preset: true, replaces: null });

test("S01 one prompt now goes to all of them, and only the answer for it says what may not come later", async () => {
  for (const where of [...NOW, ...HELD]) {
    const k = await phone(); k.put(SHOP, "/shop", where);
    const t = await k.pins.mayRun(S, SHOP); assert.ok(t.ok, where);
    assert.deepEqual([t.basis, t.later], ["fresh", HELD.includes(where) ? where : undefined], where);
    const got = await k.controls.app.desktop(S).send({ chatId: SHOP, project: "/shop", prompt: "Go on", key: "draft-0001" });
    assert.ok(got.ok, `${where}: ${JSON.stringify(got)}`); assert.deepEqual(k.sent(), ["run"], where);
  }
});

test("S02 a flow starts where it could, and in a chat that came back or works inside a checkout nothing leaves", async () => {
  for (const where of ["main", ...HELD] as const) {
    const k = await phone(); k.put(NOTES, "/notes", where);
    const p = await k.flows.prepare({ chatId: NOTES }, flow());
    if (where === "main") { assert.equal(said(await k.flows.commit(val(p), YES)), "ok"); assert.deepEqual([k.sent(), (k.out[0]!.body as Obj).flow, k.there.flows.started.length], [["run"], "fix", 1]); continue; }
    assert.match(said(p), where === "returned" ? /^conflict: This chat has worked on another machine before\..*no flow was started/ : /^conflict: This chat works in a folder inside its project\..*no flow was started/);
    assert.deepEqual([k.sent(), k.there.flows.started], [[], []], where);
    // The link says no by itself, whoever asks.
    const raw = await k.pins.link.request({ nodeId: S, method: "POST", path: "/node/api/run", body: { session_id: NOTES, project: "/notes", prompt: "Go", flow: "fix", by: "you" } });
    assert.deepEqual([raw.status, (raw.body as Obj).why, k.sent()], [410, where, []], where);
  }
  const tree = await phone(); tree.put(SHOP, "/shop", "worktree"); assert.match(said(await tree.flows.prepare({ chatId: SHOP }, flow())), /^(?!.*later names)/, "a worktree is judged as before");
  // It came back between the look and the yes.
  const k = await phone(), p = val(await k.flows.prepare({ chatId: NOTES }, flow())); k.put(NOTES, "/notes", "returned");
  assert.match(said(await k.flows.commit(p, YES)), /^conflict: .*another machine before/); assert.deepEqual(k.sent(), []);
});

test("S03 an offered review is one prompt, so it goes", async () => {
  for (const where of ["main", ...HELD] as const) {
    const k = await phone(); k.put(NOTES, "/notes", where); k.desk["chats"].get(NOTES)!.chat.permission_mode = "plan";
    const seen = val(val(await k.flows.open({ chatId: NOTES })).offer as never) as never;
    assert.equal(said(await k.flows.commit(val(await k.flows.prepare({ chatId: NOTES }, { do: "offer", seen })), YES)), "ok", where);
    assert.deepEqual([k.sent(), (k.out[0]!.body as Obj).flow, (k.out[0]!.body as Obj).permission_mode], [["send"], undefined, "plan"], where);
  }
});

test("S04 a flow's next step, its review, a council's round and a goal were held already, and stay it; what starts nobody goes", async () => {
  for (const what of ["next", "pass-review", "council", "goal"] as const) for (const where of ["main", ...HELD] as const) {
    const k = await phone(); k.put(WIND, "/labs/weather", where);
    const b = val(await k.flows.open({ chatId: WIND })) as Obj, seen = b.flow.value.flow;
    if (what === "next") { const off = val(await k.flows.prepare({ chatId: WIND }, { do: "next", seen, on: false })); assert.equal(off.runs, null); assert.equal(said(await k.flows.commit(off, YES)), "ok", "the brake works everywhere"); assert.deepEqual(k.sent(), ["flow/auto"]); k.out.length = 0; }
    const now = val(await k.flows.open({ chatId: WIND })) as Obj;
    const ask: FlowAsk = what === "council" ? { do: "council", act: "more", seen: now.council.value } : what === "goal" ? { do: "goal", act: "keep", seen: now.chat.goal } : what === "next" ? { do: "next", seen: now.flow.value.flow, on: true } : { do: "pass-review", seen: now.flow.value.flow };
    const p = val(await k.flows.prepare({ chatId: WIND }, ask)), end = said(await k.flows.commit(p, YES));
    if (p.runs === null) { assert.equal(end, "ok", `${what}, ${where}: nobody works because of it`); continue; }
    if (where === "main") { assert.equal(end, "ok", what); assert.equal(k.sent().length, 1, what); }
    else { assert.match(end, /^conflict: .*What it starts could run in another folder/, `${what}, ${where}`); assert.deepEqual([k.sent(), k.there.flows.started], [[], []], `${what}, ${where}`); }
  }
});

const reader = { id: HELPERS.reader, name: "Reader" }, main = { id: SHOP, name: "main" };
test("S05 helpers: no word for one that came back, no start unasked, no higher limit; what lowers, holds or reads goes on", async () => {
  for (const where of ["main", "worktree", ...HELD] as const) {
    const held = HELD.includes(where), like = where === "returned" ? /^blocked: This chat has worked on another machine before\./ : /^blocked: This chat works in a folder inside its project\./;
    const asks: [string, string, TeamAsk][] = [
      ["a message to a reader", HELPERS.reader, { do: "message", to: reader, text: "Go on." }],
      ["helpers unasked", SHOP, { do: "limit", change: { key: "helpers", from: "ask", to: "auto" } }],
      ["more at once", SHOP, { do: "limit", change: { key: "max_agents", from: 0, to: 0 } }],
      ["more messages", SHOP, { do: "limit", change: { key: "max_hops", from: 0, to: 0 } }]];
    for (const [name, chat, ask0] of asks) {
      const k = await phone(); k.put(SHOP, "/shop", "main"); k.put(chat, "/shop", where);
      const b = val(await k.team.open({ chatId: SHOP })) as Obj, c = b.team.config, ask = structuredClone(ask0) as Obj;
      if (ask.change) { ask.change.from = c[ask.change.key]; if (ask.change.key !== "helpers") ask.change.to = ask.change.from + 1; else if (c.helpers === "auto") c.helpers = "ask"; }
      const p = await k.team.prepare({ chatId: SHOP }, ask as TeamAsk);
      if (held) { assert.match(said(p), like, `${name}, ${where}`); assert.deepEqual([k.sent(), k.there.team.reached], [[], []], `${name}, ${where}`); continue; }
      assert.equal(said(await k.team.commit(val(p), YES)), "ok", `${name}, ${where}`); assert.equal(k.sent().length, 1);
    }
    // The other way round, and the brake.
    const k = await phone(); k.put(SHOP, "/shop", where);
    const c = (val(await k.team.open({ chatId: SHOP })) as Obj).team.config;
    for (const ask of [{ do: "limit", change: { key: "max_agents", from: c.max_agents, to: c.max_agents - 1 } }, { do: "limit", change: { key: "helpers", from: c.helpers, to: "off" } }, { do: "hold" }] as TeamAsk[]) assert.equal(said(await k.team.commit(val(await k.team.prepare({ chatId: SHOP }, ask)), YES)), "ok", `${JSON.stringify(ask)}, ${where}`);
    assert.equal(k.sent().length, 3);
  }
});

test("S06 a word for a busy main can end up in line for a later turn; the composer's Add names the turn that runs and goes", async () => {
  for (const where of ["main", ...HELD] as const) {
    const k = await phone(); k.put(SHOP, "/shop", where);
    k.desk.sendThere(SHOP, "Work on.");
    const p = await k.team.prepare({ chatId: SHOP }, { do: "message", to: main, text: "Also this." });
    if (where === "main") assert.equal(said(p), "ok"); else assert.match(said(p), /^blocked: .*Write in the chat itself instead/);
    assert.deepEqual(k.sent(), [], where);
    const job = k.desk.turnsOf(SHOP).at(-1)!.id;
    assert.ok((await k.controls.app.desktop(S).steer(job, "Also this.")).ok, where);
    assert.deepEqual(k.sent(), [`run/${job}/steer`], where);
    assert.ok((await k.controls.app.desktop(S).stop(job)).ok, where);
    assert.deepEqual(k.sent().length, 2, `${where}: and its Stop`);
  }
});

test("S07 a stop is held only while it would start that main again: messages on hold first, and it goes", async () => {
  for (const where of ["main", ...HELD] as const) {
    const k = await phone(); k.put(SHOP, "/shop", where); k.desk.sendThere(SHOP, "Work on.");
    const stop: TeamAsk = { do: "stop", who: { id: HELPERS.tests, name: "Tests" }, job: (val(await k.team.open({ chatId: SHOP })) as Obj).jobs[HELPERS.tests] };
    const p = await k.team.prepare({ chatId: SHOP }, stop);
    if (where === "main") { assert.equal(said(p), "ok"); continue; }
    assert.match(said(p), /^blocked: Not stopped, because this can start work again\. This chat .*Hold the messages first/); assert.deepEqual(k.sent(), []);
    assert.equal(said(await k.team.commit(val(await k.team.prepare({ chatId: SHOP }, { do: "hold" })), YES)), "ok");
    assert.equal(said(await k.team.commit(val(await k.team.prepare({ chatId: SHOP }, stop)), YES)), "ok", where);
    assert.deepEqual(k.there.team.reached.map((r) => r.how), ["stop"], `${where}: it stopped, and nobody started`);
    assert.match(said(await k.team.prepare({ chatId: SHOP }, { do: "release", seen: heldOf(k.there.team.messages(SHOP)) })), /^blocked: /);
  }
});

test("S08 at a usage limit: no Wait for them, and it says that the desktop goes on all the same; Keep it stopped goes", async () => {
  for (const where of ["main", "worktree", ...HELD] as const) {
    const k = await phone(); k.put(APPLES, "/shop", where);
    const w = await k.limit.review(APPLES, { do: "wait" });
    if (HELD.includes(where)) {
      assert.match(said(w), /^unsafe: This chat (has worked on another machine before|works in a folder inside its project), and at the reset the desktop goes on.*It does that without your answer too\. Keep the chat stopped/);
      assert.deepEqual([k.sent(), k.there.limits.taken], [[], []], where);
    } else { assert.equal((await k.limit.apply(val(w), { confirmed: true })).state, "done", where); assert.deepEqual([k.sent(), k.there.limits.taken], [["notices"], [`wait ${APPLES}`]], where); continue; }
    assert.equal((await k.limit.apply(val(await k.limit.review(APPLES, { do: "stay" })), { confirmed: true })).state, "done", where);
    assert.deepEqual(k.there.limits.taken, [`stay ${APPLES}`], where);
  }
  // It came back between the look and the yes.
  const k = await phone(); k.put(APPLES, "/shop", "main"); const r = val(await k.limit.review(APPLES, { do: "wait" })); k.put(APPLES, "/shop", "returned");
  assert.equal((await k.limit.apply(r, { confirmed: true })).state, "stale"); assert.deepEqual(k.sent(), []);
});

test("S09 an automation that goes on in such a chat has its own no, and never got as far as this one", async () => {
  for (const where of ["worktree", ...HELD] as const) {
    const k = await phone(); k.put(SHOP, "/shop", where);
    const seen = val(await k.autos.open()).listing.automations.find((a) => a.id === "a00000000003")!, p = await k.autos.prepare({ do: "run", seen });
    if (where === "worktree") { assert.equal(said(p), "ok"); continue; }
    assert.match(said(p), where === "returned" ? /^folder: That chat runs on another machine/ : /^folder: That chat worked in .*isn't a checkout/); assert.deepEqual(k.sent(), []);
  }
});

/** A queue with one prompt that waits, in an ordinary chat of the main checkout, and another chat of the same project. */
async function lined(k: Kit) {
  k.put(SHOP, "/shop", "main");
  const made = await k.controls.app.desktop(S).createChat({ project: "/shop" }); assert.ok(made.ok); k.put(made.value.id, "/shop", "main");
  k.desk.sendThere(SHOP, "Work on."); k.desk.queueThere(SHOP, "Round the totals");
  const chat = await k.row(SHOP, "/shop"), q = k.controls.queue(S, chat); await q.read();
  const to = (await k.controls.others(S, chat))!.find((c) => c.id === made.value.id)!; assert.ok(to, "the list offers it: its row looks like any other");
  k.out.length = 0;
  return { q, to, item: waitingIn(q.get().list)[0]! };
}
test("S10 Move it, from an ordinary queue: into a chat that came back nothing leaves, the reason is said, and the prompt still waits", async () => {
  for (const [where, words] of [
    ["returned", "Nothing was sent. That chat has worked on another machine before. A queued prompt doesn't carry its folder, so it could run in another one."],
    ["worktree", "Nothing was sent. That chat works in another folder than before. A queued prompt doesn't carry its folder, so it could run in another one."],
  ] as const) {
    const k = await phone(), { q, to, item } = await lined(k);
    k.put(to.id, "/shop", where);
    assert.equal(q.get().held, null, "the chat it waits in is fine");
    await q.toChat(item, to);
    assert.deepEqual(q.get().note, { tone: "warn", text: words });
    assert.deepEqual([k.sent(), waitingIn(q.get().list)], [[], [item]], where);
    await q.read(); assert.deepEqual(waitingIn(q.get().list).map((i) => [i.id, i.text]), [[item.id, "Round the totals"]], "there too, untouched");
    // Past the action the link has the same no, with its own word.
    const raw = await k.pins.link.request({ nodeId: S, method: "POST", path: "/node/api/queue/move", body: { session_id: SHOP, item_id: item.id, to: to.id } });
    assert.deepEqual([raw.status, (raw.body as Obj).why, k.sent()], [409, where === "returned" ? "folder_returned" : "folder_moved", []]);
  }
  const k = await phone(), { q, to, item } = await lined(k);
  await q.toChat(item, to);
  assert.deepEqual([q.get().note?.text, k.sent(), waitingIn(q.get().list)], ["Moved to the other chat.", ["queue/move"], []], "into an ordinary one it goes");
  assert.deepEqual([(k.out[0]!.body as Obj).item_id, (k.out[0]!.body as Obj).to], [item.id, to.id]);
});
