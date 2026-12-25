/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/butlerSetup.check.ts
   Making Butlers over the app's own guarded link, beside the chats, boards, archive and Git levels of the same mock desktops, and
   what ends when this phone is shut out. What the engine itself refuses is contract/butlerSetup/butlerSetup.check.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUTLER_IDS, withButlers } from "../../../contract/butler/index.ts";
import { withButlerActivity } from "../../../contract/butlerActivity/mock.ts";
import { addButlerSetup } from "../../../contract/butlerSetup/mock.ts";
import { demoChatManagement } from "../../../contract/chatManagement/mock.ts";
import { demoGitLevels, GIT_CHATS } from "../../../contract/gitLevels/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addSettings } from "../../../contract/settings/mock.ts";
import { isButlerRow } from "../../../shared/butler/index.ts";
import type { RoleReview, SetupResult } from "../../../shared/butlerSetup/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createButlerSetups } from "../butlerSetup/setup.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createGitLevels } from "../gitLevels/gitLevels.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop, CHAT = IDS.shortChat;

async function setup() {
  const clock = manualClock(), specs = withButlerActivity(demoDesktops()), wake = withButlers(specs, { clock });
  addReceived(specs.find((d) => d.id === S)!);
  // The same id on both, as after a copied state folder.
  specs.find((d) => d.id === L)!.chats[0]!.chat.id = CHAT;
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  // As in src/dev/mock.tsx.
  addProjects(world, demoProjects());
  const woke = wake(world);
  demoChatManagement(world);
  const mocks = addButlerSetup(world, { boards: { [S]: [woke.studio], [L]: [woke.laptop] } });
  mocks.get(S)!.elevateThere(GIT_CHATS.butler); mocks.get(S)!.tasks.set(GIT_CHATS.butler, [{ id: "seeds", seq: 1, state: "running" }]);
  mocks.get(S)!.rows.set(GIT_CHATS.kimi, { agent: "kimi" });
  demoGitLevels(world, addSettings(world));

  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const at: { path: RegExp; go: () => void }[] = [];
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), guarded = ruleless(pins.link);
  const link: NodeLink = { ...guarded, async request(r) { const got = await guarded.request(r), i = at.findIndex((x) => x.path.test(`${r.method} ${r.path}`)); if (i >= 0) at.splice(i, 1)[0]!.go(); return got; } };
  const app = createMystical({ link, pairing: world.pairing }), desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), { sessions } = desktops;
  const setups = createButlerSetups({ app, link, sessions, files: () => ({ busy: null, doubt: null }), blocked: () => null, born: (n, chat) => sessions.remember(n, chat) });
  desktops.subscribe(() => { for (const { id } of desktops.data().machines) setups.saw(id, desktops.level(id)); });
  watchStanding(desktops, (id, problem) => setups.deny(id, problem));
  await desktops.refresh();
  const levels = createGitLevels({ link, deviceId: async () => (await app.device()).deviceId });
  const posts = () => world.traffic.filter((r) => r.method === "POST").map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.slice(10)}`);
  return { world, mocks, at, app, link, desktops, sessions, setups, levels, posts, studio: world.desktop(S) };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const good = <T>(r: SetupResult<T>): T => { assert.ok(r.ok, JSON.stringify(r)); return r.value; };
const why = (r: SetupResult<unknown>): string => (r.ok ? "ok" : r.problem.kind === "blocked" ? r.problem.blocks.map((b) => b.why).join() : r.problem.kind);
const look = async (k: Kit, id = S): Promise<RoleReview> => good(await k.setups.at(id).reviewRole(CHAT));

test("every Butler of the demo is there at once, and no chat twice on one desktop", async () => {
  const k = await setup();
  for (const id of [S, L]) {
    const list = await k.app.desktop(id).chats(); assert.ok(list.ok);
    const ids = list.value.sessions.map((c) => c.id), butlers = list.value.sessions.filter((c) => isButlerRow(c)).map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(butlers.sort(), (id === S ? [BUTLER_IDS.butler, GIT_CHATS.butler] : [BUTLER_IDS.laptopButler]).sort());
  }
});

test("through the app's link: one yes is one write on one desktop, and Git levels stay", async () => {
  const k = await setup(), r = await look(k), git = async () => JSON.stringify(await k.link.request({ nodeId: S, method: "GET", path: `/node/api/git-level?session=${CHAT}` })), was = await git();
  const [a, b] = await Promise.all([k.setups.change(r), k.setups.change(r)]);
  assert.equal(good(a).state, "done"); assert.equal(why(b), "stale", "a second tap");
  assert.deepEqual(k.posts(), ["S butler/elevate"]);
  assert.deepEqual([k.mocks.get(S)!.isButler(CHAT), k.mocks.get(L)!.isButler(CHAT)], [true, false]);
  assert.equal(await git(), was);
  assert.equal(good(await k.setups.change(await look(k))).state, "done");
  assert.deepEqual(k.posts(), ["S butler/elevate", "S butler/step-down"]);
});

test("a teammate's chat, a Butler's task and Butlers with open tasks stay as they are", async () => {
  const k = await setup();
  for (const [id, want] of [[TEAM_CHAT, /teammate|unconfirmed/], [BUTLER_IDS.publish, /belongs/], [BUTLER_IDS.butler, /tasks/], [GIT_CHATS.butler, /tasks/], [GIT_CHATS.away, /other_machine/], [GIT_CHATS.kimi, /agent/]] as const) assert.match(why(await k.setups.at(S).reviewRole(id)), want, id);
  assert.deepEqual(k.posts(), []);
});

test("a new Butler is kept as made here, and a lost answer is never sent again", async () => {
  const k = await setup(), got = good(await k.setups.create(good(await k.setups.at(S).reviewNew("/shop"))));
  assert.ok(got.state === "made");
  k.studio.setLevel("run");
  const own = await k.sessions.chats(S); assert.ok(own.ok);
  assert.ok(own.value.lists === "own" && own.value.chats.some((c) => c.id === got.made.chatId), "at run the desktop lists none");
  k.studio.setLevel("admin");
  const r = await look(k); k.world.lose("request", (x) => /butler\/elevate/.test(x.path));
  assert.equal(good(await k.setups.change(r)).state, "unsure");
  assert.equal(k.posts().filter((p) => /elevate/.test(p)).length, 1);
});

test("shut out: an old yes sends nothing, silence gives nothing back, and nothing is asked until a press", async () => {
  for (const [kind, end, undo] of [
    ["wrong_machine", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S)],
    ["access", (k) => k.studio.setLevel("work"), (k) => k.studio.setLevel("admin")],
  ] as [string, (k: Kit) => void, (k: Kit) => void][]) {
    const k = await setup(), r = await look(k), made = good(await k.setups.at(S).reviewNew("/shop"));
    assert.equal(k.setups.cut(S), null);
    end(k); await k.desktops.refresh();
    const cut = k.setups.cut(S);
    assert.equal(cut?.problem.kind, kind);
    for (const w of ["lan", "tailscale", "cloudflare"] as const) k.world.down.add(w);
    await k.desktops.refresh();
    assert.equal(k.setups.cut(S), cut, `${kind}: silence says nothing new`);
    k.world.down.clear(); undo(k);
    const n = k.world.traffic.length;
    await k.desktops.refresh();
    assert.ok(!k.world.traffic.slice(n).some((x) => /butler\?session|automations/.test(x.path)), `${kind}: given back, nothing is asked by itself`);
    assert.equal(why(await k.setups.change(r)), "stale"); assert.equal(why(await k.setups.create(made)), "stale");
    assert.deepEqual(k.posts(), []);
    assert.equal(k.setups.cut(L), null);
    assert.equal(good(await k.setups.change(await look(k))).state, "done", `${kind}: a new look counts`);
  }
});

test("below full access by itself shuts nothing: a new Butler may be made there", async () => {
  const k = await setup();
  k.studio.setLevel("work"); await k.desktops.refresh();
  const cut = k.setups.cut(S), r = good(await k.setups.at(S).reviewNew("/shop"));
  await k.desktops.refresh(); await k.desktops.refresh();
  assert.equal(k.setups.cut(S), cut);
  assert.equal(good(await k.setups.create(r)).state, "made");
  assert.equal(why(await k.setups.at(S).reviewRole(CHAT)), "access");
});

test("shut out while it is on its way: what hadn't left doesn't, and what had is not known", async () => {
  const k = await setup(), cut = () => k.setups.deny(S, { kind: "wrong_machine", message: "another one" });
  const first = await look(k); k.at.push({ path: /automations/, go: cut });
  assert.equal(why(await k.setups.change(first)), "wrong_machine");
  assert.deepEqual(k.posts(), []);
  const second = await look(k); k.at.push({ path: /^POST/, go: cut });
  assert.deepEqual(good(await k.setups.change(second)), { state: "unsure", now: null });
  assert.deepEqual(k.posts(), ["S butler/elevate"]);
  const made = good(await k.setups.at(S).reviewNew("/shop")); k.at.push({ path: /^POST/, go: () => k.setups.clear(S) });
  assert.equal(good(await k.setups.create(made)).state, "unsure", "unpaired meanwhile");
});
