// Run: node --experimental-strip-types src/lib/maintabs.check.ts  (from web/)
//
// The Main area's Tab strip: where a tab opens, which one comes forward when
// one closes, where #/ lands, and that two windows saving at once both keep
// their change while a driven page never saves at all.
import {
  StaleStrip, boardIn, chatIn, closeAll, closeOthers, closeRight, closeTab, createStripStore, dropPlace, forward, isDriven, isLive, landing, lastTab, neighbour,
  edgeScroll, groupSlot, listStep, moveBefore, moveTab, noteClosed, notePlace, noteShown, openShown, openTab, pinTab, prune, putBack, reopen, scrollToShow, slotAt, tabOf, unpinTab, wheelSideways,
  type ClosedTab, type Tab, type TabPlaces, type TabStrip,
} from "./maintabs.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const t = (session: string, pinned = false): Tab => ({ session, pinned });
const names = (tabs: Tab[]) => tabs.map((x) => x.session + (x.pinned ? "*" : ""));

// --- open -------------------------------------------------------------------
const abc = [t("a"), t("b"), t("c")];
eq(names(openTab(abc, "n", "a")), ["a", "n", "b", "c"], "a new tab opens right after the active one");
eq(names(openTab(abc, "n", "c")), ["a", "b", "c", "n"], "after the last tab it is the last");
ok(openTab(abc, "b", "c") === abc, "a session that has a tab is brought forward, not moved");
eq(names(openTab(abc, "n", null)), ["a", "b", "c", "n"], "with no active tab, the new tab goes at the end");
eq(names(openTab(abc, "n", "gone")), ["a", "b", "c", "n"], "an active tab that has closed counts as none");
eq(names(openTab([], "n", null)), ["n"], "the first tab");
const pinned = [t("p", true), t("q", true), t("a")];
eq(names(openTab(pinned, "n", "p")), ["p*", "q*", "n", "a"], "after a pinned tab, the new tab is the first unpinned one");

// --- a Helper's chat opens in its session's tab -----------------------------
eq(tabOf({ id: "h", parent_session: "a" }), "a", "a Helper resolves to its parent's tab");
eq(tabOf({ id: "a", parent_session: null }), "a", "a session is its own tab");
eq(tabOf({ id: "a" }), "a", "an older bridge's brief, no parent field");

// --- close: which tab comes forward -----------------------------------------
eq(forward(abc, "b", closeTab(abc, "b")), "c", "the right neighbour comes forward");
eq(forward(abc, "c", closeTab(abc, "c")), "b", "the last tab's left neighbour comes forward");
eq(forward([t("a")], "a", closeTab([t("a")], "a")), null, "closing the last tab is the new-session screen");
eq(names(closeTab(pinned, "p")), ["q*", "a"], "a pinned tab closes on its own");

// --- pin and unpin -------------------------------------------------------------
const strip = [t("p", true), t("q", true), t("a"), t("b"), t("c")];
eq(names(pinTab(strip, "b")), ["p*", "q*", "b*", "a", "c"], "a pinned tab moves to the end of the pinned tabs");
eq(names(pinTab(abc, "c")), ["c*", "a", "b"], "the first pin leads the strip");
ok(pinTab(strip, "p") === strip, "pinning a pinned tab changes nothing");
ok(pinTab(strip, "zz") === strip, "pinning a tab not in the strip changes nothing");
eq(names(unpinTab(strip, "p")), ["q*", "p", "a", "b", "c"], "an unpinned tab becomes the first unpinned tab");
eq(names(unpinTab(strip, "q")), ["p*", "q", "a", "b", "c"], "the last pinned tab unpins where it stands");
ok(unpinTab(strip, "a") === strip, "unpinning an unpinned tab changes nothing");
const lead = (tabs: Tab[]) => tabs.every((x, i) => !x.pinned || tabs.slice(0, i).every((y) => y.pinned));
ok([pinTab(strip, "c"), unpinTab(strip, "p"), pinTab(unpinTab(strip, "q"), "a")].every(lead), "pinned tabs always lead");

