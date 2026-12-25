/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/accounts.check.ts
   Accounts (#83), Agent Tools (#81) and Butler roles (#118) beside usage limits (#132), usage (#126) and flows (#131), over the app's own
   guarded link and one storage, joined as App.tsx joins them: what waits for what, and what a lockout takes from all of them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addAutoCompact } from "../../../contract/autoCompact/mock.ts";
import { sameFigures } from "../../../contract/autoCompact/withUsage.ts";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { addFlows } from "../../../contract/flows/mock.ts";
import { addButlerSetup } from "../../../contract/butlerSetup/mock.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../../../contract/limitRecovery/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addNotices } from "../../../contract/notices/mock.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addProviders } from "../../../contract/providers/mock.ts";
import { addTools } from "../../../contract/tools/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import type { SetupResult } from "../../../shared/butlerSetup/index.ts";
import { MAY_ARRIVE_MS as LIMIT_MS, type Act, type LimitResult, type Review } from "../../../shared/limitRecovery/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { HOLDS_KEY, MAY_ARRIVE_MS as HOLD_MS, openHolds, STARTS_KEY, type ProfilesClient } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createProvidersBook, type Plan } from "../../../shared/providers/index.ts";
import { MAY_ARRIVE_MS as TOOLS_MS, type Change } from "../../../shared/tools/index.ts";
import { createUsageBook } from "../../../shared/usage/index.ts";
import { createButlerSetups } from "../butlerSetup/setup.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createLimits } from "../limitRecovery/limits.ts";
import { createAgentTools, lockKey } from "../tools/tools.ts";
import { followAccess, whileLetIn } from "./figures.ts";
import { watchStanding } from "./standing.ts";
import { createWaits, keepArrivals } from "./waits.ts";

const S = IDS.studio, L = IDS.laptop, C = LIMIT_CHATS.asks, YES = { confirmed: true } as const, BOTH = { confirmed: true, account: true } as const;
const WAIT: Act = { do: "wait" }, STAY: Act = { do: "stay" }, NEXT: Act = { do: "next", policy: "wait" };
const mask = (on: boolean): Change => ({ do: "rule", id: "mask_secrets", on });

