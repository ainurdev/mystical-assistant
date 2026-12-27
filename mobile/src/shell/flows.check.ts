/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/flows.check.ts
   Flows, reviews, goals and work lists over the app's own link, pins, holds and message box: started once by a yes to exactly
   what was read, held when nobody knows the end, also over a restart, and shut for good by a lost access until a person asks again. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addFlows } from "../../../contract/flows/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import type { Ask, FlowResult, Plan } from "../../../shared/flows/index.ts";
import { createMystical, withholdReceived, type LinkResponse, type NodeLink } from "../../../shared/node/index.ts";
import { MAY_ARRIVE_MS, openHolds, STARTS_KEY } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createFlows } from "./flowHub.ts";

const S = IDS.studio, L = IDS.laptop, NOTES = IDS.shortChat, SHOP = IDS.longChat, YES = { confirmed: true, free: true, plain: true } as const, WORDS = "Sort them once more";
const val = <T,>(r: FlowResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => r.problem?.kind ?? "ok";
const turnsOf = () => new Promise((r) => setImmediate(r));

async function setup() {
  const clock = manualClock(), specs = demoDesktops(), twin = specs.find((d) => d.id === L)!.chats[0]!;
  twin.chat.id = NOTES; // one id on both desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin"); world.desktop(L).experimental = true;
  const projects = addProjects(world, demoProjects()); addProfiles(world);
  const there = addFlows(world, undefined, clock), kept = new Map<string, string>(), full = { now: false };
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => { if (full.now) throw new Error("full"); kept.set(k, v); }, removeItem: async (k: string) => { kept.delete(k); } };
  const gates: (() => void)[] = []; let hold: ((path: string) => boolean) | null = null;
  const slow: NodeLink = { async request(r): Promise<LinkResponse> { const got = await world.link.request(r); if (hold?.(r.path)) await new Promise<void>((ok) => { gates.push(ok); }); return got; } };
  /** The app from its start: only `kept` and the desktops outlive it. */
  const launch = async () => {
    const pins = pinWorktrees(withholdReceived(quietLink(slow))), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
    const starts = openHolds({ storage, machines: async () => [S, L], now: clock.now, key: STARTS_KEY });
    const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), now: clock.now, starts }), contacts = new Map<string, Contact>(), none: Contact = { desktop: null, problem: null, readAt: null };
    let why: string | null = null;
    const flows = createFlows({ link, over: (l, id) => createMystical({ link: l, pairing: world.pairing }).desktop(id), contact: (id) => contacts.get(id) ?? none, pins, begin: controls.begin, starting: controls.starting, blocked: (n, c) => why ?? controls.blocked(n, c), staged: (n, c) => controls.trays.of(n, c).get().files.length });
    const read = async (id: string) => { const got = await base.desktop(id).connect(); contacts.set(id, { desktop: got.ok ? got.value : contacts.get(id)?.desktop ?? null, problem: got.ok ? null : got.problem, readAt: 1 }); flows.saw(id); };
    await controls.app.desktop(S).connect(); await controls.app.desktop(L).connect(); await read(S); await read(L);
    const say = (chatId: string, project: string, id: string = S) => controls.app.desktop(id).send({ chatId, project, prompt: "An ordinary message", key: "draft-0001" });
    return { controls, contacts, flows, read, say, block: (w: string | null) => { why = w; } };
  };
  const writes = () => world.traffic.filter((r) => r.method === "POST" && !/session\/settings$/.test(r.path)).map((r) => r.path.replace("/node/api/", ""));
  return { ...(await launch()), launch, clock, world, projects, there: there(S), kept, full, gates, writes, hold: (f: typeof hold) => { hold = f; } };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const start = (more: Partial<Extract<Ask, { do: "flow" }>> = {}): Ask => ({ do: "flow", flow: "fix", prompt: WORDS, bold: false, preset: true, replaces: null, ...more });
const plan = async (k: Pick<Kit, "flows">, chatId: string, ask: Ask, id: string = S): Promise<Plan> => val(await k.flows.on(id).prepare({ chatId }, ask));
const board = async (k: Pick<Kit, "flows">, chatId: string, id: string = S) => val(await k.flows.on(id).open({ chatId }));