// --- the bulk closes keep pinned tabs ---------------------------------------------
eq(names(closeOthers(strip, "b")), ["p*", "q*", "b"], "close others keeps the tab and the pinned ones");
eq(names(closeOthers(strip, "p")), ["p*", "q*"], "close others from a pinned tab keeps every pinned tab");
eq(names(closeRight(strip, "a")), ["p*", "q*", "a"], "close to the right takes the unpinned tabs after it");
eq(names(closeRight(strip, "p")), ["p*", "q*"], "close to the right from a pinned tab keeps the pinned ones");
ok(closeRight(strip, "zz") === strip, "close to the right of a tab not in the strip changes nothing");
eq(names(closeAll(strip)), ["p*", "q*"], "close all tabs leaves the pinned ones");
eq(names(closeAll(abc)), [], "close all with none pinned empties the strip");
// When a bulk close takes the open tab: the nearest survivor to its right, else the last, else the new-session screen.
eq(forward(strip, "a", closeOthers(strip, "c")), "c", "close others took the open tab: the survivor to its right comes forward");
eq(forward(strip, "c", closeOthers(strip, "a")), "a", "none to its right: the last survivor comes forward");
eq(forward(strip, "b", closeRight(strip, "a")), "a", "close to the right took the open tab: the last survivor comes forward");
eq(forward(strip, "a", closeAll(strip)), "q", "close all took the open tab: the last pinned tab comes forward");
eq(forward(abc, "b", closeAll(abc)), null, "close all with nothing pinned: the new-session screen");

// --- prune --------------------------------------------------------------------
const live = new Set(["a", "c"]);
eq(names(prune(abc, (id) => live.has(id))), ["a", "c"], "a prune drops tabs that are no longer live");
ok(prune(abc, () => true) === abc, "a prune that drops nothing keeps the strip as it was");
eq(forward(abc, "b", prune(abc, (id) => live.has(id))), "c", "a prune that took the open tab says which comes forward");
eq(forward(abc, "c", prune(abc, (id) => id !== "c")), "b", "a prune that took the last tab brings its left neighbour");
eq(forward([t("a")], "a", prune([t("a")], () => false)), null, "a prune that took the only tab is the new-session screen");

// --- finished sessions: hidden ones show loose ---------------------------------
ok(isLive({ archived: 0, lifecycle: null }), "an active session belongs in the strip");
ok(!isLive({ archived: 1 }), "an archived one doesn't");
ok(!isLive({ archived: 0, lifecycle: "done" }), "nor one marked done (abandoned, backlog)");
ok(!isLive(undefined), "nor one not known yet");
ok(openShown(abc, "h", false, "a") === abc, "opening a hidden session leaves the strip unchanged");
eq(names(openShown(abc, "n", true, "a")), ["a", "n", "b", "c"], "opening a live one opens its tab");

// --- where #/ lands -----------------------------------------------------------
eq(landing(abc, "b"), "b", "#/ lands on the last tab this browser showed");
eq(landing(abc, "gone"), "a", "else on the first tab");
eq(landing(abc, null), "a", "else on the first tab (nothing shown yet)");
eq(landing([], "b"), null, "else a new session");

// --- saving -------------------------------------------------------------------
type Body = { base: number; tabs: Tab[] };
/** A bridge holding one strip: a save on a stale base gets the current one back. */
function bridge(start: TabStrip) {
  let cur = start;
  const sent: Body[] = [];
  return {
    sent,
    cur: () => cur,
    post: async (b: Body): Promise<TabStrip> => {
      sent.push(b);
      if (b.base !== cur.version) throw new StaleStrip(cur);
      cur = { version: cur.version + 1, tabs: b.tabs };
      return cur;
    },
  };
}

