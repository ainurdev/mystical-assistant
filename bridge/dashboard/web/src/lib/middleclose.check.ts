// Run: node --experimental-strip-types src/lib/middleclose.check.ts  (from web/)
//
// A middle click that closes a tab must not paste the primary selection into
// the composer. There is no DOM in these checks, so this models what a Linux
// browser does with a middle click: mousedown on what's under the pointer,
// mouseup on what's under it *then* (the layout may have moved), auxclick, and
// the primary paste last as the release's default action, into the editable
// under the pointer or the focused one. The tab sits over the spot the composer slides
// into once the tab is gone.
import { _setClock, guardPaste, middleClose, PASTE_GUARD_MS, type MiddleEvent } from "./middleclose.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};

type Handlers = Partial<Record<"onMouseDown" | "onMouseUp" | "onAuxClick", (e: MiddleEvent) => void>>;
type El = { name: string; editable: boolean; on: Handlers };

let now = 1000;
_setClock(() => now);

// The window, for guardPaste: capture listeners on "paste".
const pasteListeners: ((e: Event) => void)[] = [];
const win = {
  addEventListener: (_t: "paste", fn: (e: Event) => void) => { pasteListeners.push(fn); },
  removeEventListener: (_t: "paste", fn: (e: Event) => void) => { pasteListeners.splice(pasteListeners.indexOf(fn), 1); },
};
const unguard = guardPaste(win);

const PRIMARY = "some selected text";

/** One middle (or other) click at the tab's spot. `honorsMouseUp: false` is an
 *  engine that pastes even when mouseup was cancelled, for the guard. */
function click(opts: { tab: Handlers | null; composerFocused: boolean; button?: number; honorsMouseUp?: boolean; at?: "tab" | "composer" }) {
  const button = opts.button ?? 1;
  const composer: El & { value: string } = { name: "composer", editable: true, on: {}, value: "draft" };
  let tabOpen = opts.tab !== null;
  const tab: El = { name: "tab", editable: false, on: opts.tab ?? {} };
  const under = (): El => (opts.at === "composer" ? composer : tabOpen ? tab : composer);
  const closes = { n: 0 };
  // The handlers close via this, which removes the tab: the composer slides under the pointer.
  closeTab = () => { closes.n++; tabOpen = false; };

  const fire = (el: El, kind: keyof Handlers) => {
    let prevented = false;
    el.on[kind]?.({ button, preventDefault: () => { prevented = true; }, stopPropagation: () => {} });
    return prevented;
  };

  const downOn = under();
  fire(downOn, "onMouseDown");
  now += 80;
  const upOn = under();
  const upPrevented = fire(upOn, "onMouseUp");
  // Chromium's order: mouseup, then click/auxclick, then the primary paste as
  // the release's default, aimed at the mouseup's node or the focused editable.
  if (button !== 0 && downOn === upOn) fire(upOn, "onAuxClick");
  if (button === 1 && (!upPrevented || opts.honorsMouseUp === false)) {
    const into = upOn.editable ? upOn : opts.composerFocused ? composer : null;
    if (into) {
      let pastePrevented = false;
      const ev = { preventDefault: () => { pastePrevented = true; }, stopImmediatePropagation: () => {} } as unknown as Event;
      for (const fn of pasteListeners) fn(ev);
      if (!pastePrevented) composer.value += PRIMARY;
    }
  }
  now += 10;
  return { value: composer.value, closes: closes.n };
}

let closeTab = () => {};
const close = () => closeTab();

// What the tabs did before: the editor's file tab closed on mousedown; the split
// tab closed on auxclick and cancelled nothing.
const oldEditor: Handlers = { onMouseDown: (e) => { if (e.button === 1) { e.preventDefault(); close(); } } };
const oldSplit: Handlers = { onAuxClick: (e) => { if (e.button === 1) close(); } };

now += 1000;
ok(click({ tab: oldEditor, composerFocused: false }).value !== "draft", "before: closing on mousedown let the release paste into the composer that slid under the pointer");
now += 1000;
ok(click({ tab: oldSplit, composerFocused: true }).value !== "draft", "before: a split tab's middle close pasted into the focused composer");

for (const focused of [false, true]) {
  now += 1000;
  const r = click({ tab: middleClose(close), composerFocused: focused });
  ok(r.closes === 1, `middleClose closes the tab (composer ${focused ? "focused" : "not focused"})`);
  ok(r.value === "draft", `middleClose leaves the composer's value alone (composer ${focused ? "focused" : "not focused"})`);
}

now += 1000;
const stubborn = click({ tab: middleClose(close), composerFocused: true, honorsMouseUp: false });
ok(stubborn.closes === 1 && stubborn.value === "draft", "an engine that pastes despite the cancelled mouseup: the paste guard drops it");

// Middle-click paste straight into the composer, no tab closed: still pastes.
now += 1000;
ok(click({ tab: null, composerFocused: true, at: "composer" }).value === "draft" + PRIMARY, "a middle click on the composer itself still pastes");

// Just after a close the guard is up; past PASTE_GUARD_MS it is down again.
now += 1000;
click({ tab: middleClose(close), composerFocused: false });
now += PASTE_GUARD_MS;
ok(click({ tab: null, composerFocused: true, at: "composer" }).value === "draft" + PRIMARY, `a paste ${PASTE_GUARD_MS}ms+ after a close goes through`);

// Left clicks are left alone: no preventDefault, no close.
now += 1000;
let leftPrevented = false;
const h = middleClose(() => { throw new Error("left click closed the tab"); });
for (const k of ["onMouseDown", "onMouseUp", "onAuxClick"] as const)
  h[k]({ button: 0, preventDefault: () => { leftPrevented = true; }, stopPropagation: () => {} });
ok(!leftPrevented, "a left press/release isn't cancelled (clicks and drags keep working)");

unguard();
ok(pasteListeners.length === 0, "guardPaste's uninstaller removes its listener");
