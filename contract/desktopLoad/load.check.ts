/** A desktop's load on the phone, over the mock desktop and what the bridge's own code answered. No computer is measured. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { age, createDesktopLoads, isOld, lines, problemWords, readLoad, spoken, unsupported, type Measured } from "../../shared/desktopLoad/index.ts";
import type { LinkResponse, NodeLink } from "../../shared/node/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { addLoads, NO_PSUTIL, SAMPLE } from "./mock.ts";

const real = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { levels: Record<string, boolean>; answers: { name: string; body: Record<string, unknown> }[] };
const answer = (name: string) => real.answers.find((a) => a.name === name)!.body;
const values = (body: unknown) => lines(readLoad(body) as Measured, "Studio").map((l) => l.value);

function setup() {
  const world = createMockWorld(demoDesktops());
  for (const n of ["studio", "laptop", "attic"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  const mocks = addLoads(world);
  let now = 1_000_000;
  const loads = createDesktopLoads(world.link, () => now);
  return { world, loads, load: (id: string) => mocks.get(id)!, step: (ms: number) => { now += ms; } };
}
/** A link that answers when told to. */
function held() {
  const waiting: { nodeId: string; ok: (r: LinkResponse) => void; no: (e: unknown) => void }[] = [];
  const link: NodeLink = { request: (r) => new Promise((ok, no) => { waiting.push({ nodeId: r.nodeId, ok, no }); }) };
  return { waiting, loads: createDesktopLoads(link, () => 5) };
}
const YES = { status: 200, body: SAMPLE };