{
  // Two windows read version 1; both open a tab after "a". The second to save
  // gets a 409 and applies its open again to what the first saved.
  const br = bridge({ version: 1, tabs: [t("a")] });
  const w1 = createStripStore({ initial: br.cur(), post: br.post, driven: false });
  const w2 = createStripStore({ initial: br.cur(), post: br.post, driven: false });
  await w1.apply((x) => openTab(x, "one", "a"));
  await w2.apply((x) => openTab(x, "two", "a"));
  eq(names(br.cur().tabs), ["a", "two", "one"], "both windows' changes are kept");
  eq(br.cur().version, 3, "each accepted save raised the version");
  eq(br.sent.map((b) => b.base), [1, 1, 2], "the 409'd save was sent again on the strip that came back");
  eq(names(w2.shown().tabs), ["a", "two", "one"], "the second window shows the merged strip");
  w1.take(br.cur());
  eq(names(w1.shown().tabs), ["a", "two", "one"], "the first window shows it on its next read");
}

{
  // Changes made while a save is on its way go out after it, in order, and show at once.
  const br = bridge({ version: 0, tabs: [] });
  const w = createStripStore({ initial: br.cur(), post: br.post, driven: false });
  const first = w.apply((x) => openTab(x, "a", null));
  const second = w.apply((x) => openTab(x, "b", "a"));
  eq(names(w.shown().tabs), ["a", "b"], "a change shows before the bridge answers");
  w.take({ version: 0, tabs: [] });
  eq(names(w.shown().tabs), ["a", "b"], "a read landing mid-save doesn't undo it");
  await first; await second;
  eq(names(br.cur().tabs), ["a", "b"], "both saved, in order");
  w.take({ version: 1, tabs: [t("a")] });
  eq(names(w.shown().tabs), ["a", "b"], "a read older than a save already heard is ignored");
}

{
  // An older bridge has no tabs route: the change stays in this window.
  const w = createStripStore({ initial: { version: 0, tabs: [] }, post: () => Promise.reject(new Error("HTTP 404")), driven: false });
  await w.apply((x) => openTab(x, "a", null));
  eq(names(w.shown().tabs), ["a"], "a failed save keeps the change in this window");
}

{
  // A driven page: changes stay in the page, nothing is ever sent.
  let posts = 0;
  const w = createStripStore({ initial: { version: 4, tabs: [t("a")] }, post: async (b) => { posts++; return { version: 5, tabs: b.tabs }; }, driven: true });
  await w.apply((x) => openTab(x, "b", "a"));
  await w.apply((x) => closeTab(x, "a"));
  eq(posts, 0, "with navigator.webdriver set, nothing is ever saved");
  eq(names(w.shown().tabs), ["b"], "the driven page still shows its own changes");
  w.take({ version: 5, tabs: [t("a"), t("z")] });
  eq(names(w.shown().tabs), ["b", "z"], "its changes ride on what the bridge says next");
}

{
  const nav = (webdriver: boolean) => Object.defineProperty(globalThis, "navigator", { value: { webdriver, userAgent: "" }, configurable: true });
  nav(true);
  ok(isDriven(), "navigator.webdriver marks a driven page");
  nav(false);
  ok(!isDriven(), "a person's page is not driven");
}

{
  // The cached copy (first paint) gives way to the bridge's first answer, whatever its version.
  const w = createStripStore({ initial: { version: 9, tabs: [t("old")] }, post: async (b) => ({ version: 1, tabs: b.tabs }), driven: false });
  w.take({ version: 0, tabs: [t("a")] });
  eq(names(w.shown().tabs), ["a"], "the bridge's first answer replaces the cached strip");
}