async function setup() {
  const clock = manualClock(), nowS = clock.now() / 1000, specs = demoDesktops(), studio = specs.find((d) => d.id === S)!;
  studio.chats.push(...limitChats(nowS)); addReceived(studio);
  specs.find((d) => d.id === L)!.chats[0]!.chat.id = C;               // the same id on two desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), places = demoProjects();
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin"); world.desktop(L).experimental = true;
  (places[S]!.cwd ??= {})[C] = "/home/you/work/.worktrees/shop/wt-checkout";
  // In the order of src/dev/mock.tsx.
  addProjects(world, places); addProfiles(world);
  const tools = addTools(world), logins = addProviders(world);
  addAutomations(world, demoAutomations(), clock); addButlerSetup(world); addFlows(world, undefined, clock); addNotices(world, clock);
  const stops = addLimits(world); stopLimitChats(stops, nowS);
  const figures = addUsage(world, { now: clock.now });
  sameFigures(world, figures, addAutoCompact(world));

  const disk = { full: false, /** A key whose record can't be read. */ bad: "", /** The holds as they were stored with a change on its way. */ going: "" }, had = new Map<string, string>(), storage = { getItem: async (k: string) => { if (k === disk.bad) throw new Error("unreadable"); return had.get(k) ?? null; }, setItem: async (k: string, v: string) => { if (disk.full) throw new Error("full"); had.set(k, v); if (k === HOLDS_KEY && /"pending":1/.test(v)) disk.going = v; }, removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  /** The app as App.tsx has it. Twice over the same storage is the app closed and opened again. */
  const start = async () => {
    const placed = withholdReceived(quietLink(world.link)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
    const machines = async () => [S, L], holds = openHolds({ storage, now: clock.now, machines }), starts = openHolds({ storage, now: clock.now, machines, key: STARTS_KEY });
    const controls = createPhoneControls({ app: base, holds, starts, queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now }), { app } = controls;
    const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), { sessions } = desktops;
    const access = followAccess(desktops, { lost(id) { usage.forget(id); limits.shut(id); }, level(id, now) { usage.saw(id, now); limits.saw(id, now); } });
    const arrivals = keepArrivals(holds), waits = createWaits({ held: controls.unsettled, blocked: controls.blocked, act: (id) => providers.act(id), arriving: arrivals.may, answering: (n, c) => limits.at(n).pending(c) });
    const setups = createButlerSetups({ app, link, sessions, files: () => ({ busy: null, doubt: null }), blocked: waits.role, born: (n, chat) => sessions.remember(n, chat) });
    desktops.subscribe(() => { for (const { id } of desktops.data().machines) setups.saw(id, desktops.level(id)); });
    const usage = createUsageBook(whileLetIn(link, (id) => access.locked(id)), clock.now);
    const agentTools = createAgentTools({ link, desktop: (id) => app.desktop(id), storage, now: clock.now }), providers = createProvidersBook(link, clock.now, arrivals);
    watchStanding(desktops, (id, problem) => { agentTools.deny(id, problem); providers.deny(id, problem); setups.deny(id, problem); });
    const limits = createLimits({ link, locked: access.locked, barred: access.barred, folder: pins.mayRun, held: waits.limit, store: storage, now: clock.now });
    await holds.ready; await starts.ready; await desktops.refresh();
    const plan = async (id = S, on = false): Promise<Plan> => { providers.allow(id); await providers.open(id); const p = await providers.prepare(id, { slot: 2, on }); assert.ok(p.ok, JSON.stringify(p)); return p.value; };
    /** As App.tsx `fresh`, as far as it is about these. */
    const unpair = (id: string) => { setups.clear(id); agentTools.clear(id); providers.forget(id); controls.clear(id); limits.forget(id); };
    return { link, desktops, sessions, access, controls, waits, setups, usage, agentTools, providers, limits, plan, unpair };
  };
  /** Every write. `session/settings` with a chat's id alone reads (controls.settings); with a pick beside it, it saves, and counts (controls.choose). */
  const posts = () => world.traffic.filter((r) => r.method === "POST" && !(r.path.endsWith("session/settings") && Object.keys(r.body as object).join() === "session_id")).map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.slice(10)}`);
  return { ...await start(), start, world, clock, tools, logins, stops, figures, had, disk, posts, desk: world.desktop(S) };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const val = <T,>(r: { ok: true; value: T } | { ok: false; problem: unknown }): T => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const told = (r: LimitResult<Review>) => (r.ok ? "ok" : r.problem.kind);
const why = (r: SetupResult<unknown>): string => (r.ok ? "ok" : r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why).join() : r.problem.kind);

test("a login's change without an answer holds Wait, the next limit and a new Butler there; keeping a chat stopped stays free", async () => {
  const k = await setup(), c = k.limits.at(S), p = await k.plan();
  k.world.lose("reply", (r) => r.path.endsWith("/accounts"));
  assert.equal((await k.providers.send(p, BOTH))!.phase, "unsure");
  assert.deepEqual([told(await c.review(C, WAIT)), told(await c.review(C, NEXT))], ["unsafe", "unsafe"]);
  assert.equal(why(await k.setups.at(S).reviewNew("/shop")), "phone");
  assert.deepEqual([k.waits.limit(L, C), k.waits.role(L), k.waits.role(S, C, "chat")], [null, null, null], "nothing of Laptop, whose chat has the same id, nor the way back from a Butler");
  const stay = val(await c.review(C, STAY));
  assert.equal(stay.moving, true, "and its review says that it doesn't undo that change");
  assert.equal((await c.apply(stay, YES)).state, "done");
  assert.deepEqual([k.stops.get(S)!.taken.length, k.stops.get(L)!.taken.length], [1, 0]);
  k.providers.settle(S);
  assert.equal(told(await c.review(C, NEXT)), "unsafe", "settled here, it can still arrive there");
  k.clock.step(HOLD_MS);
  assert.equal(told(await c.review(C, NEXT)), "ok");
  assert.equal(why(await k.setups.at(S).reviewNew("/shop")), "ok");
  assert.equal(k.posts().filter((x) => x === "S accounts").length, 1, "the change isn't sent again");
  assert.deepEqual(k.logins.get(L)!.changes, []);
  assert.ok(!k.world.traffic.some((r) => r.method === "GET" && /api\/accounts/.test(r.path)));
  assert.equal(k.figures.get(S)!.providerReads.length, 0, "no provider was asked");
});

test("a login change that begins under a review of Wait or of a new Butler stops that yes", async () => {
  const k = await setup(), c = k.limits.at(S), wait = val(await c.review(C, WAIT)), made = val(await k.setups.at(S).reviewNew("/shop")), p = await k.plan();
  k.world.lose("request", (r) => r.path.endsWith("/accounts"));
  await k.providers.send(p, BOTH);
  assert.equal((await c.apply(wait, YES)).state, "stale");
  assert.equal(why(await k.setups.create(made)), "phone");
  assert.deepEqual(k.posts(), ["S accounts"]);
});

test("a chat that waits for its reset becomes no Butler, nor one whose answer may still arrive; then it can", async () => {
  const k = await setup(), c = k.limits.at(S), role = () => k.setups.at(S).reviewRole(C, "butler");
  assert.equal(why(await role()), "busy");
  k.world.lose("reply", (r) => r.path.endsWith("/notices"));
  await c.apply(val(await c.review(C, STAY)), YES);
  assert.ok(c.pending(C));
  assert.equal(why(await role()), "phone");
  assert.equal(k.waits.role(S, C, "chat"), null);
  k.clock.step(LIMIT_MS);
  assert.equal((val(await k.setups.change(val(await role())))).state, "done");
  assert.deepEqual(k.posts(), ["S notices", "S butler/elevate"]);
});

test("shut out, then silence: every part drops its review, nothing is asked by itself, and Laptop keeps its own", async () => {
  for (const [kind, end, undo] of [
    ["wrong_machine", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S)],
    ["access", (k) => k.desk.setLevel("work"), (k) => k.desk.setLevel("admin")],
  ] as [string, (k: Kit) => void, (k: Kit) => void][]) {
    const k = await setup(), c = k.limits.at(S);
    await k.plan(L);
    const p = await k.plan(), stay = val(await c.review(C, STAY)), made = val(await k.setups.at(S).reviewNew("/shop")), rule = val(await k.agentTools.at(S).review({ level: "machine" }, mask(true)));
    end(k); await k.desktops.refresh();
    for (const w of ["lan", "tailscale", "cloudflare"] as const) k.world.down.add(w);
    await k.desktops.refresh();
    // What the entries in the Session, Usage and Butler tabs go by.
    assert.ok(k.access.barred(S), `${kind}: silence doesn't give the access back`);
    k.world.down.clear(); undo(k);
    const n = k.world.traffic.length;
    await k.desktops.refresh();
    assert.ok(!k.world.traffic.slice(n).some((r) => /council|accounts|butler\?session|rules|automations|usage/.test(r.path)), `${kind}: given back, nothing is asked by itself`);
    assert.deepEqual([k.providers.get(S).board, k.providers.get(S).allowed, k.providers.send(p, BOTH)], [null, false, null]);
    const late = await c.apply(stay, YES);
    assert.ok(late.state === "refused" && late.problem.kind === "left");
    assert.equal(why(await k.setups.create(made)), "stale");
    assert.equal((await k.agentTools.at(S).apply(rule, YES)).state, "refused");
    assert.deepEqual(k.posts(), []);
    assert.ok(k.providers.get(L).board && k.providers.get(L).allowed);
  }
});

