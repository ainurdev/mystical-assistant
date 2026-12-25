/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/agentTools.check.ts
   Agent Tools over the app's own guarded link: the time that is kept before a change leaves, and what ends when this
   phone is shut out. What the client itself refuses is contract/tools/tools.check.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addTools, furnish } from "../../../contract/tools/mock.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { MAY_ARRIVE_MS, type Change, type Place, type Review, type ToolsClient, type ToolsResult } from "../../../shared/tools/index.ts";
import { createDesktops } from "../data/desktops.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createAgentTools, lockKey } from "../tools/tools.ts";
import { chatRefOf } from "./agentTools.ts";
import { watchStanding } from "./standing.ts";

const S = IDS.studio, L = IDS.laptop, MACHINE: Place = { level: "machine" }, YES = { confirmed: true } as const;
const mask = (on: boolean): Change => ({ do: "rule", id: "mask_secrets", on });

async function setup() {
  const clock = manualClock(), world = createMockWorld(demoDesktops(), { clock, latencyMs: 0 });
  const pair = (id: string, name: "studio" | "laptop") => { const { grant, code } = DEMO_PAIRING[name]; world.desktop(id).openCode(grant, code, true); world.pairNow(id, grant); };
  pair(S, "studio"); pair(L, "laptop");
  world.desktop(L).setLevel("admin"); world.desktop(L).experimental = true;
  const there = addTools(world), had = new Map<string, string>(), order: string[] = [];
  const disk = { full: false, unreadable: false };
  const storage = {
    getItem: async (k: string) => { if (disk.unreadable && k.includes("tools-lock")) throw new Error("unreadable"); return had.get(k) ?? null; },
    setItem: async (k: string, v: string) => { await null; if (disk.full && k.includes("tools-lock")) throw new Error("full"); had.set(k, v); if (k.includes("tools-lock")) order.push("saved"); },
    removeItem: async (k: string) => void had.delete(k), getAllKeys: async () => [...had.keys()],
  };
  const pins = pinWorktrees(withholdReceived(quietLink(world.link)), storage), guarded = ruleless(pins.link);
  const link: typeof guarded = { ...guarded, request(r) { if (r.method === "POST") order.push("sent"); return guarded.request(r); } };
  const app = createMystical({ link, pairing: world.pairing });
  const desktops = createDesktops(app, storage, { link, clock: { now: clock.now, sleep: () => new Promise<void>(() => {}) } });
  const make = () => createAgentTools({ link, desktop: (id) => app.desktop(id), storage, now: clock.now }), k = { tools: make() };
  watchStanding(desktops, (id, problem) => k.tools.deny(id, problem));
  await desktops.refresh();
  /** The path of what was asked since `n`, without the lists' own. */
  const since = (n: number) => world.traffic.slice(n).filter((r) => /rules|mcp-share|skill|tool-policy|chat-search/.test(r.path)).map((r) => `${r.method} ${r.nodeId === S ? "S" : "L"}`);
  return Object.assign(k, { clock, world, there, had, order, disk, link, desktops, make, since, studio: world.desktop(S), writes: () => world.traffic.filter((r) => r.method === "POST").length, notes: () => [...had].filter(([key]) => key.includes("tools-lock")) });
}
const val = <T>(r: ToolsResult<T>): T => { assert.ok(r.ok, r.ok ? "" : `${r.problem.kind}: ${r.problem.message}`); return r.value; };
const kind = (r: ToolsResult<unknown>) => (r.ok ? "ok" : r.problem.kind);
const reviewed = async (c: ToolsClient, on = true): Promise<Review> => val(await c.review(MACHINE, mask(on)));

test("the time is saved before a change leaves, a number by the desktop's id alone, and an answer drops it", async () => {
  const k = await setup(), c = k.tools.at(S), r = await reviewed(c);
  k.world.lose("request");
  assert.equal((await c.apply(r, YES)).state, "unsure");
  assert.deepEqual(k.order.slice(0, 2), ["saved", "sent"]);
  assert.deepEqual(k.notes().map(([key]) => key), [lockKey(S)]);
  assert.match(k.notes()[0]![1], /^\d+$/);
  k.clock.step(MAY_ARRIVE_MS);
  const n = k.writes();
  assert.equal((await c.apply(await reviewed(c), YES)).state, "done");
  assert.equal(k.writes(), n + 1);
  assert.deepEqual(k.notes(), []);
});

