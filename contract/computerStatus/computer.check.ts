/**
 * node --test contract/computerStatus/computer.check.ts
 *
 * answers.json and stops.json are the independent side: the bridge's own code wrote them (real_answers.py).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { age, cantLook, createComputerLooks, explain, facts, headline, readStatus, runsElsewhere, sayProblem, stopWays, wasThen, type ComputerSeen, type ComputerTarget } from "../../shared/computerStatus/index.ts";
import type { Level, LinkRequest, LinkResponse, NodeLink } from "../../shared/node/index.ts";
import { IDS } from "../mock/index.ts";
import { createComputerDemo } from "./mock.ts";

type Body = Record<string, unknown>;
interface Entry { name: string; level: Level; chat: "chat" | "other" | "mirror" | "lost"; status: number; body: Body }
interface StopEntry { name: string; status: number; answer: Body; reviewed: string[] | null; now: string[] | null; still_allowed: number }
const file = <T,>(name: string): T => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")) as T;
const LOG = file<{ answers: Entry[] }>("./answers.json").answers;
const said = (name: string): Body => { const e = LOG.find((x) => x.name === name); assert.ok(e, name); return e.body; };
const seen = (name: string): ComputerSeen => { const s = readStatus(said(name)); assert.ok(s, name); return s; };
const at = (more: Partial<ComputerTarget> = {}): ComputerTarget => ({ nodeId: IDS.studio, chatId: IDS.longChat, level: "admin", turn: null, elsewhere: false, received: false, ...more });
/** A link whose answers come when the test says so. */
function held() {
  const sent: LinkRequest[] = [], ends: ((r: LinkResponse) => void)[] = [];
  const link: NodeLink = { request: (r) => { sent.push(r); return new Promise((ok) => ends.push(ok)); } };
  return { link, sent, answer: (i: number, body: unknown = said("driving"), status = 200) => ends[i]!({ status, body }) };
}

test("the mock answers what the bridge's own code answered", () => {
  const { world, computers } = createComputerDemo(), d = world.desktop(IDS.studio), c = computers.get(IDS.studio)!, from = { deviceId: d.device!.id, route: "lan" as const };
  const ids = { chat: IDS.longChat, other: IDS.shortChat, mirror: IDS.mirrorChat, lost: "9".repeat(32) }, apps = ["Pretend Sheets", "Pretend Notes"];
  for (const e of LOG) {
    d.setLevel(e.level);
    c.mac = e.name !== "not a Mac"; c.appOnline = !/quiet|^at /.test(e.name); c.on.clear(); c.grants.clear(); c.holder = null;
    if (/switched on/.test(e.name)) c.on.add(IDS.longChat);
    if (/allowed|driv|turn ended/.test(e.name)) c.allow(IDS.longChat, apps);
    if (/^driving|drives$/.test(e.name)) c.drive(IDS.longChat, "Tidy the basket", 3);
    const got = d.handle(from, "GET", `/node/api/sessions/${ids[e.chat]}/computer`, undefined), body = got.body as Body;
    // The permissions of an app that went quiet stay in the real answer. Nothing reads them.
    const plain = (b: Body) => (b.app ? { ...b, app: { online: (b.app as Body).online } } : b);
    assert.deepEqual([e.name, got.status, plain(body)], [e.name, e.status, plain(e.body)]);
  }
});

test("why the phone has no Stop: the desktop's isn't bound to the drive that was looked at", () => {
  const stops = file<StopEntry[]>("./stops.json"), s = (name: string) => { const e = stops.find((x) => x.name === name); assert.ok(e, name); return e; };
  const late = s("Stop, after another turn began to drive"), idle = s("Stop, after the drive ended by itself and a turn runs that doesn't drive"), none = s("Stop, with nothing to stop");
  assert.deepEqual([late.reviewed, late.now, late.still_allowed], [["driving"], ["driving", "stopped", "interrupted"], 0]);
  assert.deepEqual([idle.now, idle.still_allowed], [["stopped"], 0]);
  assert.deepEqual(late.answer, idle.answer);
  assert.deepEqual(late.answer, none.answer);
  // The turn's own stop is bound, and leaves the apps allowed: TURN_STOP says both.
  assert.deepEqual([s("The turn's own stop").reviewed, s("The turn's own stop").still_allowed], [["driving", "interrupted"], 1]);
  const old = s("The turn's own stop, after another turn began");
  assert.deepEqual([old.status, old.now], [409, ["driving"]]);
  for (const f of readdirSync(new URL("../../shared/computerStatus/", import.meta.url))) assert.doesNotMatch(readFileSync(new URL(`../../shared/computerStatus/${f}`, import.meta.url), "utf8"), /method: "POST"/, f);
});