// --- the window's keys: Ctrl+Tab, Ctrl+PgUp/PgDn, Ctrl+Shift+T -------------------
{
  const strip = [t("a"), t("b"), t("c")];
  let seen = noteShown(noteShown([], "a"), "b");
  eq(lastTab(strip, seen, "b"), "a", "Ctrl+Tab goes back to the tab shown before");
  seen = noteShown(seen, "a");
  eq(lastTab(strip, seen, "a"), "b", "pressed again, it comes back");
  eq(lastTab(strip, seen, null), "a", "from a screen with no tab: the last tab shown");
  eq(lastTab([t("a"), t("c")], noteShown(seen, "c"), "c"), "a", "a tab since closed is passed over");
  eq(lastTab(strip, ["a"], "a"), null, "only the open tab shown: nowhere to go back to");
  eq(noteShown(["a", "b"], "a"), ["a", "b"], "showing the open tab again changes nothing");

  eq(neighbour(strip, "b", 1), "c", "Ctrl+PgDn shows the next tab");
  eq(neighbour(strip, "b", -1), "a", "Ctrl+PgUp the previous one");
  eq(neighbour(strip, "c", 1), "a", "past the last tab: round to the first");
  eq(neighbour(strip, "a", -1), "c", "before the first: round to the last");
  eq(neighbour(strip, null, 1), "a", "with no tab open, PgDn starts at the first");
  eq(neighbour(strip, null, -1), "c", "and PgUp at the last");
  eq(neighbour([t("a")], "a", 1), null, "one tab: no neighbour");
  eq(neighbour([], null, 1), null, "no tabs: nothing");
}
{
  const strip = [t("p", true), t("q", true), t("a"), t("b"), t("c")];
  let closed: ClosedTab[] = [];
  closed = noteClosed(closed, strip, "b");
  let tabs = closeTab(strip, "b");
  closed = noteClosed(closed, tabs, "q");
  tabs = closeTab(tabs, "q");
  eq(closed, [{ session: "q", pinned: true, index: 1 }, { session: "b", pinned: false, index: 3 }], "a closed tab is kept newest first, with its pin and index");
  eq(noteClosed(closed, tabs, "gone"), closed, "a session with no tab is not noted");

  const live = (id: string) => id !== "dead";
  let r = reopen(tabs, closed, live);
  eq(r.tab?.session, "q", "Ctrl+Shift+T reopens the newest closed tab");
  tabs = putBack(tabs, r.tab!);
  eq(names(tabs), ["p*", "q*", "a", "c"], "at its old index, pinned again");
  r = reopen(tabs, r.closed, live);
  tabs = putBack(tabs, r.tab!);
  eq(names(tabs), ["p*", "q*", "a", "b", "c"], "the next one back at its own place");
  eq(reopen(tabs, r.closed, live), { tab: null, closed: [] }, "nothing left to reopen");

  const skip = reopen([t("a")], [{ session: "dead", pinned: false, index: 0 }, { session: "a", pinned: false, index: 0 }, { session: "x", pinned: false, index: 0 }], live);
  eq(skip, { tab: { session: "x", pinned: false, index: 0 }, closed: [] }, "a session no longer live, or already open, is skipped");

  eq(names(putBack([t("p", true), t("a")], { session: "n", pinned: false, index: 0 })), ["p*", "n", "a"], "an unpinned tab never lands among the pinned ones");
  eq(names(putBack([t("p", true), t("a")], { session: "n", pinned: true, index: 5 })), ["p*", "n*", "a"], "a pinned one never lands after an unpinned one");
  eq(names(putBack([t("a")], { session: "n", pinned: false, index: 9 })), ["a", "n"], "an index past the end is the end");
  eq(names(putBack([t("a")], { session: "a", pinned: true, index: 0 })), ["a"], "a session that has a tab stays where it is");
}

