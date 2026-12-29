/** The weather at a desktop's saved place, over the mock desktops and what the bridge's own code answered. No weather service is asked. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { age, before, closed, createDesktopWeather, isOld, lines, none, OLD_MS, problemWords, readWeather, spoken, undated, type Weather } from "../../shared/desktopWeather/index.ts";
import type { Level, LinkResponse, NodeLink } from "../../shared/node/index.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "../navigation/app.ts";
import { addWeather, NONE, PARTIAL, SAMPLE } from "./mock.ts";

const real = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { levels: Record<string, string[]>; answers: { name: string; body: Record<string, unknown> }[] };
const answer = (name: string) => real.answers.find((a) => a.name === name)!.body;
const read = (b: unknown): Weather => { const w = readWeather(b); assert.equal(w?.kind, "weather"); return w as Weather; };
const values = (b: unknown) => lines(read(b), "Studio").slice(1).map((l) => l.value);
const YES = { status: 200, body: SAMPLE }, S = IDS.studio, L = IDS.laptop;

function setup() {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  for (const n of ["studio", "laptop", "attic"] as const) world.pairNow(IDS[n], DEMO_PAIRING[n].grant);
  const mocks = addWeather(world), known = new Map<string, Level>([[S, "admin"], [L, "admin"]]);
  let now = 1_000_000;
  const book = createDesktopWeather(world.link, (id) => known.get(id) === "admin", () => now);
  return { world, book, known, at: (id: string) => mocks.get(id)!, step: (ms: number) => { now += ms; } };
}
/** A link that answers when told to. */
function held() {
  const waiting: { nodeId: string; ok: (r: LinkResponse) => void; no: (e: unknown) => void }[] = [], may = { be: true };
  const link: NodeLink = { request: (r) => new Promise((ok, no) => { waiting.push({ nodeId: r.nodeId, ok, no }); }) };
  return { waiting, may, book: createDesktopWeather(link, () => may.be, () => 5) };
}