test("a flow leaves once, by the guarded send, and only with a yes of its own to the words alone", async () => {
  const k = await setup(), p = await plan(k, NOTES, start());
  assert.deepEqual([p.fallback!.words, p.fallback!.first, p.fallback!.elevated, k.writes()], [WORDS, "bypassPermissions", true, []]);
  assert.equal(kind(await k.flows.on(S).commit(p, { confirmed: true, free: true })), "invalid", "nobody said yes to the words without the flow");
  assert.deepEqual(k.writes(), []);
  const q = await plan(k, NOTES, start()), c = k.flows.on(S), one = k.flows.desk.send(c, q, YES), two = k.flows.desk.send(c, q, YES);
  assert.equal(two, null, "a second press");
  const a = await one!;
  assert.deepEqual([a.phase, a.phase === "done" && a.done.notes, k.writes()], ["done", [], ["run"]]);
  const body = k.world.traffic.find((r) => r.path.endsWith("/run"))!.body as Record<string, unknown>;
  assert.deepEqual([body.flow, body.by, body.pick_once, body.permission_mode, body.prompt], ["fix", "you", true, "bypassPermissions", WORDS]);
  assert.equal(k.controls.blocked(S, NOTES), null, "its end is known, so messages go");
});

test("flows that go off in that moment: the words ran alone, and that is said", async () => {
  const k = await setup(); k.there.offMidStart = true;
  const a = await k.flows.desk.send(k.flows.on(S), await plan(k, NOTES, start()), YES)!;
  assert.ok(a.phase === "done"); assert.match(a.done.notes.join(" "), /ordinary prompt/); assert.deepEqual(k.writes(), ["run"]);
});

test("a start without an answer holds that chat, on that desktop alone, over a restart and until a person has looked", async () => {
  for (const what of ["reply", "request"] as const) {
    const k = await setup(), c = k.flows.on(S);
    k.world.lose(what, (r) => r.path.endsWith("/run"));
    const sent = await k.flows.desk.send(c, await plan(k, NOTES, start()), YES)!;
    assert.equal(sent.phase, "unsure"); const left = k.writes().length;
    await k.flows.desk.look(c, `send:${NOTES}`);
    const looked = k.flows.desk.act(S, `send:${NOTES}`)!;
    assert.equal(looked.phase === "unsure" && looked.fate!.state, "unknown", "the same words are no proof, nor is their absence");
    k.flows.desk.settle(S, `send:${NOTES}`);
    const text = k.kept.get(STARTS_KEY)!; assert.ok(!text.includes(WORDS)); assert.ok(text.includes(NOTES));
    // The app is closed, and opened again.
    const n = await k.launch();
    for (const app of [k, n]) {
      assert.match(app.controls.blocked(S, NOTES)!, /no answer came/);
      assert.equal(kind(await app.say(NOTES, "/notes")), "invalid");
      assert.ok("held" in await app.controls.starting(S, NOTES, async () => assert.fail("it isn't let through")));
      assert.equal(kind(await app.flows.on(S).prepare({ chatId: NOTES }, start({ flow: "ask" }))), "conflict", "nor another start");
      assert.equal(app.controls.startSeen(S, NOTES), false, "it can still arrive");
      assert.deepEqual([app.controls.blocked(L, NOTES), app.controls.blocked(S, SHOP)], [null, null]);
    }
    assert.equal(k.writes().length, left, "nothing more left");
    k.clock.step(MAY_ARRIVE_MS + 1);
    assert.match(n.controls.blocked(S, NOTES)!, /Look at this chat/, "time alone opens nothing");
    assert.equal(n.controls.startSeen(S, NOTES), true); assert.equal(n.controls.blocked(S, NOTES), null);
    await turnsOf(); // it is stored
    assert.equal((await k.launch()).controls.blocked(S, NOTES), null, "and it stays let go");
  }
});