test("the times are each their own: tools wait out theirs through a lockout, whatever a limit's answer does meanwhile", async () => {
  const k = await setup(), t0 = k.clock.now(), tools = k.agentTools.at(S), c = k.limits.at(S), place = { level: "machine" } as const;
  k.world.lose("request", (r) => r.method === "POST" && r.path.includes("rules"));
  assert.equal((await tools.apply(val(await tools.review(place, mask(true))), YES)).state, "unsure");
  k.agentTools.deny(S, { kind: "access", message: "less" });
  k.clock.step(60_000);
  assert.equal((await c.apply(val(await c.review(C, STAY)), YES)).state, "done", "a tools change holds no answer to a limit");
  assert.equal(k.had.get(lockKey(S)), String(t0 + TOOLS_MS), "and that answer doesn't shorten the wait");
  const other = await tools.review(place, { do: "rule", id: "test_before_done", on: true });
  assert.ok(!other.ok && other.problem.kind === "waiting", "after a lockout every setting there waits");
  k.world.lose("reply", (r) => r.path.endsWith("/policy"));
  await c.apply(val(await c.review(C, NEXT)), YES);
  assert.equal(c.pending(C)?.until, t0 + 60_000 + LIMIT_MS);
  k.agentTools.clear(S);
  k.clock.step(TOOLS_MS - 60_001);
  assert.equal(told(await c.review(C, NEXT)), "pending");
  assert.ok(!(await k.agentTools.at(S).review(place, mask(false))).ok);
  k.clock.step(1);
  assert.ok((await k.agentTools.at(S).review(place, mask(false))).ok, "no longer than its own time");
  assert.equal(told(await c.review(C, NEXT)), "pending", "the limit's began later");
});