// --- a tab keeps its place ----------------------------------------------------
{
  let p: TabPlaces = {};
  eq(chatIn(p, "a"), "a", "a tab never shown opens its session's own chat");
  eq(boardIn(p, "a"), null, "and no board");
  p = notePlace(p, "a", { chat: "h1" });
  eq(chatIn(p, "a"), "h1", "a tab that last showed a helper's chat shows it again");
  eq(chatIn(p, "b"), "b", "another tab keeps its own");
  p = notePlace(p, "a", { board: "d1" });
  eq(p, { a: { chat: "h1", board: "d1" } }, "the board is kept beside the chat");
  eq(boardIn(p, "a"), "d1", "the tab's board comes back with it");
  eq(boardIn(p, "b"), null, "another tab's board never shows over this one");
  ok(notePlace(p, "a", { chat: "h1" }) === p, "noting what is already noted changes nothing");
  p = notePlace(p, "a", { chat: "a" });
  eq(p, { a: { board: "d1" } }, "the back link: the session's own chat, the board kept");
  p = notePlace(p, "a", { board: null });
  eq(p, {}, "a tab with nothing to remember is dropped");
  p = notePlace(notePlace(p, "a", { chat: "h1" }), "b", { board: "d2" });
  eq(dropPlace(p, "a"), { b: { board: "d2" } }, "a closed tab forgets its place");
  ok(dropPlace(p, "zz") === p, "a tab with no place: nothing to drop");
}

{ // many tabs: the wheel, the scroll that shows the open tab, the ⌄ list's keys (07)
  eq(wheelSideways(0, 100, 0, 800), 100, "a mouse wheel's vertical turn scrolls the strip sideways");
  eq(wheelSideways(0, -3, 1, 800), -48, "a wheel that counts lines scrolls 16px a line");
  eq(wheelSideways(0, 1, 2, 800), 800, "a wheel that counts pages scrolls the strip's width");
  eq(wheelSideways(40, 5, 0, 800), null, "a trackpad's sideways swipe is left to scroll the strip itself");
  eq(wheelSideways(0, 0, 0, 800), null, "no turn, nothing to do");
  eq(scrollToShow(0, 400, 100, 200), 0, "a tab already in view leaves the scroll where it is");
  eq(scrollToShow(0, 400, 500, 200), 300, "a tab off the right end scrolls in just far enough to show whole");
  eq(scrollToShow(600, 400, 200, 200), 200, "a tab off the left end scrolls in to its left edge");
  eq(scrollToShow(0, 150, 300, 200), 300, "a tab wider than the view shows its start");
  eq(listStep(0, 3, "ArrowDown"), 1, "Down moves to the next row");
  eq(listStep(2, 3, "ArrowDown"), 0, "Down from the last row wraps to the first");
  eq(listStep(0, 3, "ArrowUp"), 2, "Up from the first row wraps to the last");
  eq([listStep(1, 3, "Home"), listStep(1, 3, "End")], [0, 2], "Home and End go to the ends");
  eq(listStep(0, 3, "x"), null, "a key the list doesn't use");
  eq(listStep(0, 0, "ArrowDown"), null, "an empty list has nowhere to go");
}