test("an app that was closed while it sent has a lost start, and one that can't store it sends nothing", async () => {
  const k = await setup(), p = await plan(k, NOTES, start());
  k.hold((x) => x.endsWith("/run")); const going = k.flows.desk.send(k.flows.on(S), p, YES)!; while (!k.gates.length) await turnsOf();
  assert.equal(kind(await k.say(NOTES, "/notes")), "invalid", "the message box waits for it");
  k.hold(null); const n = await k.launch(); assert.match(n.controls.blocked(S, NOTES)!, /may still arrive/);
  k.gates[0]!(); assert.equal((await going).phase, "done"); assert.equal(k.controls.blocked(S, NOTES), null);
  const f = await setup(), q = await plan(f, NOTES, start()); f.full.now = true;
  assert.equal(kind(await f.flows.on(S).commit(q, YES)), "invalid"); assert.deepEqual(f.writes(), []);
  f.kept.set(STARTS_KEY, "not json"); const g = await f.launch(); assert.match(g.controls.blocked(S, NOTES)!, /may still arrive/, "what can't be read holds, as a lost start does");
  assert.equal(g.controls.startSeen(S, NOTES), false); f.clock.step(MAY_ARRIVE_MS); assert.match(g.controls.blocked(S, NOTES)!, /Look at this chat/); assert.equal(g.controls.startSeen(S, NOTES), true);
  // Unpaired in between: its late end writes nothing back.
  const u = await setup(); u.world.lose("reply", (r) => r.path.endsWith("/run")); u.hold((x) => x.includes("flow?"));
  const late = u.flows.on(S).prepare({ chatId: NOTES }, start()); while (!u.gates.length) await turnsOf(); u.flows.forget(S); u.controls.clear(S); u.hold(null); u.gates.forEach((g) => g());
  assert.notEqual(kind(await late), "ok"); assert.deepEqual([u.kept.get(STARTS_KEY) ?? "{}", u.writes()], ["{}", []]);
});

test("a changed flow, mode, checkout, switch or hold ends the yes, and staged files stay behind", async () => {
  for (const what of ["flow", "mode", "moved", "gone", "off", "held", "files"] as const) {
    const k = await setup(), f = (await board(k, SHOP)).flow, open = val(f).flow, p = await plan(k, SHOP, start({ replaces: open }));
    assert.match(p.cares.join(" "), /own worktree, on wt\/checkout.*main checkout/);
    const d = k.world.desktop(S);
    if (what === "flow") k.there.replaceFlow(SHOP); if (what === "mode") d["chats"].get(SHOP)!.chat.permission_mode = "plan";
    if (what === "moved") k.projects.get(S)!.moveChat(SHOP, "/home/you/work/.worktrees/shop/fix-rounding"); if (what === "gone") k.projects.get(S)!.removeThere("/shop", "wt/checkout");
    if (what === "off") k.there.settings.on = false; if (what === "held") k.block("Its agent is being changed.");
    if (what === "files") await k.controls.trays.add(S, SHOP, [{ name: "plan.png", mime: "image/png", size: 6, read: async () => "iVBORw0K" }]);
    assert.ok(["changed", "conflict"].includes(kind(await k.flows.on(S).commit(p, YES))), what); assert.deepEqual([k.writes(), k.there.started], [[], []], what);
  }
  const k = await setup(); await k.controls.trays.add(S, NOTES, [{ name: "plan.png", mime: "image/png", size: 6, read: async () => "iVBORw0K" }]);
  const p = await plan(k, NOTES, start()); assert.match(p.cares.join(" "), /The file beside your message stays/);
  assert.equal(kind(await k.flows.on(S).commit(p, YES)), "ok");
  const body = JSON.stringify(k.world.traffic.find((r) => r.path.endsWith("/run"))!.body); assert.ok(!body.includes("plan.png") && !body.includes("iVBORw0K"));
  assert.equal(k.controls.trays.of(S, NOTES).get().files.length, 1);
});

test("the same flow again is refused, and so is one beside a message on its way", async () => {
  const k = await setup(), open = val((await board(k, SHOP)).flow).flow;
  assert.equal(kind(await k.flows.on(S).prepare({ chatId: SHOP }, start({ flow: "build", replaces: open }))), "conflict");
  const p = await plan(k, NOTES, start());
  k.hold((x) => x.endsWith("/run")); const said = k.say(NOTES, "/notes"); while (!k.gates.length) await turnsOf(); k.hold(null);
  assert.notEqual(kind(await k.flows.on(S).commit(p, YES)), "ok"); k.gates[0]!(); await said;
  assert.deepEqual(k.writes(), ["run"]);
});

