/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/standing.check.ts
   Settings over the app's own guarded link, and what the lists hear: another machine at the address, lower access, a
   removal. What was read of that desktop goes at once, stays gone through silence, and comes back on a press alone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addGit, demoGit } from "../../../contract/git/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addSettings } from "../../../contract/settings/mock.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSettingsBook } from "../../../shared/settings/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop;

async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addGit(world, demoGit());
  const there = addSettings(world);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), link = ruleless(pins.link), app = createMystical({ link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), settings = createSettingsBook(link, clock.now), told: string[] = [];
  watchStanding(desktops, (id, problem) => { told.push(`${id === S ? "S" : "L"} ${problem.kind}`); settings.deny(id, problem); });
  await desktops.refresh();
  return { world, there, link, desktops, settings, told, studio: world.desktop(S), posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", "")) };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const silent = (k: Kit) => { for (const way of ["lan", "tailscale", "cloudflare"] as const) k.world.down.add(way); };

/** What takes a desktop away from this phone, how it is undone, and what is said. */
const ENDS: [string, (k: Kit) => void, (k: Kit) => void, string][] = [
  ["another machine at its address", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S), "wrong_machine"],
  ["access lowered to work", (k) => k.studio.setLevel("work"), (k) => k.studio.setLevel("admin"), "access"],
  ["access lowered to run", (k) => k.studio.setLevel("run"), (k) => k.studio.setLevel("admin"), "access"],
];

test("what the lists hear takes a desktop's settings away, also through silence, until a press", async () => {
  for (const [name, end, undo, kind] of ENDS) {
    const k = await setup(), now = () => k.settings.get(S);
    await k.settings.open(S); await k.settings.open(L);
    assert.ok(now().board, name);
    assert.deepEqual(k.told, [], "at full access nothing is told");
    end(k); await k.desktops.refresh();
    assert.deepEqual([now().board, now().problem?.kind], [null, kind], name);
    if (kind === "wrong_machine") assert.ok(k.desktops.data().machines.find((m) => m.id === S)!.trouble, "the sign on the sidebar's row");
    silent(k); await k.desktops.refresh();
    assert.deepEqual([now().board, now().problem?.kind], [null, kind], `${name}: silence says nothing new`);
    k.world.down.clear(); undo(k);
    const asked = k.world.traffic.length;
    await k.desktops.refresh();
    assert.equal(now().board, null, `${name}: given back, it still takes a press`);
    assert.ok(!k.world.traffic.slice(asked).some((r) => /aifeatures|savers|notices/.test(r.path)));
    assert.ok(k.settings.get(L).board, "the other desktop's stay");
    await k.settings.open(S);
    assert.ok(now().board, name);
    await k.desktops.refresh();
    assert.ok(now().board, "and then they stay");
  }
});

test("a removal is told, and each new find of another machine is told again", async () => {
  const k = await setup();
  await k.settings.open(S);
  k.studio.removeDevice(); await k.desktops.refresh();
  assert.deepEqual([k.settings.get(S).board, k.told], [null, ["S refused"]]);
  const m = await setup();
  m.world.impostors.add(S);
  await m.desktops.refresh(); await m.desktops.refresh();
  assert.deepEqual(m.told, ["S wrong_machine", "S wrong_machine"], "one answer that got through in between wouldn't stay");
  await m.desktops.clear(S);
  assert.ok(!m.desktops.data().machines.some((x) => x.id === S));
});

test("plain silence takes nothing away", async () => {
  const k = await setup();
  await k.settings.open(S); silent(k); await k.desktops.refresh();
  assert.ok(k.settings.get(S).board); assert.deepEqual(k.told, []);
});