{ // dragging a tab into order (06)
  const s = [t("p", true), t("q", true), t("a"), t("b"), t("c")];
  eq(names(moveTab(s, "c", 2)), ["p*", "q*", "c", "a", "b"], "an unpinned tab dragged to the front of its group");
  eq(names(moveTab(s, "a", 5)), ["p*", "q*", "b", "c", "a"], "an unpinned tab dragged past the last tab is the last");
  eq(names(moveTab(s, "a", 4)), ["p*", "q*", "b", "a", "c"], "a tab dragged right lands in the gap it was dropped on");
  eq(names(moveTab(s, "q", 0)), ["q*", "p*", "a", "b", "c"], "a pinned tab dragged among the pinned ones");
  eq(names(moveTab(s, "a", 0)), ["p*", "q*", "a", "b", "c"], "an unpinned tab dropped among the pinned lands at its group's nearest edge, unpinned");
  ok(moveTab(s, "a", 0) === s, "and with the tab already there nothing changes");
  eq(names(moveTab(s, "b", 1)), ["p*", "q*", "b", "a", "c"], "an unpinned tab dropped among the pinned is the first unpinned one");
  eq(names(moveTab(s, "p", 5)), ["q*", "p*", "a", "b", "c"], "a pinned tab dropped among the unpinned is the last pinned one, still pinned");
  ok(moveTab(s, "b", 3) === s && moveTab(s, "b", 4) === s, "a drop beside where the tab stands changes nothing");
  ok(moveTab(s, "zz", 0) === s, "a tab not in the strip changes nothing");
  eq(names(moveTab(abc, "a", -3)), ["a", "b", "c"], "a slot before the strip is its start");
  eq(names(moveTab(abc, "a", 99)), ["b", "c", "a"], "a slot past the strip is its end");
  const lead2 = (tabs: Tab[]) => tabs.every((x, i) => !x.pinned || tabs.slice(0, i).every((y) => y.pinned));
  ok(s.flatMap((x) => [0, 1, 2, 3, 4, 5].map((k) => moveTab(s, x.session, k))).every((r) => lead2(r) && r.filter((x) => x.pinned).length === 2),
    "every drop keeps the pinned tabs leading and pins nothing new");
  eq([groupSlot(s, "a", 0), groupSlot(s, "p", 4), groupSlot(s, "b", 3)], [2, 2, 3], "the marker's slot is clamped inside the group too");
  eq(names(moveBefore(s, "c", "a")), ["p*", "q*", "c", "a", "b"], "a move named by its neighbour");
  eq(names(moveBefore([t("p", true), t("a"), t("n"), t("b"), t("c")], "c", "a")), ["p*", "c", "a", "n", "b"], "a tab another window opened meanwhile stays put");
  eq(names(moveBefore(s, "a", null)), ["p*", "q*", "b", "c", "a"], "before nothing is the end");
  eq(names(moveBefore(s, "a", "gone")), ["p*", "q*", "b", "c", "a"], "a neighbour since closed: the end");
  eq([slotAt([50, 150, 250], 10), slotAt([50, 150, 250], 100), slotAt([50, 150, 250], 300)], [0, 1, 3], "the slot under the pointer, by the tabs' midpoints");
  eq(edgeScroll(500, 0, 1000, 60, 12), 0, "the middle of the strip doesn't scroll");
  eq(edgeScroll(1000, 0, 1000, 60, 12), 12, "at the right end the strip scrolls on at full speed");
  eq(edgeScroll(970, 0, 1000, 60, 12), 6, "nearer the end, faster");
  eq(edgeScroll(-40, 0, 1000, 60, 12), -12, "past the left end it scrolls back at full speed");
  eq([edgeScroll(10, 0, 90, 60, 12), edgeScroll(45, 0, 90, 60, 12)], [-8, 0], "a strip too narrow for two zones gets a third at each end");
}

// Ctrl+Shift+T on a split whose panes have opened again since: they stay where they are.
{
  const split = { t: "split", dir: "row", kids: [{ t: "leaf", id: "s1" }, { t: "leaf", id: "file:a" }, { t: "leaf", id: "s2" }], sizes: [0.4, 0.3, 0.3] };
  const now = [t("s2"), { session: "x", pinned: false, split: { t: "split", dir: "row", kids: [{ t: "leaf", id: "x" }, { t: "leaf", id: "file:a" }], sizes: [0.5, 0.5] } }];
  const back = putBack(now, { session: "s1", pinned: false, index: 0 , split });
  eq(back.map((b) => b.session), ["s1", "s2", "x"], "the split comes back");
  eq(JSON.stringify(back[0].split ?? null), "null", "without the panes open elsewhere: s1 alone is a plain tab");
  ok(putBack([t("s1")], { session: "s1", pinned: false, index: 0, split }).length === 1, "its own tab already open: nothing comes back");
  const pruned = prune([{ session: "s1", pinned: false, split }], (id) => id !== "s1", (id) => id !== "s2");
  eq(pruned.map((p) => p.session), ["file:a"], "a split outlives the session it was named for");
}