test("unavailable, unknown and 0 are three things", () => {
  assert.deepEqual(values(answer("measured")), ["42% in use", "30% in use"]);
  assert.deepEqual(values(answer("busy"))[0], "97% in use, high");
  assert.deepEqual(readLoad(answer("no psutil")), { kind: "unsupported" }, "its zeros aren't numbers");
  assert.deepEqual(answer("the processor at 0"), answer("the processor can't be measured"), "the desktop says the same for both");
  assert.equal(values(answer("the processor at 0"))[0], "0%, or not measured");
  assert.deepEqual(values(answer("memory can't be measured")), ["42% in use", "Not known"]);
  assert.equal(values(answer("memory at 0 percent"))[1], "0% in use", "a real 0: its total was measured");
  assert.match(unsupported("Studio").title, /can't measure/);
});

test("disk and temperature: a number, not measured, no sensor, or an older Mystical that says nothing of them", () => {
  const more = { disk_free: 23.4, disk_total: 460.4, disk_pct: 95, temp: 51 };
  assert.deepEqual(values({ ...SAMPLE, ...more }), ["42% in use", "30% in use", "95% in use, almost full", "51 °C"]);
  assert.equal(lines(readLoad({ ...SAMPLE, ...more }) as Measured, "Studio")[2]!.sub, "23.4 of 460.4 GB free");
  assert.equal(values({ ...SAMPLE, ...more, cpu: 0 })[0], "0% in use", "one that says its disk sends null for a processor it can't measure");
  assert.deepEqual(values({ ...SAMPLE, ...more, temp: 84 }).at(-1), "84 °C, high");
  assert.deepEqual(values({ ...SAMPLE, disk_free: null, disk_total: null, disk_pct: null, temp: null }), ["42% in use", "30% in use", "Not known", "No sensor"]);
  assert.deepEqual(values(SAMPLE), ["42% in use", "30% in use"], "an older one: no line for what it never sends");
  for (const bad of ["51", NaN, -300, 900]) assert.equal(values({ ...SAMPLE, temp: bad }).at(-1), "Not known", String(bad));
});

test("a malformed answer shows nothing, a partial one what it has", () => {
  for (const b of [null, undefined, "", [], {}, { ...SAMPLE, available: "yes" }, { ...SAMPLE, available: undefined }, { available: true }, { available: true, cpu: "42", mem_pct: 30 }]) assert.equal(readLoad(b), null, JSON.stringify(b));
  for (const cpu of [null, "42", NaN, Infinity, -1, 101]) assert.deepEqual(values({ ...SAMPLE, cpu }), ["Not known", "30% in use"], String(cpu));
  for (const more of [{ mem_pct: null }, { mem_pct: 130 }, { mem_total: -4 }, { mem_total: "31" }, { mem_total: Infinity }]) assert.equal((readLoad({ ...SAMPLE, ...more }) as Measured).memory, null, JSON.stringify(more));
  const { cpu: _c, ...noCpu } = SAMPLE, { mem_total: _t, ...noTotal } = SAMPLE, { mem_pct: _p, ...noPercent } = SAMPLE;
  assert.deepEqual([noCpu, noTotal, noPercent].map(values), [["Not known", "30% in use"], ["42% in use", "Not known"], ["42% in use", "Not known"]], "a field that isn't there is no 0");
  assert.deepEqual(readLoad(SAMPLE), { kind: "measured", cpu: 42, memory: { percent: 30, total: 31.2 } }, "no host, processes, network or load average");
});

test("nothing is asked until a tap, then one read of the one desktop, at every level", async () => {
  assert.deepEqual(real.levels, { "GET run": true, "GET work": true, "GET admin": true, "POST run": false, "POST work": false, "POST admin": true });
  const { world, loads, load } = setup();
  assert.equal(await loads.ask(), false, "no sheet is open");
  loads.aim(IDS.studio);
  assert.equal(world.traffic.length, 0);
  const two = [loads.ask(), loads.ask()];
  assert.deepEqual(await Promise.all(two), [true, false], "a second tap while it asks does nothing");
  assert.deepEqual(world.traffic.map((r) => [r.nodeId, r.method, r.path]), [[IDS.studio, "GET", "/node/api/sysinfo"]]);
  for (const level of ["run", "work", "admin"] as const) { world.desktop(IDS.studio).setLevel(level); assert.equal(await loads.ask(), true, level); }
  assert.equal(load(IDS.laptop).asked + load(IDS.attic).asked, 0);
});

test("a late answer belongs to nobody: another desktop, unpaired, closed", async () => {
  const { waiting, loads } = held();
  loads.aim("a");
  let asked = loads.ask();
  loads.aim("b");
  const other = loads.ask();
  waiting[0]!.ok(YES);
  assert.equal(await asked, false);
  assert.deepEqual([loads.get().nodeId, loads.get().last, loads.get().asking], ["b", null, true], "b still waits for its own");
  waiting[1]!.ok({ status: 200, body: NO_PSUTIL });
  assert.equal(await other, true);
  assert.equal(loads.get().last!.reading.kind, "unsupported");

  for (const [end, stays] of [[() => loads.forget("b"), false], [() => loads.forget(null), false], [() => loads.leave(), true]] as const) {
    asked = loads.ask(); waiting.at(-1)!.ok(YES); await asked;
    const before = loads.get().last;
    asked = loads.ask(); end(); waiting.at(-1)!.ok({ status: 200, body: { ...SAMPLE, cpu: 77 } });
    assert.equal(await asked, false);
    assert.deepEqual(loads.get(), { nodeId: "b", asking: false, last: stays ? before : null, problem: null });
  }
  asked = loads.ask(); loads.leave(); waiting.at(-1)!.no(new Error("closed by the app"));
  await asked;
  assert.equal(loads.get().problem, null, "the app closed it itself");
  loads.forget("a");
  assert.notEqual(loads.get().last, null, "another one's pairing ended");
});

test("an old answer that comes during or after a newer question restores nothing", async () => {
  const OLD = { status: 200, body: { ...SAMPLE, cpu: 77 } }, DENIED = { status: 403, body: { error: "made up" } };
  const UNPAIRED = { status: 401, body: { why: "unpaired" } };
  const between: [string, (l: ReturnType<typeof held>["loads"]) => void, LinkResponse, string | undefined][] = [
    ["access denied", (l) => l.leave(), DENIED, "access"],
    ["unpaired there", (l) => l.leave(), UNPAIRED, "refused"],
    ["paired anew", (l) => { l.forget("a"); l.aim("a"); }, YES, undefined],
    ["to another desktop and back", (l) => { l.aim("b"); l.aim("a"); }, YES, undefined],
  ];
  for (const [name, change, newer, problem] of between) for (const oldFirst of [true, false]) {
    const { waiting, loads } = held();
    loads.aim("a");
    const first = loads.ask();
    change(loads);
    const second = loads.ask();
    assert.deepEqual(waiting.map((w) => w.nodeId), ["a", "a"], name);
    if (oldFirst) {
      waiting[0]!.ok(OLD);
      assert.equal(await first, false, name);
      assert.deepEqual(loads.get(), { nodeId: "a", asking: true, last: null, problem: null }, `${name}: the newer question still waits`);
    }
    waiting[1]!.ok(newer);
    assert.equal(await second, newer === YES, name);
    const then = loads.get();
    if (!oldFirst) { waiting[0]!.ok(OLD); assert.equal(await first, false, name); }
    assert.equal(loads.get(), then, `${name}: nothing changed after it`);
    assert.equal(then.problem?.kind, problem, name);
    assert.deepEqual(then.last?.reading, newer === YES ? readLoad(SAMPLE) : undefined, name);
  }
});

test("on the screen only the button asks", () => {
  const code = readFileSync(new URL("../../mobile/src/desktopLoad/DesktopLoad.tsx", import.meta.url), "utf8");
  assert.equal(code.match(/loads\.ask\(/g)?.length, 1);
  assert.equal(code.match(/(?<![\w.])ask\(\)/g)?.length, 2, "its definition and one use");
  assert.match(code, /<Button [^\n]* onPress=\{\(\) => void ask\(\)\} \/>/);
});

test("out of touch keeps the last reading as old; a refusal keeps nothing", async () => {
  const { world, loads, load, step } = setup();
  loads.aim(IDS.studio);
  const kind = () => loads.get().problem?.kind;
  await loads.ask();
  const first = loads.get().last!;
  step(40_000);
  world.down.add("lan");
  assert.equal(await loads.ask(), false);
  assert.deepEqual([kind(), loads.get().last], ["unreachable", first], "and no other desktop was asked");
  assert.ok(isOld(first.at, first.at + 40_000));
  world.down.delete("lan");
  for (const [status, body, want] of [[502, SAMPLE, "desktop"], [200, { available: 1 }, "unreadable"]] as const) {
    Object.assign(load(IDS.studio), { status, body });
    await loads.ask();
    assert.deepEqual([kind(), loads.get().last], [want, first]);
    assert.doesNotMatch(JSON.stringify(problemWords(loads.get().problem!, "Studio")), /made up/);
  }
  for (const [status, want] of [[403, "access"], [404, "not_found"]] as const) {
    Object.assign(load(IDS.studio), { status: 200, body: SAMPLE });
    assert.equal(await loads.ask(), true);
    assert.equal(kind(), undefined, "a new reading ends the trouble");
    load(IDS.studio).status = status;
    await loads.ask();
    assert.deepEqual([kind(), loads.get().last], [want, null]);
  }
  load(IDS.studio).status = 200;
  await loads.ask();
  world.impostors.add(IDS.studio);
  await loads.ask();
  assert.deepEqual([kind(), loads.get().last], ["wrong_machine", null]);
  world.impostors.delete(IDS.studio);
  await loads.ask();
  world.desktop(IDS.studio).removeDevice();
  await loads.ask();
  const p = loads.get().problem!;
  assert.deepEqual([p.kind, p.kind === "refused" && p.why, loads.get().last, problemWords(p, "Studio")], ["refused", "unpaired", null, null]);
  assert.ok(world.traffic.every((r) => r.nodeId === IDS.studio && r.method === "GET"));
});

test("the age is said, from when it was asked, and no word calls a desktop idle", () => {
  assert.deepEqual([0, 29_000, 30_000, 59_000, 60_000, 7_200_000, 200_000_000].map((ms) => age(0, ms)), [
    "Read just now.", "Read less than 30 seconds ago.", "Read less than a minute ago. It may be different now.", "Read less than a minute ago. It may be different now.",
    "Read 1 min ago. It may be different now.", "Read 2 h ago. It may be different now.", "Read 2 days ago. It may be different now."]);
  assert.match(age(10_000, 0), /clock was changed/);
  assert.equal(isOld(10_000, 0), true);
  assert.equal(spoken(readLoad(SAMPLE) as Measured, "Studio"), "Studio. Processor: 42% in use. Memory: 30% in use.");
  for (const cpu of [0, 1, 85]) assert.doesNotMatch(JSON.stringify(lines({ kind: "measured", cpu, memory: null }, "Studio")), /idle|free|high/i);
});
