/* STRICT, and RED today: is a handler of React Native ever GIVEN a thrown word, in the error, its
   `cause` or the info beside it? Whether it then comes out is asked by output.probe.mjs.
   No case is excused here. README, "What a handler is given", says which fail and why. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { kinds, ONCE, phases, row, run } from "./release.mjs";

for (const kind of Object.keys(kinds)) for (const phase of phases) test(`${kind}, ${phase}`, async () => {
  const r = await run(kind, phase);
  console.log(row(`${kind}, ${phase}`, r));
  assert.ok(r[phase === ONCE ? "recovered" : "caught"] > 0, "no handler was reached: this proves nothing");
  assert.equal(r["in error"], 0, "a handler was given the original in its error");
  assert.equal(r["in info"], 0, "a handler was given the original in its info");
});