test("the reader keeps who drives, and no name", () => {
  assert.deepEqual(seen("driving"), { now: "driving", on: true, apps: 2, actions: 3, appHeard: true });
  assert.deepEqual(seen("another chat drives"), { now: "other", on: false, apps: 0, actions: 0, appHeard: true });
  assert.deepEqual([seen("the turn ended").now, seen("the turn ended").apps], ["free", 2]);
  assert.deepEqual([seen("driving, app quiet").now, seen("driving, app quiet").appHeard], ["driving", false]);
  assert.equal(seen("not a Mac").now, "not_mac");
  assert.equal(readStatus({ ...said("driving"), on: false })?.now, "driving");       // being switched off: still says so
  for (const e of LOG.filter((x) => x.status === 200)) {
    const s = readStatus(e.body)!, look = { now: { seen: s, at: 0 }, before: null, looking: false, problem: null };
    assert.doesNotMatch(JSON.stringify([s, headline(s, "Studio"), explain(s), facts(s, "Studio", "Mine"), stopWays(look, "Studio", "Mine")]), /Pretend|Tidy/, e.name);
  }
});

test("odd answers and ones that contradict themselves show nothing", () => {
  const d = said("driving"), f = said("allowed, not driving");
  for (const b of [null, [], {}, "x", { ...d, app: null }, { ...d, app: {} }, { ...d, driving: 1 }, { ...d, apps: "x" }, { ...d, apps: [1] }, { ...d, apps: [] }, { ...d, actions: 0 }, { ...d, actions: -1 }, { ...d, actions: 1.5 },
    { ...d, busy_with: "x" }, { ...d, available: false }, { ...f, actions: 2 }, { ...f, busy_with: undefined }, { session: {}, turns: [], events: [] }]) assert.equal(readStatus(b), null, JSON.stringify(b));
});

test("one request at a time, a GET, and none without access", async () => {
  const { world, computers } = createComputerDemo(), looks = createComputerLooks(world.link, () => 7);
  await looks.look();
  for (const off of [{ level: "run" as const }, { level: null }, { elsewhere: true }, { received: true }, { chatId: "../x" }]) {
    looks.aim(at(off)); await looks.look();
    assert.deepEqual([looks.get().problem?.kind, looks.get().now], ["not_asked", null]);
    assert.ok(cantLook(at(off)));
  }
  assert.equal(world.traffic.length, 0);
  looks.aim(at({ level: "work" }));
  await Promise.all([looks.look(), looks.look()]);
  assert.deepEqual(world.traffic.map((r) => [r.nodeId, r.method, r.path, r.body]), [[IDS.studio, "GET", `/node/api/sessions/${IDS.longChat}/computer`, undefined]]);
  assert.deepEqual([looks.get().now?.seen.now, looks.get().now?.at], ["driving", 7]);
  assert.deepEqual(computers.get(IDS.studio)!.effects, []);
  assert.ok(runsElsewhere({ origin: "mirror:x" }) && runsElsewhere({ node: '{"id":"x"}' }) && !runsElsewhere({ node: '{"id":""}' }) && !runsElsewhere({ node: "" }));
});

