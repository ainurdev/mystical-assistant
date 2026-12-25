/* What the phone keeps of the desktop's effects, and that they leave text readable. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast, THEMES } from "../themes/index.ts";
import { afterPick, BAND, drawn, GLOW, LINE, linePath, NO_EFFECTS, REST_AFTER_MS, runSweep, toEffects } from "./index.ts";

const ALL = { scanlines: true, sweep: true, glow: true };

test("a stored value: only a plain yes is on", () => {
  for (const v of [null, undefined, "x", 3, [], {}, { scanlines: "true", sweep: 1, glow: null }]) assert.deepEqual(toEffects(v), NO_EFFECTS);
  assert.deepEqual(toEffects({ scanlines: true, sweep: "no", extra: 1 }), { scanlines: true, sweep: false, glow: false });
  assert.deepEqual(toEffects(JSON.parse(JSON.stringify(ALL))), ALL);
});

test("picking a theme does what the desktop does", () => {
  const mine = { ...ALL, sweep: false };
  assert.deepEqual(afterPick(NO_EFFECTS, "flint", "aurora"), ALL);
  assert.equal(afterPick(mine, "aurora", "aurora"), mine);
  assert.equal(afterPick(mine, "aurora", "pebble"), mine);
  assert.deepEqual(drawn(mine, "aurora", false), mine);
  for (const f of ["claude", "flint", "pebble", "middle-earth"] as const) assert.deepEqual(drawn(ALL, f, false), NO_EFFECTS);
  assert.deepEqual(drawn(ALL, "aurora", true), NO_EFFECTS);
});

test("lines are whole pixels, evenly apart, inside the screen", () => {
  for (const density of [1, 1.5, 2, 2.625, 3, 3.5]) {
    const at = [...linePath(915, 8, density).matchAll(/M0 ([\d.]+)h8v([\d.]+)/g)].map((m) => [+m[1]! * density, +m[2]! * density] as const);
    assert.ok(at.length > 150 && at.length < 250);
    const step = Math.round(at[1]![0] - at[0]![0]);
    for (const [i, [y, thick]] of at.entries()) {
      assert.ok(Math.abs(y - Math.round(y)) < 0.01 && Math.abs(thick - Math.round(thick)) < 0.01);
      if (i) assert.equal(Math.round(y - at[i - 1]![0]), step);
      assert.ok(y >= 0 && y + thick <= 915 * density + 0.01);
    }
  }
  for (const h of [0, -1, NaN, Infinity]) assert.equal(linePath(h, 8, 2), "");
});

test("text keeps its contrast under the lines, the band and the glow", () => {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const over = (top: string, a: number, under: string) => "#" + rgb(under).map((u, i) => Math.round(rgb(top)[i]! * a + u * (1 - a)).toString(16).padStart(2, "0")).join("");
  const glass = THEMES.filter((t) => t.family === "aurora");
  assert.equal(glass.length, 6);
  assert.ok(glass.every((t) => !t.light && !t.twin));
  for (const { key, pal } of glass) for (const ground of [pal.canvas, pal.panel, pal.panel2]) {
    for (const ink of [pal.txb, pal.txh, pal.tx, pal.txm, pal.txd, pal.ask, pal.err]) {
      const plain = contrast(ink, ground);
      const lit = contrast(over("#000000", LINE.alpha, over(pal.acc, BAND.alpha, ink)), over("#000000", LINE.alpha, over(pal.acc, BAND.alpha, ground)));
      // On the worst row, the line under the middle of the band.
      assert.ok(lit >= Math.min(plain, 4.5), `${key} ${ink} on ${ground}: ${plain.toFixed(2)} to ${lit.toFixed(2)}`);
    }
    assert.ok(contrast(pal.txb, over(pal.acc, GLOW.alpha, ground)) >= 4.5, `${key}: a title in its glow`);
  }
});

/** A clock and a band that the test moves. */
function stand() {
  let now = 0, done: ((f: boolean) => void) | null = null;
  const seen = { passes: 0, cuts: 0, on: false };
  const run = runSweep({
    now: () => now, show: (on) => { seen.on = on; },
    pass(d) { seen.passes++; done = d; return () => { seen.cuts++; const f = done; done = null; f?.(false); }; },
  });
  return { seen, run, wait(ms: number) { now += ms; }, finish(ms: number = BAND.passMs) { now += ms; const f = done; done = null; f?.(true); } };
}

test("the sweep goes on while touched, rests after 20 s, and a touch wakes it", () => {
  const s = stand();
  let n = 0;
  while (s.seen.on && n++ < 20) s.finish();
  assert.equal(s.seen.passes, Math.ceil(REST_AFTER_MS / BAND.passMs));
  s.wait(60_000);
  assert.equal(s.seen.on, false);
  s.run.touch(); s.run.touch();
  assert.deepEqual([s.seen.passes, s.seen.on], [4, true]);
  s.run.end(); s.run.end(); s.run.touch();
  assert.deepEqual(s.seen, { passes: 4, cuts: 1, on: false });
});

test("a pass that ends at once isn't tried again and again", () => {
  const s = stand();
  s.finish(0);
  assert.deepEqual(s.seen, { passes: 1, cuts: 0, on: false });
  let calls = 0;
  const now = runSweep({ now: () => 0, show() {}, pass(d) { calls++; d(true); return () => {}; } });
  assert.equal(calls, 1);
  now.end();
});
