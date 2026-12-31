// Run: node --experimental-strip-types src/lib/holdgesture.check.ts  (from web/)
//
// The microphone's hold: what a press, a drag, a release and a missed release do, and which keys
// may be held to talk.
import assert from "node:assert";
import { test } from "node:test";
import { CANCEL_PX, IDLE, LOCK_PX, pull, step, talkConflict, talkPressed, talkReleased, type Hold, type HoldEvent } from "./holdgesture.ts";
import { SHORTCUTS } from "./shortcuts.ts";

/** Everything asked for along the way, and where it ends. */
function run(...events: HoldEvent[]): [string, string] {
  let h: Hold = IDLE;
  const out: string[] = [];
  for (const e of events) { const [n, acts] = step(h, e); h = n; out.push(...acts); }
  return [out.join(" "), h.at];
}
const press: HoldEvent = { t: "press", by: "pointer", x: 100, y: 100 };
const keys: HoldEvent = { t: "press", by: "key" };
const held: HoldEvent = { t: "held" }, release: HoldEvent = { t: "release" };
const to = (x: number, y: number): HoldEvent => ({ t: "move", x, y });

test("hold and release finishes", () => assert.deepEqual(run(press, held, release), ["arm begin finish", "idle"]));
test("a tap begins nothing and says how", () => assert.deepEqual(run(press, release), ["arm drop hint", "idle"]));
test("dragged up it stays on after the release, until Finish", () => {
  assert.deepEqual(run(press, held, to(100, 100 - LOCK_PX), release, { t: "lost" }), ["arm begin lock", "locked"]);
  assert.deepEqual(run(press, held, to(100, 100 - LOCK_PX), release, { t: "finish" }), ["arm begin lock finish", "idle"]);
});
test("a quick flick up locks too, and begins", () => assert.equal(run(press, to(100, 20))[0], "arm begin lock"));
test("dragged left it's thrown away, and the release after it does nothing", () =>
  assert.deepEqual(run(press, held, to(100 - CANCEL_PX, 100), release), ["arm begin cancel", "idle"]));
test("the stronger direction wins", () => {
  assert.equal(run(press, held, to(20, 0))[1], "locked");
  assert.equal(run(press, held, to(0, 30))[1], "idle");
});
test("short drags, right and down do nothing", () => assert.equal(run(press, held, to(110, 70), to(300, 300))[1], "holding"));
test("Escape cancels, held or locked", () => {
  assert.equal(run(press, held, { t: "cancel" })[0], "arm begin cancel");
  assert.equal(run(press, held, { t: "lock" }, { t: "cancel" })[0], "arm begin lock cancel");
  assert.equal(run(press, { t: "cancel" })[0], "arm drop");
});
test("another window takes the focus mid-hold: it locks and goes on, by mouse and by keys", () => {
  for (const p of [press, keys]) {
    assert.deepEqual(run(p, held, { t: "lost" }), ["arm begin lock", "locked"]);
    assert.deepEqual(run(p, held, { t: "lost" }, release, { t: "lost" }, { t: "finish" }), ["arm begin lock finish", "idle"]);
  }
});
test("a card's stops there, and a press that was no hold yet is nothing", () => {
  assert.deepEqual(run(press, held, { t: "lost", stop: true }), ["arm begin interrupt", "idle"]);
  assert.equal(run(press, { t: "lost" })[0], "arm drop");
});
test("keyboard or screen reader: activate records locked, again finishes", () =>
  assert.deepEqual(run({ t: "activate" }, { t: "activate" }), ["arm begin lock finish", "idle"]));
test("push to talk: hold, lock with Arrow up, finish with the same keys; the mouse doesn't steer it", () => {
  assert.deepEqual(run(keys, held, to(0, -500), release), ["arm begin finish", "idle"]);
  assert.deepEqual(run(keys, held, { t: "lock" }, release, keys, release), ["arm begin lock finish", "idle"]);
});
test("a repeated press while holding changes nothing", () => assert.equal(run(keys, held, keys, keys, release)[0], "arm begin finish"));
test("a recording that ended by itself leaves the late release nothing to do", () =>
  assert.deepEqual(run(press, held, { t: "ended" }, release), ["arm begin", "idle"]));
test("how far the hand is", () => {
  const [h] = step(step(step(IDLE, press)[0], held)[0], to(100, 100 - LOCK_PX / 2));
  assert.deepEqual(pull(h), { lock: 0.5, cancel: 0 });
});

const ev = (code: string, key: string, m: object = {}) => ({ code, key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m });
test("the push-to-talk keys: pressed once, whatever the layout, never by AltGr", () => {
  const v = ev("KeyV", "√", { ctrlKey: true, altKey: true });
  assert.ok(talkPressed(v, "Control+Alt+V"));
  assert.ok(!talkPressed({ ...v, repeat: true }, "Control+Alt+V"));
  assert.ok(!talkPressed({ ...v, getModifierState: (k: string) => k === "AltGraph" }, "Control+Alt+V"));
  assert.ok(!talkPressed(v, ""));
  assert.ok(!talkPressed(ev("KeyV", "v", { ctrlKey: true }), "Control+Alt+V"));
});
test("letting go of any of its keys ends it", () => {
  for (const [c, k] of [["KeyV", "v"], ["ControlLeft", "Control"], ["AltLeft", "Alt"], ["MetaLeft", "Meta"]]) assert.ok(talkReleased(ev(c, k), "Control+Alt+V"), k);
  assert.ok(!talkReleased(ev("ShiftLeft", "Shift"), "Control+Alt+V"));
  assert.ok(!talkReleased(ev("ArrowUp", "ArrowUp"), "Control+Alt+V"));
});
test("the default is free, and taken keys say by what", () => {
  assert.equal(talkConflict(SHORTCUTS.talk.keys), null);
  assert.equal(talkConflict("Alt+Q"), null);
  assert.equal(talkConflict("F9"), null);
  assert.match(talkConflict("Control+K")!, /Command palette/);
  assert.match(talkConflict("Ctrl+Alt+B")!, /right panel/);
  assert.match(talkConflict("Alt+3")!, /Tab 1/);
  assert.match(talkConflict("Ctrl+V")!, /Paste/);
  for (const k of ["V", "Shift+V", "Control+Alt", "Control+Alt+ArrowUp", "F5", "Control+2"]) assert.ok(talkConflict(k), k);
});