test("the same chat id on two desktops, another turn, leaving and unpairing: late answers are dropped", async () => {
  for (const turnAway of [{ nodeId: IDS.laptop }, { chatId: IDS.shortChat }, { turn: "t2" }, { level: "work" as const }, null, "leave", "forget"] as const) {
    const h = held(), looks = createComputerLooks(h.link);
    looks.aim(at());
    const p = looks.look();
    if (turnAway === "leave") looks.leave(); else if (turnAway === "forget") looks.forget(IDS.studio); else looks.aim(turnAway && at(turnAway));
    h.answer(0); await p;
    assert.deepEqual([looks.get().now, looks.get().before, looks.get().looking], [null, null, false], JSON.stringify(turnAway));
  }
  const h = held(), looks = createComputerLooks(h.link);
  looks.aim(at()); void looks.look();
  looks.aim(at({ nodeId: IDS.laptop }));
  const second = looks.look();
  h.answer(1, said("not a Mac")); h.answer(0); await second;
  assert.equal(looks.get().now?.seen.now, "not_mac");
  assert.equal(looks.about(at()), false);
  looks.forget(IDS.studio);
  assert.ok(looks.get().now, "another desktop's unpairing changes nothing here");
});

test("lost contact keeps the last answer as the past; a refusal keeps nothing", async () => {
  const { world, computers } = createComputerDemo(), looks = createComputerLooks(world.link, () => 7), d = world.desktop(IDS.studio), c = computers.get(IDS.studio)!;
  const good = async () => { world.down.clear(); d.setNetwork("both"); d.setLevel("admin"); d.lacks.clear(); looks.aim(null); looks.aim(at()); await looks.look(); assert.ok(looks.get().now); };
  const lost: [string, () => void][] = [["unreachable", () => { world.down.add("lan"); }], ["unreachable", () => world.lose("reply", () => true)], ["desktop", () => { c.odd = { hello: 1 }; }]];
  for (const [kind, go] of lost) {
    await good(); go(); await looks.look();
    assert.deepEqual([looks.get().problem?.kind, looks.get().now, looks.get().before?.seen.now], [kind, null, "driving"]);
  }
  await good(); world.down.add("lan"); await looks.look(); await looks.look();
  assert.equal(looks.get().before?.at, 7);
  looks.aim(at({ turn: "t2" })); assert.deepEqual([looks.get().now, looks.get().before?.at], [null, 7], "a new turn: the past, not the present");
  await looks.look(); assert.equal(looks.get().before?.seen.now, "driving");
  assert.match(wasThen(looks.get().before!, "Studio", "09:00"), /was driving Studio\. It may still be/);
  assert.equal(stopWays(looks.get(), "Studio", "Mine").length, 3);
  looks.aim(at({ level: "work" })); assert.equal(looks.get().before, null);
  for (const [kind, go] of [["access", () => d.setLevel("run")], ["refused", () => d.setNetwork("off")], ["missing", () => { d.lacks.add("computer"); }]] as [string, () => void][]) {
    await good(); go(); await looks.look();
    assert.deepEqual([looks.get().problem?.kind, looks.get().now, looks.get().before], [kind, null, null]);
    assert.match(sayProblem(looks.get().problem!, "Studio"), /Studio/);
  }
});

test("the steps say what each stop ends, and age turns old", () => {
  const ways = (name: string) => stopWays({ now: { seen: seen(name), at: 0 }, before: null, looking: false, problem: null }, "Studio", "Mine");
  assert.deepEqual(ways("driving").map((w) => /Esc|Stop beside|switch Computer use off/.exec(w.how)?.[0]), ["Esc", "Stop beside", "switch Computer use off"]);
  assert.match(ways("driving")[0]!.ends, /whichever it is/);
  assert.match(ways("driving, app quiet")[0]!.ends, /may not get through/);
  assert.ok(ways("another chat drives").every((w) => !w.how.includes("“Mine”")));
  assert.deepEqual(ways("allowed, not driving").map((w) => w.how.includes("switch Computer use off")), [true]);
  assert.deepEqual([ways("not a Mac"), ways("switched off, app quiet")], [[], []]);
  assert.match(age(0, 29_999), /less than 30/); assert.match(age(0, 30_000), /more than 30 seconds ago.*Check again/);
  assert.match(age(0, 120_000), /2 minutes ago/); assert.match(age(5, 0), /clock changed/);
});
