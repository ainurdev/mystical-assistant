/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/together.check.ts
   The bell, the automations, a desktop's settings and an answer to a usage limit share one route there, `notices`. Here they are
   over the app's one guarded link and before one desktop, as App.tsx and src/dev/mock.tsx join them: each changes its own part
   and leaves the others', and a lockout shuts all of them until a person asks. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addAutoCompact } from "../../../contract/autoCompact/mock.ts";
import { sameFigures } from "../../../contract/autoCompact/withUsage.ts";
import { addReports } from "../../../contract/chatReports/mock.ts";
import { addButlerSetup } from "../../../contract/butlerSetup/mock.ts";
import { addTeam, HELPERS, STUDIO } from "../../../contract/team/mock.ts";
import { addChatManagement } from "../../../contract/chatManagement/mock.ts";
import { addAutomations, demoAutomations } from "../../../contract/automations/mock.ts";
import { addDeviceRuns, RUNS } from "../../../contract/deviceRuns/mock.ts";
import { addGit, demoGit } from "../../../contract/git/mock.ts";
import { demoGitLevels } from "../../../contract/gitLevels/mock.ts";
import { addLimits, LIMIT_CHATS, limitChats, stopLimitChats } from "../../../contract/limitRecovery/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addNotices } from "../../../contract/notices/mock.ts";
import { addProfiles } from "../../../contract/profiles/mock.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addReleaseNotes } from "../../../contract/releaseNotes/mock.ts";
import { addSettings } from "../../../contract/settings/mock.ts";
import { addUsage } from "../../../contract/usage/mock.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { createNoticesBook } from "../../../shared/notices/index.ts";
import { openHolds } from "../../../shared/profiles/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSettingsBook, type Change } from "../../../shared/settings/index.ts";
import { createUsageBook } from "../../../shared/usage/index.ts";
import { createAutoCompact } from "../autoCompact/autoCompact.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { queueTargetFrom } from "../controls/queue.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createGitLevels } from "../gitLevels/gitLevels.ts";
import { createLimits } from "../limitRecovery/limits.ts";
import { createAutos } from "./autos.ts";
import { followAccess, whileLetIn } from "./figures.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop, C = LIMIT_CHATS.asks, TREE = "/home/you/work/.worktrees/shop/wt-checkout", YES = { confirmed: true } as const;
function val<T>(r: { ok: true; value: T } | { ok: false; problem: unknown }): T { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; }
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), nowS = clock.now() / 1000, specs = demoDesktops(), studio = specs.find((d) => d.id === S)!;
  studio.chats.push(...limitChats(nowS)); addReceived(studio);
  specs.find((d) => d.id === L)!.chats[0]!.chat.id = C;                    // one id on two desktops
  const world = createMockWorld(specs, { clock, latencyMs: 0 }), places = demoProjects();
  for (const n of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[n]; world.desktop(IDS[n]).openCode(grant, code, true); world.pairNow(IDS[n], grant); }
  world.desktop(L).setLevel("admin");
  (places[S]!.cwd ??= {})[C] = TREE;
  // In the order of src/dev/mock.tsx.
  addProjects(world, places); addProfiles(world); addChatManagement(world); addReports(world); addDeviceRuns(world, clock); addGit(world, demoGit());
  const autosThere = addAutomations(world, Object.fromEntries(Object.entries(demoAutomations()).map(([id, d]) => [id, { ...d, cwds: {}, trees: {} }])), clock);
  addReleaseNotes(world, clock); addButlerSetup(world);
  const settingsThere = addSettings(world); demoGitLevels(world, settingsThere);
  const bells = addNotices(world, clock, { team: TEAM_CHAT, hosted: RUNS.done }); addTeam(world, { [S]: STUDIO }); const stops = addLimits(world);
  stopLimitChats(stops, nowS);
  const usageThere = addUsage(world, { now: clock.now });
  sameFigures(world, usageThere, addAutoCompact(world));
  // And as App.tsx joins the phone's side.
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const sent: string[] = [], wire: NodeLink = { ...world.link, request(r) { sent.push(`${r.method} ${r.path}`); return world.link.request(r); } };
  const placed = withholdReceived(quietLink(wire)), pins = pinWorktrees(placed, storage), link = ruleless(pins.link), base = createMystical({ link, pairing: world.pairing });
  const holds = openHolds({ storage, now: clock.now, machines: async () => [S, L] }), controls = createPhoneControls({ app: base, holds, queueTarget: queueTargetFrom(pins), lists: placed.rows, now: clock.now });
  const desktops = createDesktops(controls.app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  const access = followAccess(desktops, { lost(id) { usage.forget(id); compact.leave(id); limits.shut(id); }, level(id, now) { usage.saw(id, now); if (now !== "admin") compact.leave(id); limits.saw(id, now); } });
  const autos = createAutos({ link, contact: desktops.contact, mayQueue: pins.mayQueue, mayRun: pins.mayRun, blocked: controls.blocked, starting: controls.starting, locked: access.locked });
  const bell = createNoticesBook(link, clock.now), settings = createSettingsBook(link, clock.now), levels = createGitLevels({ link, deviceId: async () => (await controls.app.device()).deviceId });
  desktops.subscribe(() => { for (const { id } of desktops.data().machines) { autos.saw(id); const bar = access.barred(id); if (bar) bell.shut(id, bar); } });
  watchStanding(desktops, (id, problem) => { settings.deny(id, problem); levels.deny(id, problem); });
  const usage = createUsageBook(whileLetIn(link, (id) => access.locked(id)), clock.now), compact = createAutoCompact({ link: whileLetIn(link, access.barred), blocked: controls.blocked });
  const limits = createLimits({ link, locked: access.locked, barred: access.barred, folder: pins.mayRun, held: holds.blocked, store: storage, now: clock.now });
  await holds.ready; await desktops.refresh();
  const posts = () => world.traffic.filter((r) => r.method === "POST" && !r.path.endsWith("/preview")).map((r) => [r.nodeId === S ? "S" : "L", r.body]);
  return { clock, world, desktops, compact, access, autos, bell, settings, levels, usage, limits, sent, posts, bells, stops, autosThere, settingsThere };
}