test("W01 what the desktop really answers is read, and what it left out isn't made up", () => {
  assert.deepEqual(values(answer("weather")), ["11 °C, overcast", "14 °C, 7 °C", "12 km/h", "80%", "07:12 and 17:21"]);
  assert.deepEqual(values(answer("Fahrenheit")).slice(0, 3), ["52 °F, overcast", "14 °F, 7 °F", "8 mph"]);
  assert.deepEqual(values(answer("nothing about now")), ["Not known", "14 °C, 7 °C", "Not known", "Not known", "07:12 and 17:21"], "its zeros and CLEAR aren't weather");
  assert.deepEqual(values(answer("nothing about the day")), ["11 °C, overcast", "Not known", "12 km/h", "80%"]);
  assert.equal(readWeather(answer("nothing at all")), null);
  assert.equal(values(answer("an unknown sky"))[0], "11 °C, sky not known");
  assert.equal(values(answer("0 degrees"))[0], "0 °C, clear", "a real 0, without a minus");
  assert.equal(readWeather(answer("the service failed and there is nothing older"))!.kind, "none");
  assert.deepEqual(answer("the service failed after 10 minutes"), answer("weather"), "an old answer isn't marked, so every reading says that");
  assert.match(undated("Studio"), /doesn't say how old/);
});

test("W02 the place is the desktop's, and a position is never shown", () => {
  const place = (loc: unknown) => read({ ...SAMPLE, loc }).place;
  const first = lines(read(SAMPLE), "Studio")[0]!;
  assert.deepEqual([first.name, first.value], ["Place saved on Studio", "Mocktown, Made-up Region, NL"]);
  assert.doesNotMatch(first.sub!, /nobody/);
  const own = lines(read(answer("a place nobody chose")), "Studio")[0]!;
  assert.equal(own.value, "San Francisco");
  assert.match(own.sub!, /perhaps nobody chose it/);
  assert.equal(place("ST. MOCK-TOWN, NL"), "St. Mock-Town, NL");
  assert.equal(place("a\u202eb\u0000\n c"), "a b c");
  for (const x of ["52.3702, 4.8952", "Home 52.37,4.89", "52°22'N 4°53'E", "52, 4", "—", "", null, 7, {}]) assert.equal(place(x), null, String(x));
  assert.equal([...place("x".repeat(5000))!].length, 80);
  assert.doesNotMatch(JSON.stringify(read(SAMPLE)), /Pretend/, "nor its time zone");
});

test("W03 odd values and units are not known, one by one", () => {
  for (const b of [null, undefined, "", [], {}, { ...SAMPLE, available: "yes" }, { available: true }]) assert.equal(readWeather(b), null, JSON.stringify(b));
  for (const temp of [null, "11", NaN, Infinity, 71, -101]) assert.equal(values({ ...SAMPLE, temp })[0], "Temperature not known, overcast", String(temp));
  for (const unit of ["K", "", null, "<b>"]) assert.deepEqual(values({ ...SAMPLE, unit }).slice(0, 2), ["Temperature not known, overcast", "Not known"], String(unit));
  for (const cond of ["<b>", "—", "clear", 3, "X".repeat(99)]) assert.equal(values({ ...SAMPLE, cond })[0], "11 °C, sky not known");
  for (const wind of ["12 knots", "—", "-1 km/h", 12]) assert.equal(values({ ...SAMPLE, wind })[2], "Not known");
  for (const hum of ["0%", "101%", "80", 80]) assert.equal(values({ ...SAMPLE, hum })[3], "Not known");
  assert.equal(values({ ...SAMPLE, lo: null })[1], "14 °C, low not known");
  assert.equal(values({ ...SAMPLE, hi: 1 })[1], "Not known", "a high below the low");
  for (const sunset of ["25:00", null, undefined, "7:12"]) assert.equal(values({ ...SAMPLE, sunset }).length, 4);
});

test("W04 nothing is asked until a tap, then one read of the one desktop, at full access only", async () => {
  assert.deepEqual(real.levels, { "GET weather": ["admin"], "GET weather/search": ["admin"], "POST weather/place": ["admin"], "POST weather/unit": ["admin"] });
  const { world, book, known, at } = setup();
  assert.equal(await book.ask(), false, "no sheet is open");
  book.aim(S);
  assert.equal(world.traffic.length, 0);
  assert.deepEqual(await Promise.all([book.ask(), book.ask()]), [true, false], "a second tap while it asks does nothing");
  assert.deepEqual(world.traffic.map((r) => [r.nodeId, r.method, r.path, r.body ?? null]), [[S, "GET", "/node/api/weather", null]]);
  for (const level of ["run", "work", undefined] as const) {
    if (level) known.set(S, level); else known.delete(S);
    assert.equal(await book.ask(), false);
    assert.equal(book.get().last, null);
  }
  assert.equal(world.traffic.length, 1);
  assert.equal(at(L).asked + at(IDS.attic).asked, 0);
});

test("W05 lowered access takes the reading, and the desktop's refusal counts at once", async () => {
  const { world, book, known } = setup();
  book.aim(S); await book.ask();
  world.desktop(S).setLevel("work");               // the app hasn't heard of it yet
  assert.equal(await book.ask(), false);
  assert.deepEqual([book.get().problem!.kind, book.get().last], ["access", null]);
  world.desktop(S).setLevel("admin"); await book.ask();
  known.set(S, "run"); book.forget(S);
  assert.deepEqual(book.get(), { nodeId: S, asking: false, last: null, problem: null });
  for (const body of [YES, { status: 500, body: null }]) {
    const { waiting, may, book: b } = held();
    b.aim("a");
    let asked = b.ask(); waiting[0]!.ok(YES); assert.equal(await asked, true);
    asked = b.ask(); may.be = false; waiting[1]!.ok(body);
    assert.equal(await asked, false);
    assert.equal(b.get().last, null, "lowered while it was on its way, and nobody said so");
  }
});

test("W06 a late answer belongs to nobody: another desktop, forgotten, closed, asked again", async () => {
  const { waiting, book } = held(), OLD = { status: 200, body: { ...SAMPLE, temp: 33 } };
  book.aim("a");
  let asked = book.ask();
  book.aim("b");
  const other = book.ask();
  waiting[0]!.ok(OLD);
  assert.equal(await asked, false);
  assert.deepEqual([book.get().nodeId, book.get().last, book.get().asking], ["b", null, true], "b still waits for its own");
  waiting[1]!.ok(YES);
  assert.equal(await other, true);
  for (const [end, stays] of [[() => book.leave(), true], [() => book.forget("b"), false], [() => book.forget(null), false], [() => { book.aim("a"); book.aim("b"); }, false]] as const) {
    asked = book.ask(); waiting.at(-1)!.ok(YES); await asked;
    const last = book.get().last;
    asked = book.ask(); end(); waiting.at(-1)!.ok(OLD);
    assert.equal(await asked, false);
    assert.deepEqual(book.get(), { nodeId: "b", asking: false, last: stays ? last : null, problem: null });
  }
  asked = book.ask(); book.leave();
  const again = book.ask();
  waiting.at(-1)!.ok({ status: 403, body: {} }); await again;
  waiting.at(-2)!.ok(OLD); assert.equal(await asked, false);
  assert.deepEqual([book.get().problem!.kind, book.get().last], ["access", null]);
  asked = book.ask(); book.leave(); waiting.at(-1)!.no(new Error("closed by the app")); await asked;
  assert.equal(book.get().problem, null, "the app closed it itself");
});

test("W07 out of touch keeps the reading with its age; a refusal or another machine keeps nothing", async () => {
  const { world, book, at, step } = setup(), kind = () => book.get().problem?.kind;
  book.aim(S); await book.ask();
  const first = book.get().last!;
  step(OLD_MS); world.down.add("lan");
  assert.equal(await book.ask(), false);
  assert.deepEqual([kind(), book.get().last], ["unreachable", first]);
  world.down.delete("lan");
  for (const [status, body, want, stays] of [[502, SAMPLE, "desktop", true], [200, { available: 1 }, "unreadable", true], [404, SAMPLE, "not_found", false], [403, SAMPLE, "access", false]] as const) {
    Object.assign(at(S), { status, body });
    await book.ask();
    assert.deepEqual([kind(), book.get().last], [want, stays ? first : null]);
    assert.doesNotMatch(JSON.stringify([book.get(), problemWords(book.get().problem!, "Studio")]), /made up|52\.37/, "none of its own words");
  }
  Object.assign(at(S), { status: 200, body: SAMPLE }); await book.ask();
  assert.equal(kind(), undefined);
  world.impostors.add(S); await book.ask();
  assert.deepEqual([kind(), book.get().last], ["wrong_machine", null]);
  world.impostors.delete(S); await book.ask();
  world.desktop(S).removeDevice(); await book.ask();
  assert.deepEqual([kind(), book.get().last], ["refused", null]);
  assert.ok(world.traffic.every((r) => r.nodeId === S && r.method === "GET" && r.path === "/node/api/weather"));
});

test("W08 the words say whose place, what goes outside, and how old", () => {
  assert.match(before("Studio"), /place saved on Studio, not for where this phone is.*Studio may send that place to Open-Meteo/);
  assert.deepEqual([closed("admin", "Studio"), /full access/.test(closed("work", "Studio")!), /hasn't said/.test(closed(null, "Studio")!)], [null, true, true]);
  assert.match(none({ kind: "none", place: "Mocktown", builtIn: false }, "Studio").body, /for Mocktown.*10 minutes/);
  assert.deepEqual([0, 61_000, OLD_MS, 7_200_000, 200_000_000].map((ms) => age(0, ms, "Studio")), ["Studio was asked just now.", "Studio was asked 1 min ago.",
    "Studio was asked 10 min ago. The weather may be different now.", "Studio was asked 2 h ago. The weather may be different now.", "Studio was asked 2 days ago. The weather may be different now."]);
  assert.match(age(10_000, 0, "Studio"), /clock was changed/);
  assert.ok(isOld(10_000, 0) && !isOld(0, OLD_MS - 1));
  assert.match(spoken(read(PARTIAL), "Studio"), /^Place saved on Studio: Mocktown.*Weather: Not known.*doesn't say how old/);
});

/** The view itself, on React Native's own renderer (contract/navigation/app.ts). Nothing has a size there. */
async function drawn(t: TestContext) {
  const world = twinWorld(), mocks = addWeather(world), x = createAppHarness(world), known: Record<string, Level | null> = { [S]: "admin", [L]: "admin" };
  t.after(() => x.end());
  const h = x.React.createElement, { DesktopWeather } = x.use<{ DesktopWeather: unknown }>("../../mobile/src/desktopWeather/index.ts");
  const { LookProvider } = x.use<{ LookProvider: unknown }>("../../mobile/src/sidebar/look.tsx"), { THEMES, themeOf } = x.use<typeof import("../../shared/themes/index.ts")>("../../shared/themes/index.ts");
  const book = createDesktopWeather(world.link, (id) => known[id] === "admin");
  const show = (nodeId: string, desktop: string, more: { removed?: boolean; light?: boolean } = {}) => x.show(h(LookProvider, { theme: themeOf(THEMES.find((k) => k.light === !!more.light)!.key) }, h(DesktopWeather, { weathers: book, nodeId, desktop, level: known[nodeId], removed: more.removed })));
  return { x, world, mocks, known, book, show, asked: () => world.traffic.filter((r) => r.path.includes("weather")).length, all: () => x.texts().join("\n") };
}

test("W09 drawn: the warning stands there before the tap, one tap asks once, and each fact is one spoken label", async (t) => {
  const k = await drawn(t);
  for (const light of [false, true]) { await k.show(S, "Studio", { light }); assert.match(k.all(), /Weather for Studio's place[^]*may send that place to Open-Meteo[^]*Check weather/); }
  assert.equal(k.asked(), 0, "opening it sends nothing");
  await k.x.tap("Check weather");
  await k.x.until(() => k.x.has("Check weather again"), "the reading");
  assert.equal(k.asked(), 1);
  assert.match(k.all(), /Mocktown[^]*11 °C, overcast[^]*asked just now[^]*doesn't say how old[^]*Open-Meteo/);
  assert.ok(k.x.nodes().some((n) => n.props["accessibilityLabel"] === "Weather. 11 °C, overcast" && n.props["accessible"]));
  assert.equal(k.x.said.length, 1);
  assert.equal(await k.x.back(), false, "it takes no Back of its own: the sheet has it");
  k.mocks.get(S)!.body = NONE;
  await k.x.tap("Check weather again"); await k.x.until(() => k.x.sees("Studio has no weather now"), "that there is none");
  assert.doesNotMatch(k.all(), /11 °C|OFFLINE/);
});

test("W10 drawn: another desktop, lower access and an unpaired one show nothing of before", async (t) => {
  const k = await drawn(t);
  await k.show(S, "Studio"); await k.x.tap("Check weather"); await k.x.until(() => k.x.sees(/11 °C/), "Studio's");
  k.mocks.get(L)!.body = { ...SAMPLE, loc: "Otherville", temp: 21 };
  await k.show(L, "Laptop");
  assert.doesNotMatch(k.all(), /11 °C|Mocktown|Studio/);
  assert.equal(k.asked(), 1, "turning to it asks nothing");
  await k.x.tap("Check weather"); await k.x.until(() => k.x.sees(/21 °C/), "Laptop's");
  assert.match(k.all(), /Place saved on Laptop[^]*Otherville/);
  k.known[L] = "work"; await k.show(L, "Laptop");
  assert.match(k.all(), /needs full access to Laptop/);
  assert.doesNotMatch(k.all(), /21 °C|Otherville/);
  assert.ok(!k.x.has(/^Check weather/));
  assert.equal(k.book.get().last, null);
  k.known[L] = null; await k.show(L, "Laptop"); assert.match(k.all(), /hasn't said yet/);
  k.known[L] = "admin"; await k.show(L, "Laptop"); assert.ok(k.x.has("Check weather"), "asked anew, not remembered");
  await k.show(S, "Studio", { removed: true });
  assert.equal(k.all(), "");
  assert.equal(k.asked(), 2);
});

test("W11 drawn: in the background an answer on its way is dropped, and coming back asks nothing", async (t) => {
  const k = await drawn(t), send = k.world.link.request.bind(k.world.link);
  let go = () => {};
  k.world.link.request = async (r) => { const got = await send(r); if (r.path.includes("weather")) await new Promise<void>((ok) => { go = ok; }); return got; };
  await k.show(S, "Studio"); await k.x.tap("Check weather");
  assert.ok(k.x.has("Asking Studio…") && k.x.grab("Asking Studio…") === null);
  await k.x.appState("background"); go(); await k.x.settle(); await k.x.appState("active");
  assert.deepEqual([k.book.get().last, k.asked(), k.x.said.length], [null, 1, 0]);
  assert.ok(k.x.has("Check weather"));
});
