/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/autos.check.ts
   Automations over the app's own link, pins and holds: shown only at full access, gone the moment anything here hears
   otherwise, started only in the folder that was looked at, and nothing sent twice. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { blank, type Ask, type AutoResult, type Plan } from "../../../shared/automations/index.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived, type LinkResponse, type NodeLink, type Problem } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { autosShut, createAutos } from "./autos.ts";

const S = IDS.studio, L = IDS.laptop, YES = { confirmed: true } as const, LOOK = "a00000000001", STOCK = "a00000000003", WT = "/home/you/work/.worktrees/shop/wt-checkout";
const val = <T,>(r: AutoResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: { ok: boolean; problem?: { kind: string } }) => r.problem?.kind ?? "ok";

async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin"); world.desktop(L).experimental = true;
  const projects = addProjects(world, demoProjects()), mocks = addAutomations(world, Object.fromEntries(Object.entries(demoAutomations()).map(([id, d]) => [id, { ...d, cwds: {}, trees: {} }])), clock);
  /** Holds an answer back until it is let go. */
  const gates: (() => void)[] = []; let hold: ((path: string) => boolean) | null = null;
  const slow: NodeLink = { async request(r): Promise<LinkResponse> { const got = await world.link.request(r); if (hold?.(r.path)) await new Promise<void>((ok) => { gates.push(ok); }); return got; } };
  const pins = pinWorktrees(withholdReceived(quietLink(slow))), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
  const controls = createPhoneControls({ app: base, queueTarget: queueTargetFrom(pins), now: clock.now }), contacts = new Map<string, Contact>(), lost: string[] = [];
  const read = async (id: string) => { const got = await base.desktop(id).connect(); contacts.set(id, { desktop: got.ok ? got.value : contacts.get(id)?.desktop ?? null, problem: got.ok ? null : got.problem, readAt: 1 }); };
  const none: Contact = { desktop: null, problem: null, readAt: null };
  let why: string | null = null;
  const autos = createAutos({ link, contact: (id) => contacts.get(id) ?? none, onLost: (id) => { lost.push(id); }, mayQueue: pins.mayQueue, mayRun: pins.mayRun, blocked: (n, c) => why ?? controls.blocked(n, c), starting: controls.starting });
  await read(S); await read(L);
  const writes = () => world.traffic.filter((r) => r.method === "POST" && !/preview$|session\/settings$/.test(r.path)).map((r) => r.path.replace("/node/api/", ""));
  const seen = async (row: string, id: string = S) => val(await autos.on(id).open()).listing.automations.find((a) => a.id === row)!;
  return { world, projects, there: mocks.get(S)!, mocks, autos, contacts, read, writes, seen, lost, gates, hold: (f: typeof hold) => { hold = f; }, block: (w: string | null) => { why = w; } };
}
const plan = async (k: Awaited<ReturnType<typeof setup>>, ask: Ask, id: string = S): Promise<Plan> => val(await k.autos.on(id).prepare(ask));

