/* npm run check, in mobile/. What a chat shows after Send, and what stays in view for somebody who reads. The list is
   a model of React Native 0.88.2's own: MaintainVisibleScrollPositionHelper.kt and ReactScrollView.kt, which keep the
   row in view where it is, glide to 0 only from within the threshold, and end a glide when they move the list.
   Heights are invented. That the real list does the same is the emulator's to show. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFollow, keepsPlace } from "./follow.ts";

interface Drawn { key: string; h: number }
const FOLD = { density: 2.625, view: 560, width: "wide" }, NARROW = { density: 3, view: 420, width: "compact" }, LARGE = { density: 2.625, view: 260, width: "large text, keyboard up" };

/** `fixed`: the list as it was, with a threshold of 120 whatever happens. */
function list(at: { density: number; view: number }, fixed = false) {
  let rows: Drawn[] = Array.from({ length: 60 }, (_, i) => ({ key: `old${i}`, h: 90 })), y = 0, glide = false, clock = 0;
  const queue: (() => void)[] = [], moves: string[] = [];
  const full = () => rows.reduce((a, r) => a + r.h, 0), clamp = (to: number) => Math.max(0, Math.min(to, full() - at.view));
  const topOf = (key: string) => { let t = 0; for (const r of rows) { if (r.key === key) return t; t += r.h; } return -1; };
  const go = (to: number) => { y = clamp(to); place.scrolled(y); };
  const place = createFollow({ to(to, slow) { moves.push(slow ? "glide" : "jump"); if (slow) glide = true; else { glide = false; go(to); } }, changed() {}, later: (run) => { queue.push(run); }, now: () => clock });
  place.sized(at.view);
  place.filled(full());
  return {
    place, moves, y: () => y, wait(ms: number) { clock += ms; },
    /** One update from the desktop, or one press. */
    commit(change: (rows: Drawn[]) => Drawn[]) {
      const near = fixed ? 120 : keepsPlace(place.get()).autoscrollToTopThreshold;
      let t = 0;
      const anchor = rows.find((r) => (t += r.h) > y) ?? rows.at(-1)!, before = topOf(anchor.key), old = new Map(rows.map((r) => [r.key, r.h]));
      rows = change(rows);
      const by = topOf(anchor.key) - before, from = y;
      if (by) {
        glide = false;
        go(y + by);
        if (near !== undefined && from * at.density <= near) glide = true;
      }
      if (!fixed) {
        place.filled(full());
        for (const r of rows) { const was = old.get(r.key); if (was !== undefined && was !== r.h) place.grew(r.key, topOf(r.key), was, r.h); }
        for (const run of queue.splice(0)) run();
      }
    },
    /** Part of a glide's 250 ms, or all of it. */
    frames(part = 1) { if (glide) { go(part === 1 ? 0 : y * (1 - part)); if (part === 1) glide = false; } },
    drag(to: number) { place.held(); glide = false; go(to); place.rested(y); },
    /** How far a row's oldest edge, where its title is, stands above the reply box. */
    title: (key: string) => topOf(key) + rows.find((r) => r.key === key)!.h - y,
    /** Points of a row that are on screen. */
    seen(key: string) { const t = topOf(key), h = rows.find((r) => r.key === key)!.h; return Math.max(0, Math.min(t + h, y + at.view) - Math.max(t, y)); },
  };
}
type List = ReturnType<typeof list>;
const add = (key: string, h: number) => (rows: Drawn[]) => [{ key, h }, ...rows];
const size = (key: string, h: number) => (rows: Drawn[]) => rows.map((r) => (r.key === key ? { ...r, h } : r));

/** Send, and "Working…" while the list still moves to the message. Then the answer. */
function sendAndAnswer(l: List) {
  l.place.sent(800);
  l.commit(add("mine", 84));
  l.frames(0.2);
  l.commit(add("working", 40));
  l.frames(0.2);
  l.commit(add("reply", 60));
  l.frames();
}

test("the list as it was: an update during the glide leaves your message and the answer behind the box", () => {
  const l = list(FOLD, true);
  sendAndAnswer(l);
  assert.ok(l.y() > 0);
  assert.equal(l.seen("reply"), 0, "the answer is there and not in view");
  assert.ok(l.seen("mine") < 84, "of the message only its upper part");
});

