// Run: node bridge/dashboard/web/src/lib/slow.check.ts
// The slow-spot rules (lib/slow.ts): the limits, and the one report six hours of them go as.
import assert from "node:assert/strict";
import type { Event } from "@sentry/browser";
import { countSpot, frameSpot, inputSpot, startupSpot, watchSlowSpots, type Spot } from "./slow.ts";

// input: over 100 ms to the next paint, a click or a key only, named by its control and never its text
const button = { tagName: "BUTTON", textContent: "Delete Elvou", getAttribute: (n: string) => (n === "data-ctx-type" ? "session" : null) };
assert.equal(inputSpot({ name: "click", duration: 100, target: button }), null);
const slow = inputSpot({ name: "click", duration: 104, target: button })!;
assert.equal(slow.name, "input: click on button [session]");
assert.ok(!JSON.stringify(slow).includes("Elvou"));
assert.equal(inputSpot({ name: "keydown", duration: 300 })!.name, "input: keydown on unknown");
assert.equal(inputSpot({ name: "mouseover", duration: 300 }), null);
assert.equal(inputSpot({ name: "pointerenter", duration: 300 }), null);

// frame: over 150 ms, with the longest scripts it names, and the input it came after where there was one
assert.equal(frameSpot({ duration: 150 }), null);
const frame = frameSpot({ duration: 208, scripts: [
  { invoker: "TimerHandler:setTimeout", sourceURL: "http://127.0.0.1:8790/assets/index-a.js", sourceFunctionName: "tick", duration: 12 },
  { invoker: "BUTTON.onclick", sourceURL: "http://127.0.0.1:8790/assets/index-a.js", sourceFunctionName: "hold", duration: 190.4 },
] })!;
assert.equal(frame.name, "frame");
assert.equal(frame.ms, 208);
assert.deepEqual(frame.detail!.scripts, [
  "BUTTON.onclick hold @ http://127.0.0.1:8790/assets/index-a.js (190 ms)",
  "TimerHandler:setTimeout tick @ http://127.0.0.1:8790/assets/index-a.js (12 ms)",
]);
assert.equal(frameSpot({ duration: 200 }, "click on button")!.name, "frame after click on button");

// start-up: once the four timed marks are in; rows and the turn never read earlier than the shell
const marks = { "script loaded": 80.2, "shell painted": 3100, "sidebar rows painted": 900 };
assert.equal(startupSpot(marks, true), null);
const start = startupSpot({ ...marks, "first turn painted": 3400.6 }, true)!;
assert.equal(start.name, "start-up: page");
assert.deepEqual(start.detail, { marks: { "script loaded": 80, "shell painted": 3100, "sidebar rows painted": 3100, "first turn painted": 3401 }, intro: true });
assert.equal(start.ms, 3401);

// Counted, and sent as one report every six hours: one report each used up the month's 5,000 in
// three days, and no crash got through after that. A reload loses none (the count is in storage).
{
  const HOUR = 3_600_000;
  const kept = new Map<string, string>();
  const sent: Event[] = [];
  const realNow = Date.now;
  let now = 1_000_000_000;
  let full = false;
  Date.now = () => now;
  Object.assign(globalThis, { localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error("QuotaExceededError"); kept.set(k, v); },
  } });
  const count = (name: string, ms: number, build = "a1b2c3d4e5", detail?: Record<string, unknown>) =>
    countSpot({ name, ms, detail }, build, (r) => sent.push(r));
  const lines = (r: Event) => r.contexts!.slow!.spots as string[];
  try {
    count("frame", 480, undefined, { scripts: ["BUTTON.onclick hold (190 ms)"] });
    count("frame", 300, undefined, { scripts: ["tick (12 ms)"] });
    now += 5.9 * HOUR;
    count("input: click on button", 120, "f6f7f8f9");           // a window on another build sends nothing early
    count("frame", 160);
    assert.equal(sent.length, 0);
    now += 0.2 * HOUR;
    count("start-up: page", 900);                               // the first after six hours sends what came before it
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], {
      message: "slow spots: page", fingerprint: ["slow spots: page"], level: "warning", tags: { kind: "slow spot" },
      contexts: { slow: { hours: 6.1, names: 2, spots: [
        'frame @a1b2c3d: 3 times, worst 480 ms, average 313 ms {"scripts":["BUTTON.onclick hold (190 ms)"]}',
        "input: click on button @f6f7f8f: 1 time, worst 120 ms, average 120 ms",
      ] } },
    });
    // the next six hold what was counted since, the 20 names that took the most time
    for (let i = 0; i < 30; i++) count(`input: click on button ${i}`, 200 + i);
    now += 7 * HOUR;
    count("frame", 200);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].contexts!.slow!.names, 31);
    assert.equal(lines(sent[1]).length, 20);
    assert.match(lines(sent[1])[0], /^start-up: page @a1b2c3d: 1 time, worst 900 ms/);
    // a storage that can't be written sends nothing, not the same count again with every slow spot
    now += 7 * HOUR;
    full = true;
    count("frame", 200);
    count("frame", 200);
    assert.equal(sent.length, 2);
  } finally { Date.now = realNow; }
}

// The frame watch after an input (an engine with no long frames: WebKit) ends when the window
// loses focus. A Linux window switched away by a key stopped drawing with no visibilitychange,
// and the 3 to 48 s until it was back came in as one frame (Sentry MYSTICAL-7).
{
  const on: Record<string, ((e: unknown) => void)[]> = {};
  let frames: ((now: number) => void)[] = [];
  let clock = 1000;
  const realPerfNow = performance.now;
  performance.now = () => clock;
  Object.assign(globalThis, {
    document: { hidden: false },
    addEventListener: (type: string, fn: (e: unknown) => void) => { (on[type] ??= []).push(fn); },
    requestAnimationFrame: (fn: (now: number) => void) => frames.push(fn),
  });
  try {
    const sent: Spot[] = [];
    watchSlowSpots((s) => sent.push(s));
    const fire = (type: string) => on[type]?.forEach((fn) => fn({ type, timeStamp: clock, target: null }));
    const draw = () => { const due = frames; frames = []; due.forEach((fn) => fn(clock)); };
    const frameCount = () => sent.filter((s) => s.name.startsWith("frame")).length;
    fire("keydown"); draw();
    clock += 200; draw();                      // in front, a 200 ms gap is a frame
    assert.equal(frameCount(), 1);
    assert.equal(sent[0].name, "frame after keydown on unknown");
    fire("keydown"); draw();
    fire("blur"); clock += 48_000; draw();     // switched away: 48 s with nothing drawn is none
    assert.equal(frameCount(), 1);
    fire("keydown"); draw();
    clock += 200; draw();                      // back in front, the watch works as before
    assert.equal(frameCount(), 2);
  } finally { performance.now = realPerfNow; }
}

console.log("slow.check: ok");