test("a new Butler takes no words typed elsewhere, and a teammate's chat is made none", async () => {
  const k = await setup(), s = await k.sessions.session(S, C);
  s.setDraft("Pick the late ones too");
  const made = val(await k.setups.create(val(await k.setups.at(S).reviewNew("/shop"))));
  assert.ok(made.state === "made" && made.made.nodeId === S);
  assert.equal(s.getSnapshot().draft.text, "Pick the late ones too");
  assert.match(why(await k.setups.at(S).reviewRole(TEAM_CHAT, "butler")), /teammate/);
  assert.deepEqual(k.posts(), ["S sessions"], "no turn, no queue");
});

test("the automations' own answer stays whole behind the Butler part's", async () => {
  const k = await setup(), got = await k.link.request({ nodeId: S, method: "GET", path: "/node/api/automations" }), b = got.body as Record<string, unknown>;
  assert.equal(got.status, 200);
  for (const key of ["automations", "projects", "modes", "kinds", "models"]) assert.ok(Array.isArray(b[key]), key);
  assert.equal(typeof b.now, "number");
});

test("a login change that may still arrive holds through a restart, no longer than it can, and no other desktop's", async () => {
  for (const lost of ["request", "closed"] as const) {
    const k = await setup(), p = await k.plan();
    if (lost === "request") { k.world.lose("request", (r) => r.path.endsWith("/accounts")); assert.equal((await k.providers.send(p, BOTH))!.phase, "unsure"); }
    // Closed while it was on its way: that run never learned of an end, and it hasn't arrived yet.
    else { await k.providers.send(p, BOTH); k.had.set(HOLDS_KEY, k.disk.going); k.logins.get(S)!.login(2).off = false; }
    assert.ok(k.disk.going && !/claude|slot|work/.test(k.had.get(HOLDS_KEY)!), "neither the login nor its name is stored");
    const a = await k.start(), c = a.limits.at(S), sent = k.posts().length;
    a.providers.allow(S); await a.providers.open(S);
    const again = await a.providers.prepare(S, { slot: 2, on: false });
    assert.ok(!again.ok && again.problem.kind === "conflict", lost);
    assert.deepEqual([told(await c.review(C, WAIT)), told(await c.review(C, NEXT)), told(await c.review(C, STAY))], ["unsafe", "unsafe", "ok"]);
    assert.equal(why(await a.setups.at(S).reviewNew("/shop")), "phone");
    assert.deepEqual([a.controls.blocked(S), a.controls.blocked(S, C), a.waits.limit(L, C), a.waits.role(L)], [null, null, null, null], "no chat's messages, and nothing of Laptop");
    await a.plan(L);
    k.logins.get(S)!.login(2).off = true;                              // now it arrives
    k.clock.step(HOLD_MS - 1);
    assert.equal(told(await c.review(C, NEXT)), "unsafe");
    k.clock.step(1);
    assert.deepEqual([told(await c.review(C, WAIT)), why(await a.setups.at(S).reviewNew("/shop"))], ["ok", "ok"]);
    const old = await a.providers.prepare(S, { slot: 2, on: false });
    assert.ok(!old.ok && old.problem.kind === "changed", "read anew, it shows what arrived");
    assert.equal((await a.plan(S, true)).change.on, true);
    assert.equal(k.posts().length, sent, "nothing was sent again");
  }
});