test("what the desktop starts in this chat passes the holds, and only in the main checkout; a task's Start waits for its yes", async () => {
  const k = await setup(), goal = { do: "goal", act: "set", seen: null, text: "All is sorted" } as const;
  const far = await plan(k, SHOP, goal); assert.equal(kind(await k.flows.on(S).commit(far, YES)), "conflict", "a worktree: the desktop could go on elsewhere");
  const p = await plan(k, NOTES, goal); k.block("Its agent is being changed."); assert.equal(kind(await k.flows.on(S).commit(p, YES)), "conflict"); k.block(null);
  assert.deepEqual([k.writes(), k.there.started], [[], []]);
  assert.equal(kind(await k.flows.on(S).commit(await plan(k, NOTES, goal), YES)), "ok"); assert.equal(k.there.started.length, 1);
  const list = val((await board(k, SHOP)).list), task = list.items.find((t) => t.id === "w3")!, s = await plan(k, SHOP, { do: "task-start", seen: task, kind: "fix" });
  assert.equal(k.there.started.length, 1, "a review starts nothing");
  const c = k.flows.on(S); assert.deepEqual([await k.flows.desk.send(c, s, YES)!.then((a) => a.phase), k.there.started.length], ["done", 2]);
  assert.equal(kind(await c.commit(s, YES)), "conflict", "and once");
  const waits = list.items.find((t) => t.id === "w4")!; assert.deepEqual(waits.depends_on, ["w2"]);
  const b = await plan(k, SHOP, { do: "task-start", seen: waits, kind: "build" }); assert.equal(b.runs!.when, "waits"); assert.equal(kind(await c.commit(b, YES)), "ok"); assert.equal(k.there.started.length, 2, "it waits for the other task");
  const offer = val((await board(await setup(), NOTES)).offer); assert.ok(offer);
});

test("lost access shuts it at once and for good: silence isn't recovery, and even that reads nothing by itself", async () => {
  for (const what of ["lowered", "removed", "another machine"] as const) {
    const k = await setup(), c = k.flows.on(S), p = await plan(k, NOTES, start());
    k.flows.desk.putDraft(S, "new", { text: "Mine" }); k.flows.desk.putDraft(L, "new", { text: "Mine" });
    k.hold((x) => x.includes("council/")); const late = c.open({ chatId: NOTES }); while (!k.gates.length) await turnsOf(); k.hold(null);
    const grant = DEMO_PAIRING.studio.grant, gate = () => k.flows.gate("Studio", S, null).state, asked = () => k.world.traffic.length;
    if (what === "lowered") k.world.desktop(S).setLevel("work"); else if (what === "removed") k.world.desktop(S).removeDevice(); else k.world.impostors.add(S);
    assert.notEqual(kind(await c.open({ chatId: NOTES })), "ok"); assert.equal(gate(), "shut");
    k.gates.forEach((g) => g()); const got = await late; assert.ok(!got.ok || !got.value.council.ok, "an answer from before");
    assert.deepEqual([!!k.flows.desk.draft(S, "new"), !!k.flows.desk.draft(L, "new")], [what === "another machine", true], what);
    let n = asked(); assert.equal(kind(await c.commit(p, YES)), "changed"); assert.notEqual(kind(await c.open({ chatId: NOTES })), "ok"); assert.equal(asked(), n, "not even a read");
    await k.read(S); assert.equal(gate(), "shut");
    k.world.down.add("lan"); await k.read(S); if (what !== "removed") assert.equal(k.contacts.get(S)!.problem!.kind, "unreachable"); assert.equal(gate(), "shut", "silence says nothing"); assert.equal(k.flows.enter(S), false);
    k.world.down.delete("lan"); k.world.impostors.delete(S); if (what === "removed") k.world.pairNow(S, grant); k.world.desktop(S).setLevel("admin");
    await k.read(S); assert.equal(gate(), "ask"); n = asked(); assert.notEqual(kind(await c.open({ chatId: NOTES })), "ok"); assert.equal(asked(), n, "nobody asked for it yet");
    assert.equal(k.flows.enter(S), true); assert.equal(gate(), "open"); assert.equal(kind(await c.open({ chatId: NOTES })), "ok");
    assert.equal(kind(await c.commit(p, YES)), "changed", "a yes from before counts no more"); assert.deepEqual(k.writes(), []);
    assert.equal(k.flows.gate("Laptop", L, null).state, "open");
  }
});

