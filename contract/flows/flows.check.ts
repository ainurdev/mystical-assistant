/**
 * node --test contract/flows/flows.check.ts
 *
 * answers.json is the independent side: real_answers.py got it from the bridge's own handlers.
 * First the mock is held to the shapes and words in it, so neither drifts with the other. The rest
 * is what must never go wrong: a stale thing, a lost answer, a mode nobody said yes to.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SendTarget } from "../../shared/node/index.ts";
import { addSendTargets } from "../projects/sendMock.ts";
import { createDesk, createFlowsClient, fallbackWords, flowBody, FLOW_ROUTES, flowThrough, promptThrough, settingBlock, type Ask, type FlowResult, type FlowsClient, type FlowSendInput, type Plan, type SettingChange, type StartCheck, type StartGuard, type Task, type Yes } from "../../shared/flows/index.ts";
import { createMystical, problemOf, type NodeLink, type SendResult } from "../../shared/node/index.ts";
import { IDS, manualClock } from "../mock/index.ts";
import { createFlowsWorld, STATIONS } from "./mock.ts";

type Body = Record<string, any>;
interface Said { name: string; level: string; method: string; path: string; sent?: Body; status: number; body: Body; got?: Body }
const { answers } = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { answers: Said[] };
const said = (name: string): Said => { const a = answers.find((x) => x.name === name); assert.ok(a, `no answer recorded for "${name}"`); return a; };
const val = <T>(r: FlowResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: FlowResult<unknown>): string => (r.ok ? "ok" : r.problem.kind);

function setup(o: { flowPort?: boolean; guard?: StartGuard; verifies?: boolean } = {}) {
  const clock = manualClock(), world = createFlowsWorld({ clock, latencyMs: 0 }), app = createMystical(world), desktop = app.desktop(IDS.studio), sent: FlowSendInput[] = [], held = new Map<string, SendTarget>();
  addSendTargets(world);
  let n = 0;
  // In place of shared/node's own send with a flow, which this branch's shared/node hasn't got.
  const send = async (s: FlowSendInput): Promise<SendResult> => {
    sent.push(s);
    try {
      const r = await world.link.request({ nodeId: IDS.studio, method: "POST", path: "/node/api/run", body: { session_id: s.chatId, project: s.project, prompt: s.prompt, ...bodyOf(s) } }), b = r.body as Body;
      return r.status === 200 ? { ok: true, value: { state: "started", chatId: b.session_id, jobId: b.job_id } } : { ok: false, problem: { kind: "invalid", message: b.error } };
    } catch (e) { return { ok: false, problem: problemOf(e, true) }; }
  }, flow = flowThrough(desktop, send, () => null, () => `flow-${++n}-key`);
  const client = createFlowsClient({ link: world.link, desktop, guard: o.guard ?? (() => null), verifies: () => o.verifies !== false, session: { prompt: promptThrough(desktop, () => null, () => `draft-${++n}-key`, (id) => held.get(id) ?? null), ...(o.flowPort === false ? {} : { flow }) } });
  return { clock, world, app, desktop, client, sent, held, there: world.flows(IDS.studio), posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", "")) };
}
const bodyOf = (s: FlowSendInput) => flowBody({ nodeId: IDS.studio, chatId: s.chatId, project: s.project, prompt: s.prompt, mode: null, flow: s.flow.id, by: s.flow.by, ...(s.flow.bold ? { bold: true } : {}), run: s.flow.run });
const long = { chatId: IDS.longChat }, short = { chatId: IDS.shortChat }, editor = { chatId: IDS.editorChat };
const board = async (c: FlowsClient, at: { chatId: string }) => { const b = val(await c.open(at)); return { ...b, f: val(b.flow), l: val(b.list), s: val(b.spin), c: val(b.council), set: val(b.settings) }; };
const taskOf = (b: { l: { items: Task[] } }, id: string): Task => b.l.items.find((t) => t.id === id)!;
const go = async (c: FlowsClient, at: { chatId: string }, ask: Ask) => { const p = val(await c.prepare(at, ask)); return { p, r: await c.commit(p, { confirmed: true, free: true }) }; };

test("below admin the bridge refuses every route this uses, and the client says so before it sends", async () => {
  for (const r of FLOW_ROUTES) {
    if (["sessions/<id>", "running", "profiles"].includes(r.path)) continue;
    for (const level of ["run", "work"]) {
      const sid = said("the chat").body.session.id as string, a = answers.find((x) => x.level === level && x.method === r.method && x.path.split("?")[0] === `/node/api/${r.path.replace("<id>", sid)}`);
      if (r.path === "experimental" || a) assert.equal(a?.status, 403, `${r.method} ${r.path} at ${level}`);
      else assert.fail(`${r.method} ${r.path} at ${level} isn't recorded`);
    }
  }
  const t = setup();
  t.world.desktop(IDS.studio).setLevel("work");
  assert.equal(kind(await t.client.open(long)), "access");
  assert.equal(kind(await t.client.prepare(short, { do: "goal", act: "set", seen: null, text: "x" })), "access");
  assert.deepEqual(t.posts(), []);
});

test("the mock answers with the bridge's fields and words", async () => {
  const t = setup(), get = async (path: string, body?: unknown) => (await t.world.link.request({ nodeId: IDS.studio, method: body ? "POST" : "GET", path: `/node/api/${path}`, ...(body ? { body } : {}) })).body as Body;
  const has = (real: Body, mock: Body, what: string) => { for (const k of Object.keys(mock)) if (!["ready", "now", "parts"].includes(k)) assert.ok(k in real, `${what}: the bridge has no "${k}"`); };
  has(said("a flow").body.flow, (await get(`flow?session=${IDS.longChat}`)).flow, "flow");
  const parts = said("parts that wait for a yes").body.set as Body, mine = (await get(`flow?session=${IDS.longChat}`)).set as Body;
  has(parts, mine, "set");
  has(parts.tickets["1"], mine.tickets["1"], "part");
  has(said("the flows").body, await get("flows"), "flows");
  has(said("the flows").body.flows[1], (await get("flows")).flows[0], "a flow's settings");
  has(said("no review yet").body, await get(`council/${IDS.shortChat}`), "council");
  has(said("the chat with a goal").body.session.goal, { objective: "", title: "", state: "", iter: 0, since: 0 }, "goal");
  has(said("tasks added").body.items[0], (await get(`worklist?session=${IDS.longChat}`)).items.find((x: Body) => x.id === "w6"), "task");
  has({ ...said("the card").body.cards[0].rows[0], live: 1 }, (await get(`spinoffs?session=${IDS.longChat}`)).cards[0].rows[0], "spin-off row");
  // The steps a flow has, and which of them can't be left out.
  for (const f of said("the flows").body.flows as Body[]) assert.deepEqual((await get("flows")).flows.find((x: Body) => x.id === f.id).steps.map((x: Body) => [x.step, x.fixed]).sort(), f.steps.map((x: Body) => [x.step, x.fixed]).sort(), f.id);
  // A refusal of parts comes with 200, so only these exact words are a yes.
  assert.deepEqual([said("parts declined").body, said("your part done").body], [{ text: "Stopped." }, { text: "Done." }]);
  assert.equal(said("parts declined twice").status, 200);
  assert.notEqual(said("parts declined twice").body.text, "Stopped.");
  assert.deepEqual(said("no review to pass").body, { ok: false });
});

test("`by` says who picked the flow; its preset holds for one prompt, and the yes covers the mode after it", async () => {
  assert.equal(said("a flow without who picked it").status, 400);
  assert.equal(said("Bold without Design").status, 400);
  assert.equal(said("a flow started").got?.flow_by, "you");
  const t = setup(), start = (more: Partial<Extract<Ask, { do: "flow" }>>): Ask => ({ do: "flow", flow: "fix", prompt: "Names with an accent sort last", bold: false, preset: true, replaces: null, ...more });
  assert.equal(kind(await t.client.prepare(short, start({ bold: true }))), "invalid");
  assert.equal(kind(await t.client.prepare(short, start({ prompt: "/fix" }))), "invalid");
  const p = val(await t.client.prepare(short, start({})));
  assert.deepEqual([p.runs?.mode, p.needsFree, p.runs?.git?.level], ["bypassPermissions", true, "ask"]);
  assert.equal(kind(await t.client.commit(p, { confirmed: true })), "invalid");
  assert.equal(kind(await t.client.commit(p, { confirmed: true, free: true })), "invalid", "a yes to the flow isn't one to its words alone");
  assert.deepEqual([t.sent, t.posts()], [[], []]);
  val(await t.client.commit(p, YES));
  assert.deepEqual(bodyOf(t.sent[0]!), { flow: "fix", by: "you", model: "opus", permission_mode: "bypassPermissions", effort: "max", pick_once: true });
  assert.equal(val((await t.client.open(short)).ok ? val(await t.client.open(short)).flow : { ok: false, problem: { kind: "invalid", message: "" } }).flow?.by, "you");
  assert.equal(val(await t.client.open(short)).chat.permission_mode, "auto", "the chat keeps its own mode");
  assert.equal(kind(await t.client.prepare(short, start({ replaces: null }))), "conflict", "a turn runs now");
  const u = setup();
  val(await u.client.commit(val(await u.client.prepare(short, start({ flow: "design", bold: true, preset: false }))), { confirmed: true }));
  assert.deepEqual(bodyOf(u.sent[0]!), { flow: "design", by: "you", bold: true, pick_once: true });
  const none = setup({ flowPort: false });
  assert.equal(kind(await none.client.prepare(short, start({}))), "unavailable");
});

const FIX: Ask = { do: "flow", flow: "fix", prompt: "Totals are off", bold: false, preset: false, replaces: null };
const YES = { confirmed: true, free: true, plain: true } as const;

test("the mock's steps and stored prompts are the bridge's", async () => {
  for (const id of Object.keys(STATIONS)) {
    const real = said(`${id} started`);
    assert.deepEqual(STATIONS[id], real.body.stations, id);
    if (id === "design") continue;                                                    // its command depends on the design pack
    const t = setup();
    val(await t.client.commit(val(await t.client.prepare(short, { ...FIX, flow: id })), YES));
    assert.equal(t.world.desktop(IDS.studio).turnsOf(IDS.shortChat).at(-1)!.prompt, real.got!.prompt, id);
  }
  assert.ok(!STATIONS.refactor!.some(([x]) => x === "spec"));
  assert.deepEqual(said("the same flow started again").got, { prompt: "Totals are off", replaced: false });
  assert.deepEqual(said("a flow started while they went off").got, { prompt: "Totals are off", path: "ask" });
});

test("a flow whose answer is lost stays unknown without a key, says what it sees, and is never sent twice", async () => {
  for (const id of ["fix", "ship"]) {                                                 // a command in front, and words in front
    const t = setup(), desk = createDesk(), p: Plan = val(await t.client.prepare(short, { ...FIX, flow: id }));
    t.world.lose("reply", (r) => r.path.endsWith("/run"));
    assert.equal((await desk.send(t.client, p, YES))?.phase, "unsure");
    await desk.look(t.client, p.target);
    const now = desk.act(IDS.studio, p.target), fate = now?.phase === "unsure" ? now.fate : null;
    assert.ok(fate?.state === "unknown" && /A turn with these words began since.*somebody there sent the same.*A flow like it began too/.test(fate.message), id);
    assert.equal(desk.send(t.client, p, YES), null);
    t.clock.step(60_000);
    assert.notEqual(kind(await t.client.commit(p, YES)), "ok", "one plan, one send");
    assert.deepEqual(t.posts(), ["run"]);
  }
  // By its key it is that very send.
  const k = setup(), known = Object.assign(Object.create(k.desktop) as typeof k.desktop, { findKey: async (key: string) => ({ ok: true as const, value: key === "the-draft" ? { found: true as const, job_id: "j", session_id: IDS.shortChat } : { found: false as const } }) });
  const c = createFlowsClient({ link: k.world.link, desktop: known, guard: () => null, session: { flow: async () => ({ state: "unsure", message: "", key: "the-draft" }) } }), q = val(await c.prepare(short, FIX));
  assert.equal(kind(await c.commit(q, YES)), "uncertain");
  const by = await c.find(q);
  assert.ok(by.state === "looks_done" && /No such flow shows/.test(by.notes!.join()));
  // It never arrived, or something else began, or the same words twice: nobody can tell, and nothing says that it isn't there.
  const cases: [RegExp, ((t: ReturnType<typeof setup>) => void)?][] = [
    [/doesn't mean that it didn't arrive/], [/may or may not be yours/, (t) => t.world.desktop(IDS.studio).sendThere(IDS.shortChat, "Say why Totals are off today")],
    [/More than one turn/, (t) => { for (let i = 0; i < 2; i++) { t.world.desktop(IDS.studio).sendThere(IDS.shortChat, "Totals are off"); t.clock.step(60_000); } }],
  ];
  for (const [about, act] of cases) {
    const t = setup(), desk = createDesk(), p: Plan = val(await t.client.prepare(short, FIX));
    t.world.lose("request", (r) => r.path.endsWith("/run"));
    await desk.send(t.client, p, YES);
    act?.(t);
    const fate = await t.client.find(p);
    assert.ok(fate.state === "unknown" && about.test(fate.message), JSON.stringify(fate));
    await desk.look(t.client, p.target);
    desk.settle(IDS.studio, p.target);
    assert.ok(desk.loose(IDS.studio, p.target), "the next review says so");
    assert.deepEqual(t.posts(), ["run"]);
    desk.forget(IDS.studio);
    assert.ok(!desk.loose(IDS.studio, p.target));
  }
});

test("a 200 isn't a flow: switched off in that moment it was an ordinary prompt, told also after a lost answer", async () => {
  for (const lost of [false, true]) {
    const t = setup(), p = val(await t.client.prepare(short, FIX));
    t.there.offMidStart = true;
    if (lost) t.world.lose("reply", (r) => r.path.endsWith("/run"));
    const r = await t.client.commit(p, YES);
    if (lost) {
      assert.equal(kind(r), "uncertain");
      const fate = await t.client.find(p);
      assert.ok(fate.state === "unknown" && /these words began since.*ordinary prompt/.test(fate.message));
    } else assert.match(val(r).notes.join(), /No such flow shows.*ordinary prompt.*before you send anything again/);
    assert.deepEqual(t.posts(), ["run"]);
  }
  // The flow can't be read back: said, and not taken for a failure to send again.
  const t = setup(), p = val(await t.client.prepare(short, FIX));
  t.there.before("run", () => { t.world.desktop(IDS.studio).lacks.add("flow"); });
  assert.match(val(await t.client.commit(p, YES)).notes.join(), /couldn't be read/);
  // A port that throws got nobody knows how far.
  const u = setup(), c = createFlowsClient({ link: u.world.link, desktop: u.desktop, guard: () => null, session: { flow: async () => { throw new Error("gone"); } } });
  assert.equal(kind(await c.commit(val(await c.prepare(short, FIX)), YES)), "uncertain");
});

test("the words alone, in the preset's mode, take a yes of their own, and it falls with any change", async () => {
  const t = setup(), pick = async (permissionMode: string) => assert.ok((await t.desktop.controls.choose(short.chatId, { permissionMode, confirmed: true })).ok), runs = () => t.posts().filter((x) => x === "run").length;
  await pick("plan");
  const preset: Ask = { ...FIX, prompt: "  Totals are off ", preset: true }, p = val(await t.client.prepare(short, preset));
  assert.deepEqual(p.fallback, { words: "Totals are off", first: "bypassPermissions", later: "plan", elevated: true });
  const w = fallbackWords(p.fallback!, "Studio");
  assert.match(w.mode, /^Bypass.*for that one turn.*any command without asking.*no approval, no review.*goes on in Plan/);
  for (const yes of [{ confirmed: true }, { confirmed: true, free: true }, { confirmed: true, plain: true }, { confirmed: true, free: true, plain: "yes" }] as unknown as Yes[]) assert.equal(kind(await t.client.commit(p, yes)), "invalid");
  assert.equal(runs(), 0);
  // The yes was to what it said then.
  await pick("acceptEdits");
  assert.equal(kind(await t.client.commit(p, YES)), "changed");
  const run = t.there.settings.flows.find((f) => f.id === "fix")!.run, q = val(await t.client.prepare(short, preset));
  run.mode = "acceptEdits";
  assert.equal(kind(await t.client.commit(q, YES)), "changed");
  assert.equal(runs(), 0);
  // It does happen: a stricter chat, and the words run as they are.
  run.mode = "bypassPermissions"; await pick("plan");
  const last = val(await t.client.prepare(short, preset));
  t.there.offMidStart = true;
  assert.match(val(await t.client.commit(last, YES)).notes.join(), /No such flow shows/);
  assert.deepEqual([t.there.started.at(-1)!.mode, t.world.desktop(IDS.studio).turnsOf(IDS.shortChat).at(-1)!.prompt, runs()], ["bypassPermissions", "Totals are off", 1]);
  // Any step up counts, a step down doesn't, and a mode without words for it stays with the desktop.
  const u = setup(), fix = u.there.settings.flows.find((f) => f.id === "fix")!.run, look = async () => u.client.prepare(short, preset);
  for (const [mode, elevated] of [["acceptEdits", true], ["", false], ["plan", false]] as const) { fix.mode = mode; assert.equal(val(await look()).fallback?.elevated, elevated, mode); }
  fix.mode = "somethingNew";
  assert.equal(kind(await look()), "desktop_only");
  // The port asks by itself too: a flow's own yes doesn't open it.
  const port = flowThrough(u.desktop, async () => assert.fail("sent"), () => null, () => "draft-key"), s = { nodeId: IDS.studio, chatId: short.chatId, project: "/notes", prompt: "x", flow: "fix", by: "you" as const };
  assert.equal((await port({ ...s, mode: "auto", run: { model: "", mode: "bypassPermissions", effort: "", trim: "", style: "" } })).state, "not_sent");
  for (const mode of ["bypassPermissions", null]) assert.equal((await port({ ...s, mode, run: null })).state, "not_sent");
  assert.equal((await port({ ...s, nodeId: IDS.laptop, mode: "auto", run: null, plainOk: true })).state, "not_sent");
});

test("a flow that is open goes on instead of ending, and a preset says what it holds for", async () => {
  const t = setup(), b = await board(t.client, long);
  const again = await t.client.prepare(long, { ...FIX, flow: "build", replaces: b.f.flow });
  assert.ok(!again.ok && again.problem.kind === "conflict" && /open in this chat already/.test(again.problem.message));
  t.there.flows.get(IDS.longChat)!.path = "build-here";
  assert.equal(kind(await t.client.prepare(long, { ...FIX, flow: "build", replaces: (await board(t.client, long)).f.flow })), "conflict");
  assert.match(val(await t.client.prepare(long, { ...FIX, replaces: (await board(t.client, long)).f.flow })).cares.join(" "), /This ends the flow/);
  t.there.settings.flows.find((f) => f.id === "fix")!.run = { model: "opus", mode: "plan", effort: "max", trim: "lite", style: "Concise" };
  const cares = async (at: { chatId: string }) => val(await t.client.prepare(at, { ...FIX, preset: true })).cares.join(" ");
  assert.match(await cares(short), /Only for this one prompt: model opus, effort max, ponytail lite, style “Concise”\. Later steps run as this chat does.*leaves “lite” out.*Only the first prompt runs in that mode/);
  assert.doesNotMatch(await cares(short), /style isn't used/);
  const made = await t.desktop.createChat({ project: "/shop" });
  assert.ok(made.ok);
  assert.match(await cares({ chatId: made.value.id }), /The style isn't used in this chat/);
});

test("an offered review goes out as an ordinary prompt, and a later turn takes it away", async () => {
  const t = setup(), seen = val(val(await t.client.open(short)).offer)!, chat = t.world.desktop(IDS.studio)["chats"].get(short.chatId)!.chat;
  assert.equal(seen.rounds, 3);
  { const app = setup({ verifies: false }), offer = val(val(await app.client.open(short)).offer)!; for (const mode of ["plan", "default"]) { app.world.desktop(IDS.studio)["chats"].get(short.chatId)!.chat.permission_mode = mode; assert.equal(kind(await app.client.prepare(short, { do: "offer", seen: offer })), "desktop_only", "as the app is now"); } assert.deepEqual(app.posts(), []); }
  for (const mode of ["default", "acceptEdits", "auto", "dontAsk", "bypassPermissions", "later-mode", null]) { chat.permission_mode = mode; assert.equal(kind(await t.client.prepare(short, { do: "offer", seen })), "desktop_only", `${mode}`); }
  chat.permission_mode = "plan"; const there = t.world.desktop(IDS.studio).spec.profiles!, other = { ...there[0]!, id: "p_other", agent: "codex", mode: "" }; there.push(other); chat.profile_id = other.id; assert.equal(kind(await t.client.prepare(short, { do: "offer", seen })), "desktop_only", "another agent's plan"); chat.profile_id = null; there.pop();
  const p = val(await t.client.prepare(short, { do: "offer", seen }));
  assert.equal(p.needsFree, false);
  assert.equal(kind(await t.client.commit(p, { confirmed: true })), "invalid", "nobody said where"); assert.deepEqual(t.posts(), []);
  const to = await t.desktop.sendTarget(short.chatId); assert.ok(to.ok); t.held.set(short.chatId, to.value.target);
  val(await t.client.commit(val(await t.client.prepare(short, { do: "offer", seen })), { confirmed: true }));
  assert.deepEqual(t.posts(), ["send"]);
  t.clock.step(60_000);
  assert.equal(val(val(await t.client.open(short)).offer), null);
  assert.ok(["changed", "conflict"].includes(kind(await t.client.prepare(short, { do: "offer", seen }))));
});

test("a flow, a part or a finding that was replaced is never acted on", async () => {
  const t = setup(), b = await board(t.client, long);
  const skip = val(await t.client.prepare(long, { do: "step", seen: b.f.flow!, to: "review" }));
  assert.match(skip.cares.join(" "), /tickets, build, merge/);
  t.there.replaceFlow(IDS.longChat);
  assert.equal(kind(await t.client.commit(skip, { confirmed: true })), "changed");
  assert.equal(kind(await t.client.prepare(long, { do: "step", seen: b.f.flow!, to: "" })), "changed");
  const set = val(await t.client.prepare(long, { do: "set", act: "decline", seen: b.f.set! }));
  t.there.sets.get(IDS.longChat)!.tickets["2"]!.title = "Something else";
  assert.equal(kind(await t.client.commit(set, { confirmed: true, free: true })), "changed");
  const e = await board(t.client, editor), key = e.c.to_fix[0]!.id;
  const aside = val(await t.client.prepare(editor, { do: "council", act: "side", seen: e.c, key }));
  t.there.councils.get(IDS.editorChat)!.to_fix[0]!.title = "Another finding on that line";
  assert.equal(kind(await t.client.commit(aside, { confirmed: true })), "changed");
  assert.deepEqual(t.posts(), []);
});

test("parts stay with the desktop: a phone only says not now, and the desktop's no in a 200 stays a no", async () => {
  const t = setup(), b = await board(t.client, long), p = val(await t.client.prepare(long, { do: "set", act: "decline", seen: b.f.set! }));
  assert.deepEqual([p.runs, p.needsFree], [null, false]);
  // Neither by a newer caller's word for it, nor by going on to the step that builds them.
  assert.equal(kind(await t.client.prepare(long, { do: "set", act: "approve", seen: b.f.set! } as unknown as Ask)), "desktop_only");
  for (const to of ["build", "merge"]) assert.equal(kind(await t.client.prepare(long, { do: "step", seen: b.f.flow!, to })), "desktop_only");
  t.there.before("tickets/decline", () => { t.there.sets.get(IDS.longChat)!.status = "building"; });
  const r = await t.client.commit(p, { confirmed: true });
  assert.ok(!r.ok && r.problem.kind === "conflict" && /already building/.test(r.problem.message));
  assert.deepEqual(t.there.started, []);
});

test("a switch that lets work go in every project is the desktop's; the rest says what it leaves behind", async () => {
  // The bridge itself, with one part waiting in each of two projects.
  const both = [["in-other", "01"], ["in-shop", "01"]], went = (name: string) => said(name).got!.started;
  assert.deepEqual([went("all flows switched on"), went("building in parts switched on")], [both, both]);
  for (const k of ["on", "next", "approve"]) for (const way of ["on", "off"]) assert.deepEqual(went(`one flow's ${k} switched ${way}`), [], k);
  assert.deepEqual(said("the first done with flows off").got, { started: ["fix"], flows_on: false });
  const t = setup(), set = (change: SettingChange) => t.client.prepare(long, { do: "setting", change });
  for (const c of [{ key: "on", from: false, to: true }, { flow: "build", key: "tickets", from: false, to: true }, { flow: "build", key: "next", from: false, to: true }, { flow: "build", key: "approve", from: true, to: false }] as SettingChange[]) {
    assert.ok(settingBlock(c));
    if ("flow" in c) Object.assign(t.there.settings.flows.find((f) => f.id === "build")!, { [c.key]: c.from }); else t.there.settings.on = false;
    assert.equal(kind(await set(c)), "desktop_only", c.key);
    if (!("flow" in c)) t.there.settings.on = true;
  }
  const off = val(await set({ key: "on", from: true, to: false }));
  assert.match(off.cares.join(" "), /“Show the discount on the receipt” still starts.*without a flow.*can't list those.*Parts at work go on.*turned on again on Studio/);
  assert.equal(off.runs, null);
  t.there.task("/shop", "w3")!.armed = true;
  assert.equal(kind(await t.client.commit(off, { confirmed: true })), "changed", "another task waits now");
  assert.deepEqual(t.posts(), []);
});

test("nothing starts without the app's guard, and it is asked again right before the one request", async () => {
  const goal: Ask = { do: "goal", act: "set", seen: null, text: "x" }, none = setup();
  for (const g of [undefined, () => undefined, () => true, () => "", () => Promise.resolve(null), () => { throw new Error("no store"); }]) {
    const c = createFlowsClient({ link: none.world.link, desktop: none.desktop, guard: g as unknown as StartGuard, session: { prompt: async () => assert.fail("sent") } });
    assert.equal(kind(await c.prepare(short, goal)), g ? "conflict" : "unavailable");
    assert.equal(c.can.prompt, !!g);
    const b = await board(c, long);
    val(await c.prepare(long, { do: "set", act: "decline", seen: b.f.set! }));       // what starts nothing asks nobody
    val(await c.prepare(long, { do: "next", seen: b.f.flow!, on: false }));
  }
  const send = promptThrough(none.desktop, undefined as unknown as (id: string) => string | null, () => "draft-key", () => null);
  assert.equal((await send({ nodeId: IDS.studio, chatId: IDS.shortChat, project: "/notes", prompt: "x", mode: "plan" })).state, "not_sent");
  assert.deepEqual(none.posts(), []);
  let hold: string | null = null;
  const asked: StartCheck[] = [], t = setup({ guard: (s) => { asked.push(s); return hold; } }), b = await board(t.client, long), start: Ask = { do: "task-start", seen: taskOf(b, "w3"), kind: "fix" };
  const p = val(await t.client.prepare(long, start));
  assert.deepEqual(asked, [{ nodeId: IDS.studio, chatId: IDS.longChat, act: "task-start", where: "new", projects: ["/shop"], mode: null }]);
  hold = "This chat is moving to another agent.";
  const r = await t.client.commit(p, { confirmed: true, free: true });
  assert.ok(!r.ok && r.problem.message === hold);
  assert.deepEqual([asked.length, t.posts()], [2, []]);
});

test("an edit that lets an armed task go says so and takes the same yes as a Start", async () => {
  // The bridge itself: done by hand on w1 started w2.
  assert.equal((said("a blocker done").body.items as Task[]).find((x) => x.id === "w2")?.state, "doing");
  const t = setup(), w1 = t.there.task("/shop", "w1")!;
  Object.assign(w1, { state: "todo" }); delete w1.session_id;
  const b = await board(t.client, long), p = val(await t.client.prepare(long, { do: "task-state", seen: taskOf(b, "w1"), state: "done" }));
  assert.deepEqual([p.wakes.map((w) => w.id), p.needsFree, p.runs?.where], [["w2"], true, "new"]);
  assert.equal(kind(await t.client.commit(p, { confirmed: true })), "invalid");
  assert.deepEqual(t.there.started, []);
  const drop = val(await t.client.prepare(long, { do: "task-state", seen: taskOf(b, "w1"), state: "dropped" }));
  assert.deepEqual([drop.wakes, drop.runs], [[], null]);
  assert.match(drop.cares.join(" "), /never frees/);
  // Dropping a blocker from an armed task lets it go too, and what it runs under is part of the yes.
  const free: Ask = { do: "task-edit", seen: taskOf(b, "w2"), title: "Show the discount on the receipt", detail: "", depends_on: [] };
  const edit = val(await t.client.prepare(long, free));
  assert.deepEqual([edit.wakes.map((w) => [w.id, w.maybe]), edit.runs?.when, edit.runs?.as], [[["w2", false]], "now", { agent: "claude", profile: null, account: "" }]);
  Object.assign(t.there.settings.flows.find((f) => f.id === "build")!, { approve: false });
  assert.equal(kind(await t.client.commit(edit, { confirmed: true, free: true })), "changed", "its parts would be built unread now");
  const blind = val(await t.client.prepare(long, free));
  assert.ok(blind.runs?.unread && blind.needsFree && /can't show what they say/.test(blind.cares.join(" ")));
  t.there.settings.on = false;
  assert.match(val(await t.client.prepare(long, free)).cares.join(" "), /would start without a flow/);
});

test("a task that another project waits for is finished on the desktop", async () => {
  const real = said("a task done that another project waits for");
  assert.deepEqual(real.got, { started: ["fix"] });
  const t = setup(), w3 = t.there.task("/shop", "w3")!;
  w3.then = real.body.then as NonNullable<Task["then"]>;
  let b = await board(t.client, long);
  for (const ask of [{ do: "task-state", seen: taskOf(b, "w3"), state: "done" }, { do: "task-remove", seen: taskOf(b, "w3") }] as Ask[]) {
    const r = await t.client.prepare(long, ask);
    assert.ok(!r.ok && r.problem.kind === "desktop_only" && /a task in other,/.test(r.problem.message));
  }
  // Once it is done, any edit here has the desktop look through that other list again.
  w3.state = "done"; b = await board(t.client, long);
  const p = val(await t.client.prepare(long, { do: "task-edit", seen: taskOf(b, "w4"), title: "A font", detail: "", depends_on: ["w2"] }));
  assert.deepEqual([p.runs?.when, p.runs?.as, p.needsFree], ["maybe", null, true]);
  assert.match(p.cares.join(" "), /the list of other/);
});

test("Start: waits for its blockers, refuses a second press, a stale task, a loop and a flow that is off", async () => {
  const t = setup(), b = await board(t.client, long);
  const w4 = val(await t.client.prepare(long, { do: "task-start", seen: taskOf(b, "w4"), kind: "design" }));
  assert.equal(w4.runs?.when, "waits");
  assert.equal(kind(await t.client.prepare(long, { do: "task-start", seen: taskOf(b, "w2"), kind: "fix" })), "conflict");
  assert.equal(kind(await t.client.prepare(long, { do: "task-edit", seen: taskOf(b, "w3"), title: "x", detail: "", depends_on: ["w3"] })), "changed");
  assert.equal(kind(await t.client.prepare(long, { do: "task-edit", seen: { ...taskOf(b, "w2") }, title: "x", detail: "", depends_on: ["w4"] })), "invalid");
  const p = val(await t.client.prepare(long, { do: "task-start", seen: taskOf(b, "w3"), kind: "fix" }));
  t.there.task("/shop", "w3")!.detail = "Changed at the desktop";
  assert.equal(kind(await t.client.commit(p, { confirmed: true, free: true })), "changed");
  t.there.settings.flows.find((f) => f.id === "fix")!.on = false;
  const again = await board(t.client, long);
  assert.equal(kind(await t.client.prepare(long, { do: "task-start", seen: taskOf(again, "w3"), kind: "fix" })), "conflict");
  const { r } = await go(t.client, long, { do: "task-start", seen: taskOf(again, "w3"), kind: "build" });
  assert.ok(val(r).chatId);
  assert.equal(t.posts().filter((x) => x === "worklist/start").length, 1);
});

test("a lost answer is never sent again; a look finds what became of it, and one plan sends once", async () => {
  for (const what of ["reply", "request"] as const) {
    const t = setup(), desk = createDesk(), b = await board(t.client, short);
    assert.equal(b.f.flow, null);
    const p = val(await t.client.prepare(short, { do: "goal", act: "set", seen: null, text: "Every name sorts right" }));
    desk.putDraft(IDS.studio, "goal", { text: "Every name sorts right" });
    t.world.lose(what);
    const a = await desk.send(t.client, p, { confirmed: true }, "goal");
    assert.equal(a?.phase, "unsure");
    assert.equal(desk.send(t.client, p, { confirmed: true }), null);
    assert.equal(kind(await t.client.commit(p, { confirmed: true })), "conflict");
    await desk.look(t.client, p.target);
    const now = desk.act(IDS.studio, p.target);
    assert.ok(now?.phase === "unsure" && now.fate?.state === (what === "reply" ? "looks_done" : "not_seen"));
    assert.equal(desk.draft(IDS.studio, "goal") === null, what === "reply");
    assert.equal(t.posts().filter((x) => x.endsWith("/goal")).length, 1);
  }
});

test("a Start whose answer is lost makes one chat, which a look finds", async () => {
  const t = setup(), desk = createDesk(), b = await board(t.client, long), p = val(await t.client.prepare(long, { do: "task-start", seen: taskOf(b, "w3"), kind: "fix" }));
  t.world.lose("reply", (r) => r.path.endsWith("worklist/start"));
  assert.equal((await desk.send(t.client, p, { confirmed: true, free: true }))?.phase, "unsure");
  await desk.look(t.client, p.target);
  const now = desk.act(IDS.studio, p.target);
  assert.ok(now?.phase === "unsure" && now.fate?.state === "looks_done" && now.fate.chatId === t.there.task("/shop", "w3")!.session_id);
  assert.equal(desk.send(t.client, p, { confirmed: true, free: true }), null);
  assert.deepEqual([t.there.started.length, t.posts()], [1, ["worklist/start"]]);
});

test("unpairing drops drafts and acts, also an answer that comes later", async () => {
  const t = setup(), desk = createDesk(), p: Plan = val(await t.client.prepare(short, { do: "goal", act: "set", seen: null, text: "x" }));
  desk.putDraft(IDS.studio, "goal", { text: "x" }); desk.putDraft(IDS.laptop, "goal", { text: "y" });
  const sending = desk.send(t.client, p, { confirmed: true }, "goal");
  desk.forget(IDS.studio);
  await sending;
  assert.deepEqual([desk.acts(IDS.studio), desk.draft(IDS.studio, "goal"), desk.count()], [[], null, 1]);
  assert.equal(desk.draft(IDS.laptop, "goal")?.text, "y");
});

test("access, mode or desktop changed between the review and the yes: nothing is sent", async () => {
  const t = setup(), ask: Ask = { do: "goal", act: "set", seen: null, text: "x" }, plan = async (): Promise<Plan> => val(await t.client.prepare(short, ask));
  let p = await plan();
  assert.ok((await t.desktop.controls.choose(short.chatId, { permissionMode: "bypassPermissions", confirmed: true })).ok);
  assert.equal(kind(await t.client.commit(p, { confirmed: true })), "changed");
  p = await plan();
  t.world.desktop(IDS.studio).setLevel("run");
  assert.equal(kind(await t.client.commit(p, { confirmed: true, free: true })), "access");
  assert.deepEqual(t.posts(), ["session/settings"]);
  // Another desktop answers in this one's place.
  const v = setup(), other: NodeLink = { request: async (r) => (r.path === "/node/info" ? { status: 200, body: { id: IDS.tower, name: "Studio", level: "admin" } } : v.world.link.request(r)) };
  const c = createFlowsClient({ link: other, guard: () => null, desktop: createMystical({ link: other, pairing: v.world.pairing }).desktop(IDS.studio) });
  assert.equal(kind(await c.open(short)), "wrong_machine");
});

test("Experimental off hides the project's lists and leaves flows; a chat of another machine is left alone", async () => {
  const t = setup();
  t.world.desktop(IDS.studio).experimental = false;
  const b = val(await t.client.open(long));
  assert.deepEqual([kind(b.flow), kind(b.list), kind(b.spin)], ["ok", "off", "off"]);
  assert.equal(kind(await t.client.prepare(long, { do: "task-add", title: "x", detail: "" })), "off");
  assert.notEqual(kind(await t.client.prepare({ chatId: IDS.mirrorChat }, { do: "goal", act: "set", seen: null, text: "x" })), "ok");
});

test("goals, plan, council, spin-offs, refining and switches do what was asked, once", async () => {
  const t = setup(), e = await board(t.client, editor), l = await board(t.client, long);
  val((await go(t.client, editor, { do: "goal", act: "done", seen: e.chat.goal! })).r);
  assert.equal(t.there.goals.get(IDS.editorChat)?.state, "complete");
  val((await go(t.client, editor, { do: "council", act: "side", seen: e.c, key: e.c.to_fix[0]!.id })).r);
  assert.equal(t.there.councils.get(IDS.editorChat)?.to_fix.length, 1);
  val((await go(t.client, long, { do: "refine-use", seen: taskOf(l, "w4"), at: 1 })).r);
  assert.equal(t.there.task("/shop", "w4")?.title, "Set the receipt in the shop's own font");
  const card = l.s.cards[0]!;
  assert.equal(kind(await t.client.prepare(long, { do: "spin", act: "start", seen: card, rows: [2] })), "conflict");
  assert.equal(kind(await t.client.prepare(long, { do: "spin", act: "start", seen: card, rows: [4] })), "conflict");
  val((await go(t.client, long, { do: "spin", act: "start", seen: card, rows: [1, 2] })).r);
  assert.deepEqual(t.there.spins.get(IDS.longChat)![0]!.rows.map((r) => r.state), ["started", "waiting", "open", "open"]);
  val((await go(t.client, long, { do: "plan", act: "skip", seen: l.l.plan!, step: "s4" })).r);
  assert.equal(kind(await t.client.prepare(long, { do: "plan", act: "skip", seen: l.l.plan!, step: "s2" })), "conflict");
  val((await go(t.client, long, { do: "setting", change: { flow: "fix", key: "next", from: true, to: false } })).r);
  assert.equal(kind(await t.client.prepare(long, { do: "setting", change: { flow: "fix", key: "next", from: true, to: false } })), "changed");
});