test("shut out it still waits, unpaired it doesn't, and what can't be stored isn't sent", async () => {
  const k = await setup(), p = await k.plan();
  k.world.lose("request", (r) => r.path.endsWith("/accounts")); await k.providers.send(p, BOTH);
  k.desk.setLevel("work"); await k.desktops.refresh(); k.desk.setLevel("admin"); await k.desktops.refresh();
  k.providers.settle(S);
  assert.ok(k.waits.limit(S, C), "a lower access for a while ends no signature");
  k.unpair(S);
  assert.equal(k.waits.limit(S, C), null, "a new pairing has a secret of its own");
  const m = await setup(), q = await m.plan();
  m.disk.full = true;
  const got = await m.providers.send(q, BOTH);
  assert.ok(got?.phase === "failed" && got.problem.kind === "invalid");
  assert.deepEqual([m.posts(), m.logins.get(S)!.changes], [[], []]);
  m.disk.full = false; m.providers.settle(S);
  assert.equal((await m.providers.send(await m.plan(), BOTH))!.phase, "done");
  assert.equal(m.waits.limit(S, C), null, "answered, it holds nothing");
});

test("a lost flow start and a login's change each hold what rests on them, and neither lets go of the other's", async () => {
  const k = await setup(), c = k.limits.at(S), p = await k.plan(), made = val(await k.setups.at(S).reviewNew("/shop"));
  k.world.lose("request", (r) => r.path.endsWith("/run"));
  assert.equal((await k.controls.begin(S, { chatId: C, project: "/shop", prompt: "Sort them", key: "start-0001" })).ok, false);
  assert.deepEqual([told(await c.review(C, WAIT)), told(await c.review(C, STAY))], ["unsafe", "ok"]);
  assert.ok(k.waits.role(S, C, "butler"), "nor does that chat become a Butler meanwhile");
  assert.deepEqual([k.waits.limit(L, C), k.waits.role(L, C, "butler"), k.controls.blocked(L, C)], [null, null, null], "the same id at Laptop is another chat");
  assert.equal(why(await k.setups.create(made)), "ok", "a new Butler rests on no other chat's start");
  k.clock.step(HOLD_MS - 1);
  k.world.lose("reply", (r) => r.path.endsWith("/accounts"));
  assert.equal((await k.providers.send(p, BOTH))!.phase, "unsure");
  k.providers.settle(S); k.clock.step(1);
  assert.equal(k.controls.startSeen(S, C), true);
  assert.equal(k.controls.blocked(S, C), null, "a login's change holds no messages");
  assert.equal(told(await c.review(C, WAIT)), "unsafe", "the look at the start says nothing of the login");
  k.clock.step(HOLD_MS);
  assert.equal(told(await c.review(C, WAIT)), "ok");
  assert.deepEqual(k.posts().filter((x) => /run$|accounts/.test(x)), ["S run", "S accounts"], "each went once");
});

test("a chat's review and the list of accounts share a route's first word, and each arrives as its own part reads it", async () => {
  const k = await setup(), get = async (path: string) => (await k.link.request({ nodeId: S, method: "GET", path })).body as Record<string, unknown>;
  const review = await get(`/node/api/council/${IDS.editorChat}?full=1`), list = await get("/node/api/council/settings");
  assert.deepEqual([review.status, Array.isArray(review.rounds), Array.isArray(review.to_fix)], ["stopped", true, true]);
  assert.deepEqual(Object.keys(list).sort(), ["accounts", "reviewers"]);
  for (const odd of ["/node/api/council/settings?full=1", "/node/api/council/%73ettings", "/node/api/council/./settings", "/node/api/council//settings"]) assert.ok(!("bar" in await get(odd)), odd);
});