/** A lost access, or another machine for a while, and then all as it was before. */
const GONE = { "less access": (k: Kit) => k.world.desktop(S).setLevel("work"), "another machine": (k: Kit) => { k.world.impostors.add(S); } }, BACK = (k: Kit) => { k.world.desktop(S).setLevel("admin"); k.world.impostors.delete(S); };
const PLACE = (path: string) => /sessions\/\w+\?tail=1$/.test(path);

test("a yes from before a lost access starts nothing once all is as it was, whichever read of the chat's folder it waited on, the last one too", async () => {
  // How many of those reads a start waits on, and that it goes once when nothing happens while the last of them is out.
  let reads = 0; const u = await setup(), p = await plan(u, NOTES, start()); u.hold((path) => { if (PLACE(path)) reads++; return false; });
  assert.equal(kind(await u.flows.on(S).commit(p, YES)), "ok"); assert.deepEqual(u.writes(), ["run"]); assert.ok(reads > 1, String(reads));
  for (const [how, go] of [...Object.entries(GONE), ["nothing", null] as const]) for (let n = go ? 1 : reads; n <= reads; n++) {
    const k = await setup(), q = await plan(k, NOTES, start()); let i = 0; k.hold((path) => PLACE(path) && ++i === n);
    const sent = k.flows.on(S).commit(q, YES); for (let x = 0; x < 200 && !k.gates.length; x++) await turnsOf();
    assert.equal(k.gates.length, 1, `${how}, read ${n}`); assert.deepEqual(k.writes(), []);
    k.hold(null); if (go) { go(k); await k.read(S); BACK(k); await k.read(S); assert.ok(k.flows.enter(S)); }
    k.gates.shift()!(); const got = await sent;
    assert.deepEqual([got.ok, k.writes()], go ? [false, []] : [true, ["run"]], `${how}, read ${n}`);
    if (go) { assert.equal(kind(await k.flows.on(S).commit(await plan(k, NOTES, start()), YES)), "ok", "a new one goes"); assert.deepEqual(k.writes(), ["run"]); }
  }
});

test("one id on two desktops stays two, and unpairing one ends what it had", async () => {
  const k = await setup(), p = await plan(k, NOTES, start());
  assert.equal(kind(await k.flows.on(L).commit(p, YES)), "invalid"); assert.deepEqual(k.writes(), []);
  const old = k.flows.on(S); k.flows.forget(S); assert.notEqual(k.flows.on(S), old); assert.notEqual(kind(await old.commit(p, YES)), "ok"); assert.deepEqual(k.writes(), []);
  for (const r of ["team", "device_run", "unplaced"] as const) assert.equal(k.flows.gate("Studio", S, r).state, "shut");
});

test("the app makes them once, over the guarded link, and forgets them with the pairing", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/createFlows\(/g)!.length, 1);
  assert.match(app, /createFlows\(\{ link, over: \(l, id\) => createMystical\(\{ link: l, pairing: node\.pairing \}\)\.desktop\(id\), contact: desktops\.contact, pins, begin: controls\.begin, starting: controls\.starting, blocked: controls\.blocked,/);
  assert.match(app, /key: STARTS_KEY/); assert.match(app, /holds, starts, queueTarget/); assert.match(app, /flows\.saw\(id\)/); assert.match(app, /flows\.forget\(x\)/); assert.match(app, /<StartNote /); assert.match(readFileSync(new URL("./Flows.tsx", import.meta.url), "utf8"), /\{controls\.startSaid\(nodeId, chatId\)\}/);
});