test("shown only by a desktop that lets this phone do everything, and not beside a teammate's chat", async () => {
  const k = await setup(), fine = k.contacts.get(S)!, at = (more: Partial<Contact>) => autosShut("Studio", { ...fine, ...more });
  assert.equal(at({}), null);
  assert.equal(at({ problem: { kind: "unreachable", message: "" } }), null, "silence takes nothing away");
  for (const p of [{ kind: "wrong_machine" }, { kind: "address" }, { kind: "access" }, { kind: "not_paired" }, { kind: "refused", why: "unpaired" }, { kind: "refused", why: "clock" }]) assert.match(at({ problem: { message: "", ...p } as Problem })!, /doesn't let this phone in/, p.kind);
  assert.match(at({ desktop: null })!, /hasn't said/);
  for (const level of ["run", "work"] as const) assert.match(at({ desktop: { ...fine.desktop!, rights: { ...fine.desktop!.rights, level } } })!, /full access/);
  for (const r of ["team", "device_run", "unplaced"] as const) assert.match(autosShut("Studio", fine, r)!, /isn't yours/);
});

test("Run now names the chat's own checkout, starts there once, and stops when that checkout moved or went", async () => {
  const k = await setup(), p = await plan(k, { do: "run", seen: await k.seen(STOCK) });
  assert.deepEqual([p.place!.kind, p.place!.path], ["worktree", WT]);
  const [one, two] = [k.autos.desk.send(k.autos.on(S), p, YES), k.autos.desk.send(k.autos.on(S), p, YES)];
  assert.equal(two, null, "a second press");
  assert.equal((await one!).phase, "done");
  assert.deepEqual([k.there.started.map((s) => s.folder), k.writes()], [[WT], ["automations/run"]]);
  for (const what of ["gone", "moved"] as const) {
    const d = await setup(), q = await plan(d, { do: "run", seen: await d.seen(STOCK) });
    if (what === "gone") d.projects.get(S)!.removeThere("/shop", "wt/checkout"); else d.projects.get(S)!.moveChat(IDS.longChat, "/home/you/work/.worktrees/shop/fix-rounding");
    assert.equal(kind(await d.autos.on(S).commit(q, YES)), "folder", what);
    assert.deepEqual([d.there.started, d.writes()], [[], []], what);
  }
});

test("what holds a chat's prompts holds a run and a wait that would go on in it, also when it begins after the review", async () => {
  const k = await setup(), run = await plan(k, { do: "run", seen: await k.seen(STOCK) });
  k.there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules");
  const wait = val(await k.autos.on(S).waits()).find((w) => w.chatId === IDS.shortChat)!, wake = await plan(k, { do: "wake", wait });
  k.block("Its agent is being changed.");
  for (const p of [run, wake]) assert.equal(kind(await k.autos.on(S).commit(p, YES)), "invalid");
  assert.equal(kind(await k.autos.on(S).prepare({ do: "unwait", wait })), "ok", "ending one starts nothing");
  assert.deepEqual([k.there.started, k.writes()], [[], []]);
  k.block(null);
  assert.equal(kind(await k.autos.on(S).commit(await plan(k, { do: "wake", wait }), YES)), "ok");
  assert.deepEqual(k.there.started.map((s) => [s.chat, s.folder]), [[IDS.shortChat, "/home/you/work/notes"]]);
});

test("a refusal heard by any request shuts them at once: drafts go, a late answer is dropped, and nothing more is asked", async () => {
  for (const what of ["lowered", "removed", "another machine"] as const) {
    const k = await setup(), c = k.autos.on(S), p = await plan(k, { do: "run", seen: await k.seen(LOOK) }), D = { draft: { ...blank("/shop"), name: "Mine" }, base: null, text: "", notes: [] };
    k.autos.desk.putDraft(S, "new", D); k.autos.desk.putDraft(L, "new", D);
    k.hold((x) => x.endsWith("/automations")); const late = c.open(); while (!k.gates.length) await new Promise((r) => setImmediate(r)); k.hold(null);
    if (what === "lowered") k.world.desktop(S).setLevel("work"); else if (what === "removed") k.world.desktop(S).removeDevice(); else k.world.impostors.add(S);
    assert.notEqual(kind(await c.sends()), "ok");
    assert.match(k.autos.shut("Studio", S, null)!, /doesn't let this phone in/); assert.deepEqual(k.lost, [S]);
    k.gates[0]!(); assert.notEqual(kind(await late), "ok", "an answer from before");
    assert.deepEqual([k.autos.desk.drafts(S), k.autos.desk.drafts(L)], [what === "another machine" ? ["new"] : [], ["new"]], what);
    const asked = k.world.traffic.length;
    assert.notEqual(kind(await c.commit(p, YES)), "ok"); assert.equal(k.world.traffic.length, asked, "not even a read");
    assert.equal(k.autos.shut("Laptop", L, null), null, "another desktop's stay");
    if (what !== "another machine") continue;
    k.world.impostors.delete(S); await k.read(S); assert.equal(k.autos.shut("Studio", S, null), null); assert.equal(kind(await c.open()), "ok", "and it is back with the desktop");
  }
});

test("the lists hear of it first: between the yes and the request nothing leaves, and after it the end counts as not known", async () => {
  const k = await setup(), c = k.autos.on(S), wrong: Contact = { ...k.contacts.get(S)!, problem: { kind: "wrong_machine", message: "" } };
  const p = await plan(k, { do: "run", seen: await k.seen(LOOK) });
  k.hold((x) => x.endsWith("/automations")); const going = k.autos.desk.send(c, p, YES)!; while (!k.gates.length) await new Promise((r) => setImmediate(r));
  k.hold(null); k.contacts.set(S, wrong); k.gates[0]!();
  assert.equal((await going).phase, "failed"); assert.deepEqual(k.writes(), []);
  await k.read(S); k.autos.desk.settle(S, LOOK);
  k.hold((x) => x.endsWith("/run")); const sent = k.autos.desk.send(c, await plan(k, { do: "run", seen: await k.seen(LOOK) }), YES)!; while (k.gates.length < 2) await new Promise((r) => setImmediate(r));
  k.hold(null); k.contacts.set(S, wrong); k.gates[1]!();
  assert.equal((await sent).phase, "unsure"); await k.read(S);
  assert.equal(k.autos.desk.send(c, p, YES), null, "not a second one");
  await k.autos.desk.look(c, LOOK); const a = k.autos.desk.act(S, LOOK)!;
  assert.deepEqual([a.phase === "unsure" && a.fate!.state, k.writes(), k.there.started.length], ["looks_done", ["automations/run"], 1]);
});

test("a yes from before a lost access goes on with nothing once all is as it was, whichever read of the chat's folder it waited on, the last one too", async () => {
  const PLACE = (path: string) => /sessions\/\w+\?tail=1$/.test(path), turn = () => new Promise((r) => setImmediate(r));
  const ready = async () => { const k = await setup(); k.there.waitOn(IDS.shortChat, IDS.longChat, "Split the basket rules"); const wait = val(await k.autos.on(S).waits()).find((w) => w.chatId === IDS.shortChat)!; return { ...k, ask: { do: "wake", wait } as Ask }; };
  const FREE = { confirmed: true, free: true } as const; let reads = 0; const u = await ready(), p = await plan(u, u.ask); u.hold((path) => { if (PLACE(path)) reads++; return false; });
  assert.equal(kind(await u.autos.on(S).commit(p, FREE)), "ok"); const one = u.writes(); assert.deepEqual([one.length, reads > 1], [1, true]);
  for (const how of ["less access", "another machine", "nothing"]) for (let n = how === "nothing" ? reads : 1; n <= reads; n++) {
    const k = await ready(), q = await plan(k, k.ask); let i = 0; k.hold((path) => PLACE(path) && ++i === n);
    const sent = k.autos.on(S).commit(q, FREE); for (let x = 0; x < 200 && !k.gates.length; x++) await turn();
    assert.equal(k.gates.length, 1, `${how}, read ${n}`); assert.deepEqual(k.writes(), []); k.hold(null);
    if (how === "less access") k.world.desktop(S).setLevel("work"); else if (how === "another machine") k.world.impostors.add(S);
    if (how !== "nothing") { await k.read(S); k.autos.saw(S); k.world.desktop(S).setLevel("admin"); k.world.impostors.delete(S); await k.read(S); k.autos.saw(S); assert.equal(k.autos.shut("Studio", S, null), null); }
    k.gates.shift()!(); const got = await sent;
    assert.deepEqual([got.ok, k.writes()], how === "nothing" ? [true, one] : [false, []], `${how}, read ${n}`);
    if (how !== "nothing") { assert.equal(kind(await k.autos.on(S).commit(await plan(k, k.ask), FREE)), "ok", "a new one goes"); assert.deepEqual(k.writes(), one); }
  }
});

test("one id on two desktops stays two, and unpairing one ends what it had on its way", async () => {
  const k = await setup(), a = await plan(k, { do: "pause", seen: await k.seen(LOOK) }), b = await plan(k, { do: "pause", seen: await k.seen(LOOK, L) }, L);
  assert.equal(kind(await k.autos.on(L).commit(a, YES)), "invalid", "one's plan isn't the other's");
  await k.autos.desk.send(k.autos.on(L), b, YES);
  assert.deepEqual([k.there.row(LOOK)!.enabled, k.mocks.get(L)!.row(LOOK)!.enabled, k.autos.desk.acts(S).length], [true, false, 0]);
  const old = k.autos.on(S); k.autos.forget(S);
  assert.notEqual(k.autos.on(S), old); assert.equal(kind(await old.commit(a, YES)), "unreachable"); assert.equal(k.there.row(LOOK)!.enabled, true);
});

test("the app makes them once, over the guarded link, and forgets them with the pairing", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.equal(app.match(/createAutos\(/g)!.length, 1);
  assert.match(app, /createAutos\(\{ link, contact: desktops\.contact,.*mayQueue: pins\.mayQueue, mayRun: pins\.mayRun, blocked: controls\.blocked, starting: controls\.starting, locked: access\.locked \}\)/);
  assert.match(app, /autos\.saw\(id\)/); assert.match(app, /autos\.forget\(x\)/);
});
