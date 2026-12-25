/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/standing.check.ts
   Settings and Git levels over the app's own guarded link, and what the lists hear: another machine at the address, lower access, a
   removal. What was read of that desktop goes at once, stays gone through silence, and comes back on a press alone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addGit, demoGit } from "../../../contract/git/mock.ts";
import { demoGitLevels } from "../../../contract/gitLevels/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addSettings } from "../../../contract/settings/mock.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import type { GitTarget } from "../../../shared/gitLevels/index.ts";
import { createSettingsBook, type Change } from "../../../shared/settings/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createGitLevels } from "../gitLevels/gitLevels.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop;

async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  addProjects(world, demoProjects()); addGit(world, demoGit());
  // As in src/dev/mock.tsx.
  const there = addSettings(world), levelsThere = demoGitLevels(world, there);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), link = ruleless(pins.link), app = createMystical({ link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } }), settings = createSettingsBook(link, clock.now), levels = createGitLevels({ link, deviceId: async () => (await app.device()).deviceId }), told: string[] = [];
  watchStanding(desktops, (id, problem) => { told.push(`${id === S ? "S" : "L"} ${problem.kind}`); settings.deny(id, problem); levels.deny(id, problem); });
  await desktops.refresh();
  return { world, there, levels, levelsThere, link, desktops, settings, told, studio: world.desktop(S), posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => r.path.replace("/node/api/", "")) };
}
type Kit = Awaited<ReturnType<typeof setup>>;
const CHAT: GitTarget = { scope: "chat", chatId: IDS.shortChat };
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

test("a Git level that was read, or is still on its way, counts for nothing after the same signs", async () => {
  for (const [name, end, undo, kind] of ENDS) {
    const k = await setup(), before = k.levels.cut(S), old = k.levels.at(S);
    assert.ok((await old.see(CHAT)).ok, name); assert.equal(before, null);
    end(k); await k.desktops.refresh();
    const cut = k.levels.cut(S);
    assert.equal(cut?.problem.kind, kind, name);
    silent(k); await k.desktops.refresh(); k.world.down.clear(); undo(k); await k.desktops.refresh();
    assert.equal(k.levels.cut(S), cut, `${name}: neither silence nor access given back is a new reading`);
    const late = await old.see(CHAT);
    assert.ok(!late.ok && late.problem.kind === "not_paired", "the client from before asks and says nothing more");
    assert.ok((await k.levels.at(S).see(CHAT)).ok, "a press does");
    assert.equal(k.levels.cut(L), null);
    k.levels.clear(S); assert.equal(k.levels.cut(S), null, "a new pairing starts afresh");
  }
});

test("settings, Git and Git levels together: the desktop's pick is one, and no other setting moves any level", async () => {
  const k = await setup(), chat = { scope: "chat", chatId: IDS.shortChat } as const, at = k.levelsThere.get(S)!, mine = k.there.get(S)!;
  mine.git = "commit"; at.chats.set(IDS.shortChat, "push");
  const all = () => JSON.stringify([...k.levelsThere.values()].map((x) => [[...x.chats], [...x.projects], x.machine]).concat([[...k.there.values()].map((x) => x.git)]));
  const before = all(), seen = await k.levels.at(S).see(chat);
  assert.ok(seen.ok && seen.value.state === "known");
  assert.deepEqual(seen.value.picks, { chat: "push", project: "off", machine: "commit", usual: "ask" });
  await k.settings.open(S);
  const git = k.settings.get(S).board!.parts.git;
  assert.deepEqual(git.ok && git.value, { level: "commit", picked: true }, "the settings page shows the same one");
  const H = { from: "22:30", to: "07:30", needs: true };
  for (const c of [{ what: "hours", from: H, to: { ...H, from: "21:00" } }, { what: "away", from: 5, to: 9 }, { what: "extra", key: "title", from: true, to: false }, { what: "saver", key: "subagent_effort", from: "off", to: "on" }] as Change[]) {
    const p = await k.settings.prepare(S, c);
    assert.ok(p.ok, c.what);
    const a = await k.settings.send(p.value, { confirmed: true });
    assert.ok(a?.phase === "done" && a.done.kept, c.what);
  }
  assert.deepEqual([mine.quiet.from, mine.away, all()], ["21:00", 9, before]);
  assert.deepEqual([...new Set(k.posts())].sort(), ["aifeatures", "notices", "savers"]);
  // Whoever asks, for any of the three scopes, to set one or to take it away: it never leaves.
  for (const [scope, key] of [["chat", IDS.shortChat], ["project", "/notes"], ["machine", null]]) for (const level of ["push", "off", null]) {
    await assert.rejects(k.link.request({ nodeId: S, method: "POST", path: "/node/api/git-level", body: { scope, key, level, ...(scope === "chat" ? { session: key } : {}) } }), { code: "not_sent" });
  }
  assert.equal(all(), before); assert.ok(!k.posts().includes("git-level"));
});
