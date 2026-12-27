/* npm run check, in mobile/. What a chat shows after Send, and what stays in view for somebody who reads. The list is
   a model of React Native 0.88.2's own: MaintainVisibleScrollPositionHelper.kt and ReactScrollView.kt, which keep the
   row in view where it is, glide to 0 only from within the threshold, and end a glide when they move the list. Every
   glide says "momentum began" and "ended" there, as a finger's does, and the app hears it after the fact.
   Heights are invented. That the real list does the same is the emulator's to show. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFollow, keepsPlace, listEvents } from "./follow.ts";

interface Drawn { key: string; h: number }
const FOLD = { density: 2.625, view: 560, width: "wide" }, NARROW = { density: 3, view: 420, width: "compact" }, LARGE = { density: 2.625, view: 260, width: "large text, keyboard up" };

/** `fixed`: the list as it was, with a threshold of 120 whatever happens. `late`: the app hears of a step only after the next one. */
function list(at: { density: number; view: number }, { fixed = false, late = false } = {}) {
  let rows: Drawn[] = Array.from({ length: 60 }, (_, i) => ({ key: `old${i}`, h: 90 })), y = 0, view = at.view, glide = false, clock = 0;
  let near = fixed ? 120 : keepsPlace(true).autoscrollToTopThreshold;
  /** What the app will hear, by the step it belongs to, and what it wants done on the next frame. */
  let heard: (() => void)[] = [], waiting: (() => void)[] = [], frame: (() => void)[] = [];
  const moves: string[] = [];
  const full = () => rows.reduce((a, r) => a + r.h, 0), clamp = (to: number) => Math.max(0, Math.min(to, full() - view));
  const topOf = (key: string) => { let t = 0; for (const r of rows) { if (r.key === key) return t; t += r.h; } return -1; };
  const place = createFollow({ to(_to, slow) { moves.push(slow ? "glide" : "jump"); if (slow) begin(); else { end(); go(_to); } }, changed() {}, later: (run) => { frame.push(run); }, now: () => clock });
  const on = listEvents(place), say = (what: () => void) => { heard.push(what); }, here = () => { const e = { nativeEvent: { contentOffset: { y } } }; return e; };
  const go = (to: number) => { const was = y; y = clamp(to); if (y !== was) { const now = y; say(() => place.scrolled(now)); } };
  const end = () => { if (glide) { glide = false; const e = here(); say(() => on.onMomentumScrollEnd(e)); } };
  const begin = () => { end(); if (y > 0) { glide = true; say(on.onMomentumScrollBegin); } };
  const js = () => { for (let i = 0; i < 9 && (waiting.length || frame.length); i++) { for (const f of waiting.splice(0)) f(); for (const f of frame.splice(0)) f(); if (!late) waiting = heard.splice(0); } if (!fixed) near = keepsPlace(place.get()).autoscrollToTopThreshold; };
  const step = () => { if (late) { js(); waiting = heard; heard = []; } else { waiting = heard.splice(0); js(); } };
  place.sized(view);
  place.filled(full());
  return {
    place, moves, y: () => y, wait(ms: number) { clock += ms; },
    /** All that is still to be heard and done. */
    settled() { for (let i = 0; i < 4; i++) { step(); if (glide) { go(0); end(); } } },
    /** One update from the desktop, or one press. */
    commit(change: (rows: Drawn[]) => Drawn[]) {
      let t = 0;
      const anchor = rows.find((r) => (t += r.h) > y) ?? rows.at(-1)!, before = topOf(anchor.key), old = new Map(rows.map((r) => [r.key, r.h]));
      rows = change(rows);
      const by = topOf(anchor.key) - before, from = y;
      if (by) {
        go(y + by);
        end();
        if (near !== undefined && from * at.density <= near) begin();
      }
      const all = full();
      say(() => place.filled(all));
      if (!fixed) for (const r of rows) { const was = old.get(r.key), top = topOf(r.key); if (was !== undefined && was !== r.h) say(() => place.grew(r.key, top, was, r.h)); }
      step();
    },
    /** The keyboard or a card takes room, or gives it back. The list keeps its distance from the newest line. */
    room(to: number) { view = to; go(y); say(() => place.sized(to)); step(); },
    /** Part of a glide's 250 ms, or all of it. */
    frames(part = 1) { if (glide) { go(part === 1 ? 0 : y * (1 - part)); if (part === 1) end(); } step(); },
    /** A finger: it takes the list, moves it and lets go. `coast`: how far it goes on, on Android always said, on an iPhone only when it does. */
    drag(to: number, coast: number | null = 0) {
      say(on.onScrollBeginDrag);
      end();
      go(to);
      const e = here();
      say(() => on.onScrollEndDrag(e));
      if (coast !== null) { say(on.onMomentumScrollBegin); go(y + coast); const f = here(); say(() => on.onMomentumScrollEnd(f)); }
      this.settled();
    },
    /** How far a row's oldest edge, where its title is, stands above the reply box. */
    title: (key: string) => topOf(key) + rows.find((r) => r.key === key)!.h - y,
    /** Points of a row that are on screen. */
    seen(key: string) { const t = topOf(key), h = rows.find((r) => r.key === key)!.h; return Math.max(0, Math.min(t + h, y + view) - Math.max(t, y)); },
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
  l.settled();
}

test("the list as it was: an update during the glide leaves your message and the answer behind the box", () => {
  const l = list(FOLD, { fixed: true });
  sendAndAnswer(l);
  assert.ok(l.y() > 0);
  assert.equal(l.seen("reply"), 0, "the answer is there and not in view");
  assert.ok(l.seen("mine") < 84, "of the message only its upper part");
});

for (const at of [FOLD, NARROW, LARGE]) for (const late of [false, true]) {
  const how = `${at.width}${late ? ", heard late" : ""}`;
  test(`${how}: sent with the keyboard up, it goes away, and a card or a question takes room: all in view`, () => {
    for (const [keyboard, dock] of [[true, 0], [true, 0.4], [false, 0.4]] as const) for (const early of [true, false]) {
      const l = list(at, { late }), small = at.view * 0.6, low = at.view * (1 - dock);
      if (keyboard) l.room(small);
      l.place.sent(800);
      l.commit(add("mine", 84));
      l.frames(0.3);
      if (keyboard) l.room(at.view);
      l.commit(add("looking", 38));
      if (early) l.frames(0.3); else { l.frames(); l.settled(); }
      l.commit(add("reply", 60));
      if (dock) l.room(low);
      l.commit(size("reply", 72)); // the pin and the line under it
      l.frames();
      l.settled();
      assert.deepEqual([l.y(), l.place.get()], [0, true], JSON.stringify({ keyboard, dock, early }));
      assert.deepEqual([l.seen("reply"), l.seen("mine")], [72, Math.min(84, Math.max(0, low - 110))]);
    }
  });

  test(`${how}: after Send the message and a short answer are in view`, () => {
    const l = list(at, { late });
    sendAndAnswer(l);
    assert.deepEqual([l.y(), l.seen("mine"), l.seen("reply")], [0, 84, 60]);
  });

  test(`${how}: nothing that comes moves what somebody reads, however near the end`, () => {
    for (const from of [30, 100, 300, 900]) {
      const l = list(at, { late });
      l.drag(from);
      const row = `old${Math.ceil(from / 90)}`, was = l.title(row);
      l.commit(add("answer", 60));
      l.frames();
      l.commit(size("answer", 500));
      l.frames();
      l.settled();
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
  const before = list(FOLD, { fixed: true });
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
  l.settled(); // drawn anew, so the list knows
  const was = l.title("old2");
  l.commit(add("answer", 60));
  l.frames();
  assert.equal(l.title("old2"), was);
  sendAndAnswer(l);
  assert.equal(l.y(), 0);
});

test("a finger wins over a glide and over what comes, and going back to the end follows again", () => {
  const l = list(FOLD), on = listEvents(l.place), at = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
  l.commit(add("mine", 84));
  l.frames(0.2);
  l.drag(300); // takes the list out of its glide, whose end is heard while the finger is down
  assert.deepEqual([l.y(), l.place.get()], [300, false]);
  l.commit(add("reply", 60));
  l.settled();
  assert.equal(l.y(), 360);
  l.drag(200, -200);
  assert.deepEqual([l.y(), l.place.get()], [0, true], "coasted to the end");
  for (const coast of [0, null]) {
    l.drag(300, coast);
    assert.equal(l.place.get(), false);
    l.drag(20, coast);
    assert.deepEqual([l.y(), l.place.get()], [0, true], "so near the end a move toward it means the end");
    l.drag(30, coast);
    assert.deepEqual([l.y(), l.place.get()], [30, false], "a small move up stays where it is");
  }
  on.onMomentumScrollEnd(at(0));
  assert.equal(l.place.get(), false, "the end of a glide of the list's own is no hand");
});

test("the button's own glide is no hand: what comes during it is followed", () => {
  const l = list(FOLD);
  l.drag(900);
  l.place.go();
  l.frames(0.3);
  l.commit(add("reply", 60));
  l.frames(0.3);
  l.commit(size("reply", 200));
  l.settled();
  assert.deepEqual([l.y(), l.place.get()], [0, true]);
});
