/* The weather at a desktop's place, in the app itself (app.ts says what is real in here): when it is asked, of whom, and what goes. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addWeather } from "../desktopWeather/mock.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, ASK = "Check weather", AGAIN = "Check weather again";

async function sheet(t: TestContext, to: string) {
  const world = twinWorld(), weather = addWeather(world), x = createAppHarness(world);
  world.desktop(L).setLevel("admin"); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Settings"), "the sidebar"); await x.tap("Settings");
  const open = async (name: string) => { await x.until(() => x.has(new RegExp(`^${name}\\. `)), name); await x.tap(new RegExp(`^${name}\\. `)); await x.until(() => x.sees(new RegExp(`Weather for ${name}'s place`)), `${name}'s weather`); };
  const back = async () => { assert.equal(await x.back(), true); await x.until(() => x.has(/^Laptop\. /), "the settings"); };
  const asked = () => world.traffic.filter((r) => /weather/.test(r.path)).map((r) => `${r.nodeId === S ? "Studio" : r.nodeId === L ? "Laptop" : r.nodeId} ${r.method} ${r.path}`);
  await open(to);
  return { x, world, weather, open, back, asked };
}
const ONE = "Studio GET /node/api/weather";

test("the sheet asks nothing, says who may hear of the place, and one press is one question to that desktop", async (t) => {
  const { x, asked, weather } = await sheet(t, "Studio");
  assert.ok(x.sees(/Open-Meteo/)); assert.deepEqual(asked(), []);
  await x.tap(ASK, 2); await x.until(() => x.sees(/Mocktown, Made-up Region/), "the weather");
  assert.deepEqual(asked(), [ONE]); assert.ok(x.sees("11 °C") || x.sees(/11 ?°C/));
  await x.appState("background"); await x.appState("active"); await x.refresh();
  assert.deepEqual(asked(), [ONE], "coming back asks nothing");
  assert.equal(weather.get(L)!.asked, 0); assert.equal(x.writes().length, 0);
});

test("less access and a removal take the reading and the button, and a kept press asks nothing", async (t) => {
  for (const change of ["work", "run", "removed"] as const) {
    const { x, world, asked } = await sheet(t, "Studio");
    await x.tap(ASK); await x.until(() => x.has(AGAIN), "a reading"); const kept = x.grab(AGAIN)!;
    if (change === "removed") world.desktop(S).removeDevice(); else world.desktop(S).setLevel(change);
    await x.refresh(); await x.until(() => !x.has(AGAIN), "the button to go");
    assert.ok(!x.sees(/Mocktown/), change); kept(); await x.settle();
    assert.deepEqual(asked(), [ONE], `${change}: a press from before`);
  }
});

test("an answer that comes late, after another desktop's sheet or less access, shows nowhere", async (t) => {
  for (const how of ["Laptop", "work"] as const) {
    const { x, world, open, back, asked } = await sheet(t, "Studio");
    const link = world.link as { request: (r: { path: string }) => Promise<unknown> }, ask = link.request.bind(link); let go = () => {}; const gate = new Promise<void>((ok) => { go = ok; });
    link.request = async (r) => { const got = await ask(r); if (/weather/.test(r.path)) await gate; return got; };
    await x.tap(ASK); await x.settle(); assert.deepEqual(asked(), [ONE]);
    if (how === "Laptop") { await back(); await open("Laptop"); } else { world.desktop(S).setLevel("work"); await x.refresh(); }
    go(); await x.settle(); await x.settle();
    assert.ok(!x.sees(/Mocktown/), how); assert.deepEqual(asked(), [ONE]);
    if (how === "Laptop") assert.ok(x.has(ASK), "Laptop wasn't asked yet");
  }
});