test("four parts write to one route: each has its effect once, at its own desktop, and leaves what the others keep there", async () => {
  const k = await setup(), H = { from: "22:30", to: "07:30", needs: true }, sends = async (id = S) => val(await k.autos.on(id).sends()).prefs;
  await k.bell.open(S); await k.settings.open(S); await k.settings.open(L);
  const laptop = JSON.stringify([await sends(L), k.bells.get(L)!.rows.map((r) => r.read), k.stops.get(L)!.taken]);
  const change = async (c: Change) => { const a = await k.settings.send(val(await k.settings.prepare(S, c)), YES); assert.ok(a?.phase === "done" && a.done.kept, c.what); };
  // Quiet hours: switched and set in the settings, shown by the automations' page.
  await change({ what: "quiet", from: false, to: true }); await change({ what: "hours", from: H, to: { ...H, from: "21:15" } });
  let p = await sends(); assert.deepEqual([p.quiet.on, p.quiet.from, p.quiet.to], [true, "21:15", "07:30"]);
  // Where an event goes: set by the automations' page, and the quiet hours stay as they are.
  const group = Object.keys(p.events)[0]!, tg = p.events[group]!.tg, to = tg === "always" ? "off" : "always";
  val(await k.autos.on(S).setPref({ what: "tg", group, from: tg, to }));
  p = await sends(); assert.deepEqual([p.events[group]!.tg, p.quiet.on, p.quiet.from], [to, true, "21:15"]);
  // The bell marks what was looked at, and nothing before marked any.
  const unread = k.bells.get(S)!.rows.filter((r) => !r.read).length; assert.ok(unread > 0);
  const plan = val(await k.bell.review(S)); assert.equal((await k.bell.send(plan, YES)!).phase, "done");
  assert.ok(plan.rows.every((n) => k.bells.get(S)!.rows.find((r) => r.id === n.id)!.read));
  // And the answer to a limit.
  const end = await k.limits.at(S).apply(val(await k.limits.at(S).review(C, { do: "wait" })), YES); assert.equal(end.state, "done", JSON.stringify(end)); assert.deepEqual(k.stops.get(S)!.taken, [`wait ${C}`]);
  p = await sends(); assert.deepEqual([p.events[group]!.tg, p.quiet.on, p.quiet.from], [to, true, "21:15"]);
  assert.deepEqual(k.posts().map(([at, b]) => [at, (b as { op: string }).op]), [["S", "prefs"], ["S", "prefs"], ["S", "prefs"], ["S", "read"], ["S", "limit"]]);
  assert.equal(JSON.stringify([await sends(L), k.bells.get(L)!.rows.map((r) => r.read), k.stops.get(L)!.taken]), laptop, "the other desktop's, with the same ids, stay");
});

test("a chat's short row keeps its agent through every mock before it, so its compact point and Git level are the real pages", async () => {
  const k = await setup(), point = await k.compact.at(S).see(C), level = await k.levels.at(S).see({ scope: "chat", chatId: C });
  assert.ok(point.ok && point.value.state !== "closed", JSON.stringify(point)); assert.ok(level.ok && level.value.state === "known" && level.value.agent === "claude", JSON.stringify(level));
});

