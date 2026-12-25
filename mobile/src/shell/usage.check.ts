/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/usage.check.ts
   A desktop's figures over the app's own link: whose they are, when they go, and that nothing but a tap makes a desktop
   ask its providers. And the point at which a chat compacts, changed beside them and shown by them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addAutoCompact } from "../../../contract/autoCompact/mock.ts";
import { sameFigures } from "../../../contract/autoCompact/withUsage.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import { WHY, type CompactResult, type Point } from "../../../shared/autoCompact/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { createProfilesClient } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { contextWords, createUsageBook } from "../../../shared/usage/index.ts";
import { createAutoCompact } from "../autoCompact/autoCompact.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { figuresShut, followAccess, whileLetIn } from "./figures.ts";

const YES = { confirmed: true } as const, isPoint = (r: { path: string }) => r.path.endsWith("/autocompact");
const val = <T,>(r: CompactResult<T>): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };
const said = (r: CompactResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const S = IDS.studio, L = IDS.laptop, CHAT = IDS.shortChat, SURE = { asked: true } as const;
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), specs = demoDesktops(), studio = specs.find((d) => d.id === S)!, twin = specs.find((d) => d.id === L)!.chats[0]!;
  addReceived(studio);
  twin.chat.id = CHAT;               // the same id on two desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  const projects = addProjects(world, demoProjects()), profiles = addProfiles(world), usage = addUsage(world, { now: clock.now }), points = addAutoCompact(world);
  sameFigures(world, usage, points);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  /** All that was put on the wire, answered or not. */
  const sent: string[] = [];
  /** Holds answers back until they are let go. */
  let gate: { path: string; open: Promise<void> } | null = null;
  const wire: NodeLink = { ...world.link, async request(r) { sent.push(`${r.method} ${r.path.replace("/node/api/", "").replace(CHAT, "CHAT")}`); const got = await world.link.request(r); if (gate && r.path.includes(gate.path)) await gate.open; return got; } };
  const hold = (path: string) => { let go = () => {}; gate = { path, open: new Promise((ok) => { go = () => { gate = null; ok(); }; }) }; return go; };
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link);
  const controls = createPhoneControls({ app: createMystical({ link, pairing: world.pairing }), queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now }), { app } = controls;
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), book = createUsageBook(whileLetIn(link, (id) => access.locked(id)), clock.now);
  // As App.tsx has it.
  const access = followAccess(desktops, { lost(id) { book.forget(id); compact.leave(id); }, level(id, now) { book.saw(id, now); if (now !== "admin") compact.leave(id); } });
  const compact = createAutoCompact({ link: whileLetIn(link, access.barred), blocked: controls.blocked });
  await desktops.refresh();
  const asked = (what: string) => world.traffic.filter((r) => r.path.includes(what)).length, machine = (id = S) => desktops.data().machines.find((m) => m.id === id)!;
  const look = (id = S, project = "/notes") => book.refresh(id, { id: CHAT, project }, "this");
  const shut = (id = S) => figuresShut(machine(id).name, access.locked(id), { access: "drive", received: null });
  return { clock, world, projects, profiles, usage, points, compact, writes: () => world.traffic.filter(isPoint).map((r) => (r.body as { autocompact: unknown }).autocompact), had, hold, link, controls, desktops, access, sent, book, asked, machine, look, shut };
}

test("the guarded link lets every figure through, and only a tap reaches the providers", async () => {
  const k = await setup();
  await k.look(); await k.look(); await k.desktops.refresh();
  const u = k.book.get(S);
  assert.deepEqual([u.problem, u.level, u.context.value!.chat!.point, u.spent.value!.from, !!u.week.value, k.shut()], [null, "admin", 150_000, "turns", true, null]);
  assert.equal(k.asked("provider-usage"), 0);
  await k.book.readLimits(S, SURE);
  assert.deepEqual([k.asked("provider-usage"), k.book.get(S).limits.value!.accounts.length], [1, 4]);
  assert.ok(![...k.had.values()].some((v) => v.includes("you@example.com")), "nothing of it is kept on the phone");
});

