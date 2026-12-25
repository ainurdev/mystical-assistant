/* Does a thrown word COME OUT: in the console, the native error report or on screen? All must pass.
   Whether a handler was GIVEN it is another question, asked by handover.probe.mjs. See README. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { handlers, holds, kinds, ONCE, phases, RECOVERED, release, row, run, S } from "./release.mjs";

test("control: the logs do show the word when React Native is given it", async () => {
  const f = release();
  class Plain extends f.React.Component { state = { down: false }; static getDerivedStateFromError() { return { down: true }; } render() { return this.state.down ? null : this.props.children; } }
  const Bad = () => { throw new Error(S); };
  await f.draw(f.h(Plain, null, f.h(Bad)));
  assert.ok(f.args.some((a) => a.how === "onCaughtError" && a.error), "handler");
  assert.ok(f.H.lines.some((l) => l.s.includes(S)), "console"); assert.ok(f.H.reports.some(holds), "native report");
  const H = handlers(); H.onRecoverableError(new Error(S), {});
  assert.ok(H.lines.some((l) => l.s.includes(S)), "console, by the recovered way");
});

for (const guarded of [false, true]) test(`order: React has put the original in its own error before ${guarded ? "a boundary is asked" : "anything of the app could be, and without a boundary too"}`, async () => {
  const f = release(), value = new Error(S), order = [], Was = globalThis.Error;
  class Asks extends f.React.Component { static getDerivedStateFromError() { order.push("boundary asked"); return {}; } render() { return this.props.children; } }
  let left = 1;
  const Once = () => { if (left-- > 0) { order.push("thrown"); throw value; } return f.h("RCTText", null, "fine"); };
  // Watches React call Error(), and changes nothing in it.
  globalThis.Error = new Proxy(Was, { apply(t, self, a) { if (a[1]?.cause === value) order.push("wrapped by React"); return Reflect.apply(t, self, a); } });
  try { await f.draw(guarded ? f.h(Asks, null, f.h(Once)) : f.h(Once)); } finally { globalThis.Error = Was; }
  assert.deepEqual(order, ["thrown", "wrapped by React", ...(guarded ? ["boundary asked"] : [])]);
  assert.deepEqual(f.args, [{ how: "onRecoverableError", error: true, info: false }]);
  assert.deepEqual(f.texts(), ["fine"]);
});

for (const kind of Object.keys(kinds)) for (const phase of phases) test(`${kind}, ${phase}`, async () => {
  const r = await run(kind, phase);
  console.log(row(`${kind}, ${phase}`, r));
  // It took the way it is meant to test, and the log at its end was there.
  assert.ok(r.threw > 0, "thrown");
  if (phase === ONCE) { assert.ok(r.recovered > 0 && r["recovered lines"] === r.recovered, "the recovered way, to its line in the log"); assert.equal(r.caught, 0); assert.ok(r.fine && r.beside && r.fallback === null, "drawn, no fallback"); }
  else { assert.ok(r.caught > 0 && r["clean lines"] === r.caught && r["clean reports"] === r.caught, "the caught way, to the log and the report"); assert.equal(r.recovered, 0); assert.ok(r.fallback !== null, "a fallback"); assert.equal(r.beside, phase !== "leaving", "only that screen"); }
  for (const k of ["in console", "in report", "on screen", "uncaught"]) assert.equal(r[k], 0, k);
  for (const k of ["looped", "changed"]) assert.equal(r[k], false, k);
});

test("releaseProbe.tsx: every button takes its way, and its own count of handed-over originals is right", async () => {
  const f = release(), was = globalThis.console;
  let App;
  Object.assign(f.modules, { expo: { registerRootComponent: (c) => { App = c; } }, "./src/screenRecovery": f.lib });
  f.reactNative.Button = (p) => f.h("Pressable", { accessibilityLabel: p.title, onPress: p.onPress });
  const lines = (s) => f.H.lines.filter((l) => l.s.includes(s)).length;
  globalThis.console = f.H.console;
  try {
    f.use(fileURLToPath(new URL("releaseProbe.tsx", import.meta.url)));
    await f.draw(f.h(App));
    for (const kind of ["plain", "frozen", "string"]) for (const how of ["render", "effect", "once"]) await f.press(`${kind} ${how}`);
  } finally { globalThis.console = was; }
  const seen = { control: lines("ZQX-control-7731"), clean: lines("A screen failed to draw"), recovered: lines(RECOVERED), arrived: lines("ZQX-recovered-arrived"), original: lines("ZQX-recovered-holds-original"), drawn: lines("ZQX-once-drawn"), word: lines(S) };
  console.log(`releaseProbe: ${JSON.stringify(seen)}`);
  assert.equal(seen.control, 1); assert.ok(seen.clean >= 6); assert.equal(seen.drawn, 3); assert.equal(seen.word, 0);
  assert.ok(seen.recovered >= 3); assert.equal(seen.arrived, seen.recovered);
  assert.equal(seen.original, f.args.filter((a) => a.how === "onRecoverableError" && a.error).length, "it says what the handler was given");
});