test("a desktop has one list of automations, also behind the mock of chat management, which lists some too", async () => {
  const k = await setup(), there = val(await k.autos.on(S).open());
  assert.ok(JSON.stringify(there).includes("Morning look"), JSON.stringify(there).slice(0, 400));
});

test("behind the Butlers' part and the team's the automations stay whole, a helper's short row is the team's, and an id nobody knows has none", async () => {
  const k = await setup(), ask = async (path: string) => k.world.link.request({ nodeId: S, method: "GET", path: `/node/api/${path}` });
  const all = (await ask("automations")).body as { automations: { name: string }[]; modes: unknown[]; kinds: unknown[]; now: number };
  assert.ok(all.automations.some((a) => a.name === "Morning look") && all.modes.length && all.kinds.length && all.now > 0, JSON.stringify(all).slice(0, 300));
  const row = async (id: string) => { const r = await ask(`session/brief?session=${id}`); return [r.status, (r.body as { session?: { agent?: string; origin?: string } }).session]; };
  const [there, helper] = await row(HELPERS.docs) as [number, { origin?: string }]; assert.deepEqual([there, helper?.origin], [200, "helper"]);
  assert.deepEqual((await row("f".repeat(32)))[0], 404);
  const [, own] = await row(C) as [number, { agent?: string }]; assert.equal(own.agent, "claude");
});

test("a lockout shuts all of them, silence after it opens none, and let in again nothing is asked before a person does", async () => {
  for (const how of ["removed", "another machine", "lowered", "only silent"] as const) {
    const k = await setup(), desk = k.world.desktop(S), lost = how !== "only silent";
    await k.bell.open(S); await k.settings.open(S); await k.usage.refresh(S, { id: C, project: "/shop" }, "this"); val(await k.autos.on(S).open());
    if (how === "removed") desk.removeDevice(); else if (how === "another machine") k.world.impostors.add(S); else if (how === "lowered") desk.setLevel("work");
    if (lost) await k.desktops.refresh();
    const shown = () => [!!k.bell.get(S).feed, !!k.settings.get(S).board, k.autos.shut("Studio", S, null) === null, k.access.barred(S) === null];
    if (lost) assert.deepEqual([...shown(), k.autos.out(S)], [false, false, false, false, true], how);
    k.world.down.add("lan"); await k.desktops.refresh(); k.sent.length = 0;
    assert.deepEqual([...shown(), k.autos.out(S)], lost ? [false, false, false, false, true] : [true, true, true, true, false], `${how}, then silent`);
    if (lost) { assert.equal((await k.autos.on(S).open()).ok, false); assert.deepEqual(k.sent, [], "not even tried"); }
    k.world.down.clear(); k.world.impostors.delete(S);
    if (how === "removed") k.world.pairNow(S, DEMO_PAIRING.studio.grant); else if (how === "lowered") desk.setLevel("admin");
    await k.desktops.refresh(); await settle();
    assert.equal(k.sent.some((x) => /notices|automations|aifeatures|savers|report|provider/.test(x)), false, how);
    assert.deepEqual([...shown(), k.autos.out(S)], lost ? [false, false, true, true, false] : [true, true, true, true, false], `${how}, back`);
    assert.deepEqual(k.posts(), [], how);
    await k.bell.open(S); await k.settings.open(S); assert.deepEqual(shown(), [true, true, true, true], "a person asks");
  }
});

test("the app hears of an access before the parts that ask about it, and the development build joins its mocks in the order that works", () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8"), app = src("./App.tsx"), mock = src("../dev/mock.tsx");
  const inOrder = (s: string, of: string[]) => { const at = of.map((x) => { const i = s.indexOf(x); assert.ok(i >= 0, x); return i; }); assert.deepEqual(at, [...at].sort((a, b) => a - b)); };
  inOrder(app, ["= followAccess(", "createAutos({", "= access.barred;", "notices.shut(id, bar)", "watchStanding("]);
  assert.match(app, /locked: access\.locked \}\)/); assert.equal(app.match(/createSettingsBook\(link\)/g)!.length, 1);
  inOrder(mock, ["addProjects(world", "addTools(world)", "addProviders(world)", "demoChatManagement(world)", "addAutomations(world", "addButlerSetup(world", "extras = addSettings(world)", "demoGitLevels(world, extras)", "addFlows(world)", "addNotices(world", "addLessons(world)", "new MockAside(", "addTeam(world", "addLimits(world)", "addUsage(world)", "demoAutoCompact(world)", "addSendTargets(world)", "sameFigures(world"]);
  assert.ok(!/\badd[A-Z]\w*\(world/.test(mock.slice(mock.indexOf("sameFigures(world"))), "nothing after it");
});