test("what the lists learn takes the figures away, also those still on their way, and says why", async () => {
  const ways: [string, (k: Awaited<ReturnType<typeof setup>>) => unknown, RegExp][] = [
    ["another machine", (k) => k.world.impostors.add(S), /^Another machine answers at its address\. Nothing of Studio's usage is shown\.$/],
    ["removed there", (k) => k.world.desktop(S).removeDevice(), /doesn't let this phone in now/],
  ];
  for (const [name, change, words] of ways) {
    const k = await setup();
    await k.look(); await k.book.readLimits(S, SURE); await k.look(L, "/shop");
    const laptop = k.book.get(L), go = k.hold("api/report"), late = k.look();
    await breathe();
    change(k);
    await k.desktops.refresh();
    go(); await late;
    const u = k.book.get(S);
    assert.deepEqual([u.level, u.context.value, u.spent.value, u.week.value, u.limits.value], [null, null, null, null, null], name);
    assert.match(k.shut()!, words, name);
    assert.deepEqual([k.book.get(L).week.value, k.shut(L)], [laptop.week.value, null], "the other desktop's stay");
  }
  // Lowered: what the level covered goes without the tab asking for anything.
  const k = await setup();
  await k.look(); await k.book.readLimits(S, SURE);
  const before = k.asked("api/report");
  k.world.desktop(S).setLevel("work"); await k.desktops.refresh();
  assert.deepEqual([k.book.get(S).level, k.book.get(S).week.value, k.book.get(S).limits.value, k.asked("api/report")], ["work", null, null, before]);
  assert.ok(k.book.get(S).context.value);
  k.world.desktop(S).setLevel("run"); await k.desktops.refresh();
  assert.equal(k.book.get(S).context.value, null);
  // Silence takes nothing.
  const q = await setup();
  await q.look(); q.world.down.add("lan"); await q.desktops.refresh(); await q.look();
  assert.deepEqual([q.shut(), q.machine().state, q.book.get(S).week.fresh, !!q.book.get(S).week.value], [null, "offline", false, true]);
});

test("a machine that is right again starts with nothing from before", async () => {
  const k = await setup();
  await k.look(); await k.book.readLimits(S, SURE);
  k.world.impostors.add(S); await k.desktops.refresh();
  k.world.impostors.delete(S); await k.desktops.refresh();
  assert.deepEqual([k.shut(), k.book.get(S).level, k.book.get(S).week.value], [null, "admin", null]);
  await k.look();
  assert.ok(k.book.get(S).week.value);
  assert.deepEqual([k.book.get(S).limits.value, k.asked("provider-usage")], [null, 1], "the limits wait for another tap");
});

test("the same chat id on two desktops has two sets of figures", async () => {
  const k = await setup();
  await Promise.all([k.look(), k.look(L, "/shop")]);
  assert.equal(k.book.get(S).context.value!.chat!.point, 150_000);
  assert.equal(k.book.get(L).context.value!.chat!.point, null);
  assert.notEqual(k.book.get(S).week.value!.turns, k.book.get(L).week.value!.turns);
});

test("beside a teammate's chat there is nothing, and its figures don't cross the link", async () => {
  const k = await setup();
  for (const n of [null, { access: "unknown", received: null }, { access: "none", received: null }, { access: "received", received: "team" }, { access: "read", received: "unplaced" }] as Parameters<typeof figuresShut>[2][]) assert.ok(figuresShut("Studio", null, n), JSON.stringify(n));
  for (const access of ["drive", "read", "mirror"] as const) assert.equal(figuresShut("Studio", null, { access, received: null }), null);
  for (const id of [TEAM_CHAT, DEVICE_RUN]) { await k.book.refresh(S, { id, project: "" }, "this"); assert.equal(k.book.get(S).spent.value, null, id); }
  assert.equal(k.asked("/meter") + k.asked("/breakdown"), 0);
});

// ── Where the chat compacts ──────────────────────────────────────────────────

test("a point saved from the Session tab is what Usage shows when it is opened again: a number, Auto, nothing set", async () => {
  const k = await setup(), c = k.compact.at(S);
  await k.look();
  const set = async (to: Point) => { val(await c.confirm(val(await c.review(CHAT, to)), YES)); await k.look(); const chat = k.book.get(S).context.value!.chat!; return { chat, words: contextWords(chat, "Studio") }; };
  const far = await set(500_000);
  assert.deepEqual([far.chat.compacts, far.chat.point, far.words.value, far.words.tone], ["set", 500_000, "About 26%", "ok"]);
  assert.match(far.words.lines[0]!, /set to compact at 500,000 tokens/);
  for (const [to, compacts, words] of [["auto", "auto", /on Auto: Claude decides/], [null, "unset", /No compact point is set/]] as const) {
    const { chat, words: w } = await set(to);
    assert.deepEqual([chat.compacts, chat.point, chat.of, w.tone], [compacts, null, 1_000_000, "ok"]);
    assert.match(w.lines.join(". "), words);
    assert.match(w.lines.join(". "), /display scale/);
  }
  const near = await set(150_000);
  assert.deepEqual([near.words.value, near.words.tone], ["About 87%", "bad"]);
  assert.deepEqual(k.writes(), ["500000", "auto", null, "150000"]);
  assert.equal(k.asked("provider-usage") + k.world.traffic.filter((r) => r.method === "POST" && /\/api\/run\b/.test(r.path)).length, 0, "no provider asked, no turn started");
});

test("a chat that went to another agent keeps an old number that neither calls its point, and it can't be changed", async () => {
  const k = await setup(), c = k.compact.at(S), review = val(await c.review(CHAT, 500_000));
  Object.assign(k.world.desktop(S)["chats"].get(CHAT)!.chat, { profile_id: "p_codex" });
  assert.equal(said(await c.confirm(review, YES)), "held");
  await k.look();
  const chat = k.book.get(S).context.value!.chat!, w = contextWords(chat, "Studio"), seen = val(await c.see(CHAT));
  assert.deepEqual([chat.agent, chat.compacts, chat.point, chat.of, w.part, w.tone], ["codex", "agent", 150_000, null, null, "ok"]);
  assert.ok(seen.state === "closed" && seen.why === WHY.agent);
  assert.deepEqual(k.writes(), []);
});

test("another login or profile after the review, and a change from this phone that isn't settled: nothing is sent", async () => {
  for (const profile_id of ["p_careful", "p_second"]) {
    const k = await setup(), c = k.compact.at(S);
    k.world.desktop(S).spec.profiles!.push({ ...k.world.desktop(S).spec.profiles![0]!, id: "p_second", account: "2" });
    const review = val(await c.review(CHAT, 500_000));
    assert.equal(review.chat.login, 1);
    Object.assign(k.world.desktop(S)["chats"].get(CHAT)!.chat, { profile_id });
    assert.equal(said(await c.confirm(review, YES)), "changed", profile_id);
    assert.deepEqual(k.writes(), []);
    const again = await c.review(CHAT, 500_000);
    assert.equal(val(again).chat.login, profile_id === "p_second" ? 2 : 1);
  }
  // The app's own hold, before the review, and between a review and its yes.
  const k = await setup(), c = k.compact.at(S), review = val(await c.review(CHAT, 500_000));
  k.world.desktop(S).spec.profiles!.push({ ...k.world.desktop(S).spec.profiles![0]!, id: "p_second", account: "2" });
  // As App.tsx makes it: on the app before the controls, which refuse another login outside this review.
  const whole = createMystical({ link: k.link, pairing: k.world.pairing }).desktop(S);
  await whole.connect(); await k.controls.app.desktop(S).connect();
  const client = createProfilesClient(k.link, whole), plan = await client.reviewMove(CHAT, "p_second");
  assert.ok(plan.ok, plan.ok ? "" : plan.problem.message);
  let go = () => {};
  const moving = k.controls.holding({ ...client, move: async (...a: Parameters<typeof client.move>) => { await new Promise<void>((ok) => { go = ok; }); return client.move(...a); } }).move(plan.value, "whole", YES);
  await breathe();
  assert.ok(k.controls.blocked(S, CHAT), "a change on its way holds the chat");
  const before = k.world.traffic.length;
  for (const r of [await c.confirm(review, YES), await c.review(CHAT, "auto")]) assert.ok(!r.ok && r.problem.message === WHY.hold);
  assert.equal(k.world.traffic.length, before, "not even asked");
  go();
  const moved = await moving;
  assert.equal(moved.state, "done", JSON.stringify(moved));
  assert.notEqual(said(await c.confirm(review, YES)), "ok", "the yes from before doesn't come back");
  assert.deepEqual(k.writes(), []);
});

test("a lost answer is sent once, and both show what the desktop has", async () => {
  const k = await setup(), c = k.compact.at(S), review = val(await c.review(CHAT, 500_000));
  k.world.lose("reply", isPoint);
  const [first, second] = await Promise.all([c.confirm(review, YES), c.confirm(review, YES)]);
  assert.deepEqual([said(first), said(second)].sort(), ["changed", "uncertain"]);
  await k.look(); await k.desktops.refresh(); await breathe();
  assert.equal(k.book.get(S).context.value!.chat!.point, 500_000);
  assert.ok(c.pending(CHAT), "Usage's look isn't the page's");
  await c.see(CHAT);
  assert.equal(c.pending(CHAT), null);
  assert.deepEqual(k.writes(), ["500000"]);
});

test("removed, lowered, another machine, unpaired: an open review sends nothing, and the twin on Laptop is never touched", async () => {
  const ways: [string, (k: Awaited<ReturnType<typeof setup>>) => unknown, string][] = [
    ["lowered", (k) => k.world.desktop(S).setLevel("work"), "access"], ["removed", (k) => k.world.desktop(S).removeDevice(), "refused"],
    ["another machine", (k) => k.world.impostors.add(S), "wrong_machine"], ["unpaired", (k) => k.compact.clear(S), "not_paired"],
  ];
  for (const [name, change, want] of ways) {
    const k = await setup(), c = k.compact.at(S), review = val(await c.review(CHAT, 500_000));
    change(k);
    assert.equal(said(await c.confirm(review, YES)), want, name);
    assert.equal((await c.see(CHAT)).ok, false, name);
    assert.deepEqual(k.writes(), [], name);
    assert.equal(k.points.get(L)!.points.has(CHAT), false);
    assert.equal(said(await k.compact.at(L).see(CHAT)), "ok", "the other desktop goes on");
  }
  // A teammate's chat: said without its words, also when a page asks for it.
  const k = await setup();
  for (const id of [TEAM_CHAT, DEVICE_RUN]) { const s = await k.compact.at(S).see(id); assert.ok(!s.ok || (s.value.state === "closed" && !/INVENTED|kiln/i.test(JSON.stringify(s)))); assert.equal((await k.compact.at(S).review(id, "auto")).ok, false); }
});

test("shut out or lowered: nothing goes on the wire by itself, silence doesn't open it, and what was open stays void once it is back", async () => {
  for (const how of ["lowered", "removed", "impostor", "offline"] as const) {
    const k = await setup(), c = k.compact.at(S), lost = how !== "offline", desk = k.world.desktop(S), INFO = "GET /node/info", BRIEF = "GET session/brief?session=CHAT";
    await k.look(); await k.book.readLimits(S, SURE);
    const review = val(await c.review(CHAT, 500_000));
    // A look and a yes on their way when the lists hear of it.
    const second = val(await c.review(CHAT, "auto")), go = k.hold("session/brief"), late = [c.see(CHAT), c.confirm(second, YES)];
    await breathe();
    if (how === "lowered") desk.setLevel("work"); else if (how === "removed") desk.removeDevice(); else if (how === "impostor") k.world.impostors.add(S); else k.world.down.add("lan");
    await k.desktops.refresh();
    const step = async () => { k.sent.length = 0; const got = [await c.see(CHAT), await c.review(CHAT, "auto")]; if (how !== "lowered") await Promise.all([k.look(), k.book.readLimits(S, SURE)]); return { ok: got.some((x) => x.ok), sent: [...k.sent] }; };
    assert.equal(!!k.access.barred(S), lost, how);
    if (lost) {
      assert.deepEqual(await step(), { ok: false, sent: [] }, how);
      go();
      for (const x of await Promise.all(late)) assert.equal(x.ok, false, "a late answer counts for nothing");
      k.world.down.add("lan"); await k.desktops.refresh();
      assert.deepEqual([!!k.access.barred(S), !!k.shut(), await step()], [true, how !== "lowered", { ok: false, sent: [] }], `${how}, then silent`);
      k.world.down.delete("lan"); await k.desktops.refresh();
      assert.deepEqual([!!k.access.barred(S), await step()], [true, { ok: false, sent: [] }], `${how}, answers again`);
    } else { go(); await Promise.all(late); assert.deepEqual([k.shut(), !!k.book.get(S).week.value], [null, true], "silence alone shuts nothing"); k.world.down.delete("lan"); }
    // Let in again.
    k.world.impostors.delete(S);
    if (how === "lowered") desk.setLevel("admin");
    if (how === "removed") k.world.pairNow(S, DEMO_PAIRING.studio.grant);
    await k.desktops.refresh(); k.sent.length = 0; await breathe();
    assert.deepEqual([k.access.barred(S), k.sent], [null, []], `${how}: back, and nothing is asked before a person does`);
    if (lost) { assert.equal(said(await c.confirm(review, YES)), "changed"); assert.deepEqual(k.sent, [], "a yes from before isn't even looked at"); }
    assert.equal((await c.see(CHAT)).ok, true); assert.deepEqual(k.sent, [INFO, BRIEF], "a tap");
    assert.deepEqual([k.writes(), k.asked("provider-usage")], [[], 1], how);
  }
});

test("a lost write over a lockout stays in doubt, isn't sent again and is settled by a look; unpairing forgets it", async () => {
  for (const arrived of [true, false]) for (const how of ["lowered", "impostor"]) {
    const k = await setup(), c = k.compact.at(S), review = val(await c.review(CHAT, 500_000));
    k.world.lose(arrived ? "reply" : "request", isPoint);
    assert.equal(said(await c.confirm(review, YES)), "uncertain");
    const posts = () => k.sent.filter((x) => x.startsWith("POST") && x.endsWith("/autocompact")).length;
    if (how === "lowered") k.world.desktop(S).setLevel("work"); else k.world.impostors.add(S);
    await k.desktops.refresh(); await c.see(CHAT);
    k.world.down.add("lan"); await k.desktops.refresh(); k.world.down.delete("lan");
    k.world.desktop(S).setLevel("admin"); k.world.impostors.delete(S); await k.desktops.refresh();
    assert.deepEqual([c.pending(CHAT)?.to, c.pending(CHAT)?.looked, posts()], [500_000, false, 1]);
    const seen = val(await c.see(CHAT));
    assert.deepEqual([seen.state === "open" && seen.point, !!c.pending(CHAT), posts()], [arrived ? 500_000 : 150_000, !arrived, 1]);
    k.compact.clear(S);
    assert.deepEqual([k.compact.at(S).pending(CHAT), said(await c.see(CHAT)), posts()], [null, "not_paired", 1]);
  }
});
