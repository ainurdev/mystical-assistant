// Run: node bridge/dashboard/web/src/lib/butlertone.check.ts
// A Butler's colour: one the palette has, furthest from both its roles.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { butlerTone } from "./butlertone.ts";

const base = { purple: "#b9a6ff", info: "#6fb5ff", ok: "#8fd9a8", warn: "#e3c279", err: "#e0897a" };

test("never your colour nor what waits on you", () => {
  // AURORA: teal is you, violet waits on you: the warm warn sits furthest from both.
  assert.equal(butlerTone({ ...base, acc: "#7fe9d8", ask: "#b9a6ff" }), base.warn);
  // FLINT EMBER: orange is you, magenta waits: a cool colour.
  const t = butlerTone({ ...base, acc: "#ff8a3d", ask: "#ff4fa3" });
  assert.ok([base.info, base.ok].includes(t));
});

test("never err, which means broken", () => {
  for (const acc of ["#7fe9d8", "#ff8a3d", "#6bbf8a", "#7fb0e0"]) {
    assert.notEqual(butlerTone({ ...base, acc, ask: "#b9a6ff" }), base.err);
  }
});

test("a grey role leaves the pick to the other one", () => {
  // VOID: white is you, so only the violet ask counts: the warm warn sits furthest from it.
  assert.equal(butlerTone({ ...base, acc: "#f4f7f6", ask: "#c084fc" }), base.warn);
});

test("a palette missing colours still gets one", () => {
  assert.equal(butlerTone({ acc: "#7fe9d8", ask: "#b9a6ff", purple: "#b9a6ff" }), "#b9a6ff");
  assert.equal(butlerTone({ acc: "#7fe9d8", ask: "#b9a6ff" }), "#7fe9d8");
});