for (const at of [FOLD, NARROW, LARGE]) {
  test(`${at.width}: after Send the message and a short answer are in view`, () => {
    const l = list(at);
    sendAndAnswer(l);
    assert.deepEqual([l.y(), l.seen("mine"), l.seen("reply")], [0, 84, 60]);
  });

  test(`${at.width}: nothing that comes moves what somebody reads, however near the end`, () => {
    for (const from of [30, 100, 300, 900]) {
      const l = list(at);
      l.drag(from);
      const row = `old${Math.ceil(from / 90)}`, was = l.title(row);
      l.commit(add("answer", 60));
      l.frames();
      l.commit(size("answer", 500));
      l.frames();
      assert.equal(l.title(row), was, `from ${from}`);
      assert.ok(!l.moves.includes("glide"));
    }
  });
}

test("Send from within a screen goes to the end, from further up it stays, as on the desktop", () => {
  const near = list(FOLD), up = list(FOLD);
  near.drag(400);
  sendAndAnswer(near);
  assert.deepEqual([near.y(), near.seen("mine")], [0, 84]);
  up.drag(2000);
  const was = up.title("old25");
  sendAndAnswer(up);
  assert.equal(up.title("old25"), was);
  up.place.go();
  up.frames();
  up.commit(add("next", 50));
  up.frames();
  assert.equal(up.y(), 0, "the button follows again");
});

test("a long card opened at the end keeps its title where it was, also when more of it loads", () => {
  const before = list(FOLD, true);
  before.commit(size("old1", 1800));
  assert.ok(before.title("old1") > FOLD.view, "as it was: the title left the view");
  const l = list(FOLD), was = l.title("old1");
  l.place.pressed("old1");
  l.commit(size("old1", 900));
  assert.equal(l.title("old1"), was);
  l.wait(5000);
  l.commit(size("old1", 1800));
  assert.equal(l.title("old1"), was);
  l.commit(add("answer", 60));
  l.frames();
  assert.equal(l.title("old1"), was, "an answer doesn't take you off the card");
  l.place.pressed("old1");
  l.commit(size("old1", 90));
  assert.equal(l.title("old1"), was);
});

test("a card opened and closed at the end is followed on, and so is Send with one open", () => {
  const l = list(FOLD);
  l.place.pressed(); // a screen reader's press names no row
  l.commit(size("old0", 700));
  assert.equal(l.place.get(), false);
  l.place.pressed();
  l.commit(size("old0", 90));
  assert.deepEqual([l.y(), l.place.get()], [0, true]);
  l.place.pressed("old0");
  l.commit(size("old0", 700));
  sendAndAnswer(l);
  assert.equal(l.seen("reply"), 60);
});

test("an answer that grows is followed at the end, and stands still for one who reads in it", () => {
  const l = list(FOLD);
  l.commit(add("answer", 300));
  l.frames();
  l.commit(size("answer", 1200));
  assert.equal(l.y(), 0);
  l.drag(500);
  const was = l.title("answer");
  l.commit(size("answer", 1500));
  assert.equal(l.title("answer"), was);
});

test("a row out of view changes nothing in it", () => {
  const l = list(FOLD);
  l.drag(1000);
  l.commit(size("old40", 700));
  assert.equal(l.y(), 1000);
  const was = l.title("old12");
  l.commit(size("old2", 400));
  assert.equal(l.title("old12"), was);
});

test("a message a search opened stays, near the end too, until a hand or Send", () => {
  const l = list(FOLD);
  l.place.aimed();
  l.place.scrolled(0);
  const was = l.title("old2");
  l.commit(add("answer", 60));
  l.frames();
  assert.equal(l.title("old2"), was);
  sendAndAnswer(l);
  assert.equal(l.y(), 0);
});

test("a finger wins over what comes, and going back to the end follows again", () => {
  const l = list(FOLD);
  l.place.held();
  l.commit(add("answer", 60));
  l.frames();
  assert.equal(l.y(), 60);
  l.place.scrolled(20);
  l.place.rested(20);
  l.frames();
  assert.deepEqual([l.y(), l.place.get()], [0, true]);
  l.drag(30);
  assert.equal(l.place.get(), false, "a small move up stays where it is");
  l.place.rested(0);
  assert.equal(l.place.get(), false, "the end of a glide of the list's own is no hand");
});
