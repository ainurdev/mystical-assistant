/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/shares.check.ts
   Team shares on the app's own links and lists, put together as App.tsx does: a teammate's words come by a press, to
   their page and nowhere else, and go with this phone's say there. What the page itself does is contract/teamShares's. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDeviceRuns } from "../../../contract/deviceRuns/mock.ts";
import { addDocs } from "../../../contract/projectDocs/mock.ts";
import { addPins } from "../../../contract/messagePins/mock.ts";
import { createMockWorld, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addTeam } from "../../../contract/team/mock.ts";
import { addShares, PEOPLE } from "../../../contract/teamShares/mock.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createTeamShares, type Room } from "../../../shared/teamShares/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { sharesLink } from "../data/shares.ts";
import { accessAt } from "./latest.ts";

const S = IDS.studio, L = IDS.laptop, KILN = "s-kiln", OWN = { id: IDS.shortChat, title: "Mine" };
const breathe = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), specs = demoDesktops();
  addReceived(specs.find((d) => d.id === S)!);
  const world = createMockWorld(specs, { clock, latencyMs: 0 });
  world.pairNow(S, { network: "both", level: "admin", kind: "mine" });
  world.pairNow(L, { network: "tailscale", level: "admin", kind: "mine" });
  addProjects(world, demoProjects()); addDocs(world); addDeviceRuns(world); addPins(world);
  const team = addShares(world);
  addTeam(world, undefined, clock);
  // The same share and chat ids on Laptop, with other words in them.
  const kiln = team.get(S)!.shares.get(KILN)!;
  team.get(L)!.put({ ...kiln, from: PEOPLE.otherSam, note: "Laptop's note" }, [{ prompt: "LAPTOP-WORDS", events: [] }]);
  const had = new Map<string, string>(), storage = { getItem: async (k: string) => had.get(k) ?? null, setItem: async (k: string, v: string) => void had.set(k, v), removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()] };
  const quiet = quietLink(world.link), placed = withholdReceived(quiet), link = ruleless(pinWorktrees(placed, storage).link), app = createMystical({ link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  const shares = createTeamShares({ link: sharesLink(quiet, link), now: clock.now });
  desktops.subscribe(() => shares.sync(desktops.data().machines, (id) => { const may = accessAt(desktops, id); return may === "unknown" ? null : may; }));
  await desktops.refresh();
  const asked = () => world.traffic.filter((r) => /rivendell|tail=5/.test(r.path)).map((r) => `${r.nodeId === S ? "S" : "L"} ${r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/, "…")}`);
  const room = (id = S): Room => shares.room(id)!, words = (id = S) => JSON.stringify(shares.room(id) ?? null);
  return { world, team, desktops, link, quiet, shares, had, asked, room, words };
}
type Phone = Awaited<ReturnType<typeof setup>>;
const open = async (k: Phone) => { await k.shares.read(S); await k.shares.openCopy(S, KILN); assert.equal(k.room().copy?.slot?.k, "got"); };

test("nothing is asked by opening the app, reading the lists, a lost connection or coming back; each press is one GET", async () => {
  const k = await setup();
  await k.desktops.refresh(); k.world.down.add("lan"); await k.desktops.refresh(); k.world.down.delete("lan"); await k.desktops.refresh(); k.shares.pause();
  assert.deepEqual(k.asked(), []);
  await open(k); await k.shares.older(S); await k.shares.readBefore(S); await k.shares.review(S, OWN);
  assert.deepEqual(k.asked().map((x) => x.replace(/before=\d+/, "before=n")), ["S rivendell/team", "S sessions/…?tail=5", "S sessions/…?tail=5&before=n", "S rivendell/team/earlier?id=s-kiln", "S rivendell/team/preview?session=…"]);
  assert.deepEqual([k.team.get(S)!.writes, k.team.get(S)!.shares.get(KILN)!.opened ?? false], [[], false]);
  assert.ok(![...k.had.values()].some((v) => /Firing|Sam Lee|Kiln door/.test(v)), "nothing of it is stored");
});

test("a teammate's words reach their own page only", async () => {
  const k = await setup(), chat = k.team.get(S)!.shares.get(KILN)!.chat!;
  await open(k);
  assert.match(k.words(), /Firing 12|Firing 11/);
  const page = await k.link.request({ nodeId: S, method: "GET", path: `/node/api/sessions/${chat}?tail=5` });
  assert.deepEqual((page.body as { turns: unknown[] }).turns, [], "the app's own link still withholds it");
  const s = await k.desktops.sessions.session(S, chat); await breathe();
  assert.ok(!JSON.stringify(s.getSnapshot()).includes("Firing "));
  // So there is no passage in it to explain or translate, nor a gate to ask through (WithAside).
  assert.deepEqual([s.getSnapshot().received, s.record().turns, s.record().stored], ["team", [], []]);
  await k.shares.review(S, { id: TEAM_CHAT, title: "x" });
  assert.equal(k.room().review?.slot?.k, "no", "a teammate's chat isn't counted as yours");
  await k.desktops.sessions.suspend();
});

test("the narrow link lets nothing else through", async () => {
  const k = await setup(), only = sharesLink(k.quiet, k.link), n = k.world.traffic.length;
  for (const [method, path] of [["POST", "rivendell/team/state"], ["POST", "rivendell/team/send"], ["POST", "rivendell/team"], ["GET", "rivendell/team/file?id=s-kiln"], ["GET", "rivendell/devices"], ["GET", "rivendell/team?x=1"], ["GET", "sessions"], ["GET", `sessions/${TEAM_CHAT}`], ["GET", `sessions/${TEAM_CHAT}/../../state?tail=5`], ["GET", "session/brief?session=x"]] as const)
    await assert.rejects(async () => only.request({ nodeId: S, method, path: `/node/api/${path}` }), { code: "not_sent" }, `${method} ${path}`);
  assert.equal(k.world.traffic.length, n);
});

test("one share and chat id on two desktops are two shares", async () => {
  const k = await setup();
  await open(k); await k.shares.read(L); await k.shares.openCopy(L, KILN);
  assert.ok(k.words(L).includes("LAPTOP-WORDS") && !k.words(S).includes("LAPTOP-WORDS") && !k.words(L).includes("Firing "));
  k.world.desktop(S).removeDevice(); await k.desktops.refresh();
  assert.equal(k.shares.room(S), null);
  assert.ok(k.words(L).includes("LAPTOP-WORDS"), "Laptop's stays");
});

test("all of it goes when this phone's say there ends, silence gives nothing back, and nothing is read by itself after", async () => {
  const lost: [string, (k: Phone) => Promise<void> | void][] = [
    ["lowered to Work", (k) => k.world.desktop(S).setLevel("work")], ["lowered to Run", (k) => k.world.desktop(S).setLevel("run")],
    ["taken off its list", (k) => k.world.desktop(S).removeDevice()], ["another machine answers", (k) => void k.world.impostors.add(S)], ["forgotten here", (k) => k.desktops.clear(S)],
  ];
  for (const [name, lose] of lost) {
    const k = await setup();
    await open(k); await k.shares.review(S, OWN);
    const n = k.asked().length;
    await lose(k); await k.desktops.refresh();
    const nothing = () => { const r = k.shares.room(S); return !r || (!r.list && !r.copy && !r.review); };
    assert.ok(nothing(), name);
    k.world.down.add("lan"); k.world.down.add("tailscale"); await k.desktops.refresh(); await k.shares.openCopy(S, KILN);
    if (name !== "forgotten here") await k.shares.read(S);
    assert.ok(nothing(), `${name}, then silence`);
    k.world.impostors.delete(S); k.world.down.clear(); await k.desktops.refresh();
    assert.ok(nothing(), `${name}, back again`);
    assert.equal(k.asked().length, n, `${name}: nothing was asked`);
  }
});

test("another machine that answers a press itself takes all of it away at once", async () => {
  const k = await setup();
  await open(k);
  k.world.impostors.add(S);
  await k.shares.older(S);
  assert.deepEqual([k.room().list, k.room().copy, k.room().asked?.k === "no" && k.room().asked], [null, null, { k: "no", why: "wrong_machine" }]);
});

test("a share that was replaced, or whose earlier chat went, shows no text of the old one", async () => {
  const k = await setup(), there = k.team.get(S)!;
  await open(k); there.replaceKiln(); await k.shares.older(S);
  assert.ok(!k.words().includes("Firing "));
  await k.shares.openCopy(S, KILN);
  assert.equal(k.room().copy?.slot?.k, "no", "the row that was read is another share by now");
  await k.shares.read(S); await k.shares.openCopy(S, "s-kiln-3");
  assert.match(k.words(), /It held/);
  const u = await setup();
  await open(u); delete u.team.get(S)!.shares.get(KILN)!.earlier; await u.shares.readBefore(S);
  assert.ok(!u.words().includes("Firing "));
});