test("nothing is sent when it can't be saved, and one that can't be read holds every change there", async () => {
  const k = await setup(), c = k.tools.at(S), r = await reviewed(c), n = k.writes();
  k.disk.full = true;
  assert.equal((await c.apply(r, YES)).state, "refused");
  assert.equal(k.writes(), n);
  k.disk.full = false; k.disk.unreadable = true;
  const d = k.make().at(S);
  assert.equal(kind(await d.review(MACHINE, mask(true))), "waiting");
  assert.equal(kind(await d.look(MACHINE)), "ok", "looking is free");
  k.disk.unreadable = false; k.had.set(lockKey(L), "soon");
  assert.equal(kind(await k.make().at(L).review(MACHINE, mask(true))), "waiting");
  k.clock.step(MAY_ARRIVE_MS);
  assert.equal(kind(await d.review(MACHINE, mask(true))), "ok");
});

test("a lost answer holds that desktop's changes through a restart, an unpairing and a lockout, and no other's", async () => {
  for (const way of ["restart", "unpair", "lockout"] as const) {
    const k = await setup(), c = k.tools.at(S), r = await reviewed(c), n = k.writes();
    k.world.lose("reply");
    await c.apply(r, YES);
    if (way === "restart") k.tools = k.make(); else if (way === "unpair") k.tools.clear(S); else k.tools.deny(S, { kind: "access", message: "less" });
    assert.equal(k.notes().length, 1, way);
    assert.equal(kind(await k.tools.at(S).review(MACHINE, mask(false))), "waiting", way);
    assert.equal(kind(await k.tools.at(L).review(MACHINE, mask(true))), "ok", way);
    assert.equal(k.writes(), n + 1, `${way}: one write, not sent again`);
    k.clock.step(MAY_ARRIVE_MS);
    assert.equal(kind(await k.tools.at(S).review(MACHINE, mask(false))), "ok", way);
  }
});

test("another setting that succeeds meanwhile leaves the time of the one without an answer, also for the app that starts next", async () => {
  const k = await setup(); furnish(k.there.get(S)!);
  const c = k.tools.at(S), t0 = k.clock.now(), n = k.writes();
  const share: Change = { do: "share", server: "notes", agent: "codex", on: true }, named = { ...YES, anyServerNamed: "notes" };
  const a = await reviewed(c);
  k.world.lose("request");
  assert.equal((await c.apply(a, YES)).state, "unsure");
  const saved = [[lockKey(S), String(t0 + MAY_ARRIVE_MS)]];
  assert.deepEqual(k.notes(), saved);
  k.clock.step(60_000);
  assert.equal((await c.apply(val(await c.review(MACHINE, share)), named)).state, "done");
  assert.deepEqual(k.notes(), saved, "one time, and still the first one's");
  assert.equal(kind(await c.review(MACHINE, mask(true))), "waiting", "the setting without an answer");
  assert.equal(k.writes(), n + 2);
  // The app starts again. It knows the time alone, so every setting waits, and no longer than it.
  const d = k.make().at(S);
  for (const change of [mask(true), { ...share, on: false }]) assert.equal(kind(await d.review(MACHINE, change)), "waiting");
  k.clock.step(MAY_ARRIVE_MS - 60_001);
  assert.equal(kind(await d.review(MACHINE, mask(true))), "waiting");
  k.clock.step(1);
  assert.equal(kind(await d.review(MACHINE, mask(true))), "ok");
  assert.equal(k.writes(), n + 2);
});

test("a second tap sends nothing more", async () => {
  const k = await setup(), c = k.tools.at(S), r = await reviewed(c), n = k.writes();
  await Promise.all([c.apply(r, YES), c.apply(r, YES)]);
  assert.equal(k.writes(), n + 1);
});