test("with the stored holds unreadable, a login's change that may still arrive isn't overtaken by another one, a Wait, a new Butler or a profile's edit", async () => {
  for (const how of ["error", "garbled"] as const) {
    const k = await setup(), p = await k.plan();
    k.world.lose("request", (r) => r.path.endsWith("/accounts")); await k.providers.send(p, BOTH);
    if (how === "error") k.disk.bad = HOLDS_KEY; else k.had.set(HOLDS_KEY, "{");
    const stored = k.had.get(HOLDS_KEY), sent = k.posts().length, a = await k.start(), c = a.limits.at(S);
    const edit = async () => (await a.controls.holding({ nodeId: S, apply: async () => ({ state: "stale" }) } as unknown as ProfilesClient).apply({ change: { do: "edit" } } as Parameters<ProfilesClient["apply"]>[0], YES)).state;
    a.providers.allow(S); await a.providers.open(S);
    const again = async () => { const r = await a.providers.prepare(S, { slot: 2, on: false }); return r.ok ? "ok" : r.problem.kind; };
    for (const left of [HOLD_MS - 1, 0]) {
      assert.deepEqual([await again(), told(await c.review(C, WAIT)), why(await a.setups.at(S).reviewNew("/shop")), await edit()], ["conflict", "unsafe", "phone", "refused"], how);
      assert.equal(told(await c.review(C, STAY)), "ok", "keeping it stopped stays free");
      assert.equal(k.had.get(HOLDS_KEY), stored, "nothing was written over it");
      k.clock.step(left || 1);
    }
    assert.deepEqual([await again(), why(await a.setups.at(S).reviewNew("/shop"))], ["ok", "ok"], how);
    assert.equal(told(await c.review(C, WAIT)), "unsafe", "the chat itself still waits for a look");
    assert.equal(k.posts().length, sent, "nothing was sent by itself");
  }
});

const say = async (a: Pick<Kit, "controls">, id: string) => {
  const d = a.controls.app.desktop(id), all = await d.chats(); assert.ok(all.ok);
  return d.send({ chatId: C, project: all.value.sessions.find((c) => c.id === C)!.project, prompt: "And the late ones", key: `words-${id.slice(0, 8)}` });
};

test("messages go while a known login change may still arrive, there and at another desktop; a bad start of one desktop holds that one only", async () => {
  const k = await setup(), p = await k.plan();
  k.world.lose("request", (r) => r.path.endsWith("/accounts")); assert.equal((await k.providers.send(p, BOTH))!.phase, "unsure");
  assert.ok(k.waits.limit(S, C)); assert.equal(k.waits.limit(L, C), null);
  for (const id of [S, L]) { const got = await say(k, id); assert.ok(got.ok, JSON.stringify(got)); }
  assert.deepEqual(k.posts(), ["S accounts", "S run", "L run"]);
  const m = await setup(); m.had.set(STARTS_KEY, JSON.stringify({ [`${S}/${C}`]: 7 }));
  const a = await m.start();
  assert.equal((await say(a, S)).ok, false); assert.equal(a.controls.startSaid(L, C), null); assert.ok((await say(a, L)).ok);
  assert.deepEqual(m.posts(), ["L run"]);
});

test("with the stored starts unreadable, an old chat waits and is then looked at, and one made now takes messages", async () => {
  const k = await setup(); k.had.set(STARTS_KEY, "[]");
  const a = await k.start();
  const said = (x: string | null, ...of: RegExp[]) => { assert.ok(x); assert.doesNotMatch(x, /was started here and no answer came|is being started/, "it isn't known that one was"); for (const r of [/can't read its note/, ...of]) assert.match(x, r); };
  said(a.controls.blocked(S, C), /doesn't know whether/, /may still arrive\. Wait 4 minutes, then look/); said(a.controls.startSaid(S, C), /messages wait a few minutes/, /stop a turn meanwhile/);
  const got = await a.controls.app.desktop(S).createChat({ project: "/shop" }); assert.ok(got.ok);
  assert.equal(a.controls.blocked(S, got.value.id), null);
  assert.equal(a.controls.startSeen(S, C), false);
  k.clock.step(HOLD_MS);
  said(a.controls.blocked(S, C), /Look at this chat for one, then say/); said(a.controls.startSaid(S, C), /Nothing is sent again\. Look at the chat's latest messages/);
  assert.equal((await say(a, S)).ok, false, "time alone lets nothing go"); assert.equal(a.controls.startSeen(S, C), true); assert.equal(a.controls.blocked(S, C), null);
  assert.ok(a.controls.blocked(L, C), "Laptop's chat of the same id waits for a look of its own");
});
