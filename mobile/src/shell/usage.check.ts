/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/usage.check.ts
   A desktop's figures over the app's own link: whose they are, when they go, and that nothing but a tap makes a desktop
   ask its providers. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, DEVICE_RUN, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createUsageBook } from "../../../shared/usage/index.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { figuresShut, followAccess } from "./figures.ts";

const S = IDS.studio, L = IDS.laptop, CHAT = IDS.shortChat, SURE = { asked: true } as const;
const breathe = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), specs = demoDesktops(), studio = specs.find((d) => d.id === S)!, twin = specs.find((d) => d.id === L)!.chats[0]!;
  addReceived(studio);
  twin.chat.id = CHAT;               // the same id on two desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  const projects = addProjects(world, demoProjects()), profiles = addProfiles(world), usage = addUsage(world, { now: clock.now });
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  /** Holds answers back until they are let go. */
  let gate: { path: string; open: Promise<void> } | null = null;
  const wire: NodeLink = { ...world.link, async request(r) { const got = await world.link.request(r); if (gate && r.path.includes(gate.path)) await gate.open; return got; } };
  const hold = (path: string) => { let go = () => {}; gate = { path, open: new Promise((ok) => { go = () => { gate = null; ok(); }; }) }; return go; };
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link);
  const controls = createPhoneControls({ app: createMystical({ link, pairing: world.pairing }), queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now }), { app } = controls;
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), book = createUsageBook(link, clock.now);
  followAccess(book, desktops);
  await desktops.refresh();
  const asked = (what: string) => world.traffic.filter((r) => r.path.includes(what)).length, machine = (id = S) => desktops.data().machines.find((m) => m.id === id)!;
  const look = (id = S, project = "/notes") => book.refresh(id, { id: CHAT, project }, "this");
  const shut = (id = S) => figuresShut(machine(id), desktops.contact(id), { access: "drive", received: null });
  return { clock, world, projects, profiles, usage, had, hold, link, controls, desktops, book, asked, machine, look, shut };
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
  const k = await setup(), fine: Contact = { ...k.desktops.contact(S), problem: null };
  for (const n of [null, { access: "unknown", received: null }, { access: "none", received: null }, { access: "received", received: "team" }, { access: "read", received: "unplaced" }] as Parameters<typeof figuresShut>[2][]) assert.ok(figuresShut(k.machine(), fine, n), JSON.stringify(n));
  for (const access of ["drive", "read", "mirror"] as const) assert.equal(figuresShut(k.machine(), fine, { access, received: null }), null);
  for (const id of [TEAM_CHAT, DEVICE_RUN]) { await k.book.refresh(S, { id, project: "" }, "this"); assert.equal(k.book.get(S).spent.value, null, id); }
  assert.equal(k.asked("/meter") + k.asked("/breakdown"), 0);
});