test("shut out: an old yes sends nothing, silence gives nothing back, and nothing is read until a press", async () => {
  const ways: [string, (k: Awaited<ReturnType<typeof setup>>) => void, (k: Awaited<ReturnType<typeof setup>>) => void][] = [
    ["wrong_machine", (k) => k.world.impostors.add(S), (k) => k.world.impostors.delete(S)],
    ["access", (k) => k.studio.setLevel("work"), (k) => k.studio.setLevel("admin")],
  ];
  for (const [why, end, undo] of ways) {
    const k = await setup(), c = k.tools.at(S), r = await reviewed(c), n = k.writes();
    assert.equal(k.tools.cut(S), null);
    end(k); await k.desktops.refresh();
    const cut = k.tools.cut(S), asked = k.world.traffic.length;
    assert.equal(cut?.problem.kind, why);
    for (const w of ["lan", "tailscale", "cloudflare"] as const) k.world.down.add(w);
    await k.desktops.refresh();
    assert.equal(k.tools.cut(S), cut, `${why}: silence says nothing new`);
    k.world.down.clear(); undo(k); await k.desktops.refresh();
    assert.deepEqual(k.since(asked), [], `${why}: given back, nothing is read by itself`);
    assert.equal(k.tools.at(S), c, "the page keeps its client, so it doesn't read anew");
    assert.equal((await c.apply(r, YES)).state, "refused", `${why}: said yes to before`);
    assert.equal(k.writes(), n);
    assert.equal(k.tools.cut(L), null, "the other desktop's stays");
    assert.equal(kind(await c.look(MACHINE)), "ok", "a press reads it again");
    assert.equal((await c.apply(await reviewed(c), YES)).state, "done");
  }
});

test("shut out while a read or a change is on its way: the read is dropped, and the change stays not known", async () => {
  const k = await setup(), c = k.tools.at(S), r = await reviewed(c), n = k.writes();
  const look = c.look(MACHINE);
  k.tools.deny(S, { kind: "wrong_machine", message: "another one" });
  assert.equal(kind(await look), "wrong_machine");
  assert.equal((await c.apply(r, YES)).state, "refused");
  const again = await reviewed(c);
  k.there.get(S)!.atWrite = () => k.tools.deny(S, { kind: "access", message: "less" });
  const o = await c.apply(again, YES);
  assert.ok(o.state === "unsure" && o.now === null && o.problem?.kind === "access");
  assert.equal(k.writes(), n + 1);
});

test("unpaired: the client from before is done for good, and one paired anew starts by itself", async () => {
  const k = await setup(), old = k.tools.at(S), r = await reviewed(old), n = k.world.traffic.length;
  k.tools.clear(S);
  assert.equal(kind(await old.look(MACHINE)), "not_paired");
  assert.equal((await old.apply(r, YES)).state, "refused");
  assert.equal(k.world.traffic.length, n);
  assert.notEqual(k.tools.at(S), old);
  assert.equal(kind(await k.tools.at(S).look(MACHINE)), "ok");
});

test("a yes for one desktop does nothing on another, also with the same rule and names", async () => {
  const k = await setup(), r = await reviewed(k.tools.at(S)), n = k.writes();
  assert.equal((await k.tools.at(L).apply(r, YES)).state, "refused");
  assert.equal(k.writes(), n);
});

test("a chat's rules wait for the desktop to say what kind of chat it is, and searching text still works", async () => {
  const k = await setup(), chats = await createMystical({ link: k.link, pairing: k.world.pairing }).desktop(S).chats();
  assert.ok(chats.ok);
  const row = chats.value.sessions.find((c) => c.id === IDS.shortChat)!;
  assert.equal(chatRefOf({ ...row, origin: undefined }), null);
  assert.equal(chatRefOf({ ...row, origin: "mirror:elsewhere" })!.elsewhere, true);
  const found = await k.link.request({ nodeId: S, method: "GET", path: `/node/api/chat-search?session=${IDS.shortChat}&q=the` });
  assert.equal(found.status, 200);
});
