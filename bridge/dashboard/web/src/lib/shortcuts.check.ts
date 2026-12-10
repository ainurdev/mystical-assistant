// Run: node --experimental-strip-types src/lib/shortcuts.check.ts  (from web/)
//
// What a shortcut looks like and what it does, short of the DOM: the keycaps a
// tooltip, a ⌘K row and the ⌘/ sheet draw, ⌘J's walk through NEEDS YOU, an Ask
// card's ⌘1–9 / ⌘↵, and the nudge's count.
import { SHORTCUTS, WHERE, askAt, askEnter, capsOf, keyUsed, nextNeed, nudged, nudgeDue, termLets, type Shortcut } from "./shortcuts.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const same = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

// ---- keycaps ------------------------------------------------------------------
same(capsOf("Ctrl+B", true), [["⌘", "B"]], "Ctrl is ⌘ on a Mac");
same(capsOf("Ctrl+B", false), [["Ctrl", "B"]], "and Ctrl elsewhere");
same(capsOf("Control+Tab", true), [["⌃", "Tab"]], "Control stays ⌃ on a Mac (⌘Tab is the app switcher)");
same(capsOf("Control+R", false), [["Ctrl", "R"]], "Control is plain Ctrl elsewhere");
same(capsOf("Ctrl+Alt+B", true), [["⌥", "⌘", "B"]], "Mac modifiers in Apple's order: ⌃⌥⇧⌘");
same(capsOf("Ctrl+Alt+B", false), [["Ctrl", "Alt", "B"]], "the written order elsewhere");
same(capsOf("Alt+ArrowUp Alt+ArrowDown", true), [["⌥", "↑"], ["⌥", "↓"]], "two alternatives, side by side");
same(capsOf("Shift+Enter", true), [["⇧", "↵"]], "Shift and Enter as glyphs on a Mac");
same(capsOf("Ctrl+Enter", false), [["Ctrl", "Enter"]], "and as words elsewhere");
same(capsOf("Alt+1…9", true), [["⌥", "1…9"]], "a range is one cap");
same(capsOf("/", true), [["/"]], "a bare key");
same(capsOf("Ctrl+.", true), [["⌘", "."]], "punctuation stays itself");

// ---- ⌘J: the sessions in NEEDS YOU, newest first (bridge/notices.py needs) ----
same(nextNeed(["B", "A"], "C"), "B", "from a session nobody waits in: the newest");
same(nextNeed(["B", "A"], null), "B", "with no session open: the newest");
same(nextNeed(["B", "A", "D"], "B"), "A", "from one of them: the one after it");
same(nextNeed(["B", "A", "D"], "D"), "B", "past the oldest: back round to the newest");
same(nextNeed(["B", "B", "A"], "B"), "A", "a session waiting twice counts once");
same(nextNeed(["B"], "B"), null, "only the session you're in: nothing else");
same(nextNeed([], "C"), null, "nothing waiting: nothing");

// ---- Ask cards: ⌘1–9 act on the first question not done, ⌘↵ moves on or sends ----
const qs = [{ multiSelect: false }, { multiSelect: true }, { multiSelect: false }];
const none = new Set<number>();
same(askAt(qs, [false, false, false], none), 0, "keys start on the first question");
same(askAt(qs, [true, false, false], none), 1, "a pick-one question is done once it has an answer");
same(askAt(qs, [true, true, false], none), 1, "a pick-several one keeps the keys while you pick more");
same(askAt(qs, [true, true, false], new Set([1])), 2, "until ⌘↵ moves past it");
same(askAt(qs, [true, true, true], new Set([1])), -1, "all done: no question takes the keys");
same(askEnter(qs, [false, false, false], none), null, "⌘↵ on an unanswered pick-one question does nothing");
same(askEnter(qs, [true, false, false], none), null, "nor on a pick-several one with nothing picked");
same(askEnter(qs, [true, true, false], none), 1, "a pick-several one with picks: ⌘↵ moves past it");
same(askEnter(qs, [true, true, true], none), "send", "every question answered: ⌘↵ sends, like Send");
same(askEnter([{ multiSelect: false }], [true], none), "send", "a one-question card: pick, then ⌘↵ sends");

// ---- the nudge: three times per key at most, never once the key was used ----
const twice = nudged(nudged({}, "Alt+3"), "Alt+3");
ok(nudgeDue({}, "Alt+3"), "a key never nudged is due");
ok(nudgeDue(twice, "Alt+3"), "after two nudges, a third is still due");
ok(!nudgeDue(nudged(twice, "Alt+3"), "Alt+3"), "after three, it stops");
ok(!nudgeDue(keyUsed({}, "Ctrl+B"), "Ctrl+B"), "a key you pressed is never nudged again");
ok(nudgeDue(keyUsed(twice, "Ctrl+B"), "Alt+3"), "each key counts on its own");

// ---- the table: the tab keys, and no key used twice ------------------------------
same(capsOf("Control+PageUp", false), [["Ctrl", "PgUp"]], "PageUp is PgUp elsewhere");
same(capsOf("Control+PageDown", true), [["⌃", "⇟"]], "and ⇟ on a Mac");
const table: Record<string, Shortcut> = SHORTCUTS;
const tabKeys = { last: "Control+Tab", prevTab: "Control+PageUp", nextTab: "Control+PageDown", closeTab: "Ctrl+W", reopenTab: "Ctrl+Shift+T", newSession: "Ctrl+N" };
for (const [name, keys] of Object.entries(tabKeys)) {
  ok(table[name]?.keys === keys && table[name].app === true && table[name].where === "Anywhere", `${name} is ${keys}, anywhere, in the app windows only`);
}
same(SHORTCUTS.last.label, "Back to the last tab", "Ctrl+Tab goes back to the last tab");
// One press does one thing: within a place, and across the places the window
// itself takes keys in (the message box and the editor take theirs first).
const keysIn = (where: string[]) => Object.values(table).filter((x) => where.includes(x.where))
  .flatMap((x) => x.keys.split(" ").map((k) => k.replace(/\bControl\b/g, "Ctrl")));
const once = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i);
for (const w of WHERE) same(once(keysIn([w])), [], `no key used twice in ${w}`);
same(once(keysIn(["Anywhere", "Chat", "Ask cards"])), [], "no key used twice across Anywhere, Chat and Ask cards");

console.log("\nall shortcut checks passed");

// ---- a terminal keeps the shell's keys; the window gets only what a desktop terminal leaves it ----
const key = (code: string, k: string, m: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean } = {}) =>
  ({ code, key: k, ctrlKey: !!m.ctrl, metaKey: !!m.meta, shiftKey: !!m.shift, altKey: !!m.alt });
for (const [code, k] of [["KeyW", "w"], ["KeyN", "n"], ["KeyB", "b"], ["KeyJ", "j"], ["Slash", "/"], ["Digit1", "1"], ["Period", "."]])
  ok(!termLets(key(code, k, { ctrl: true }), false), `Ctrl+${k.toUpperCase()} in a terminal is the shell's`);
ok(!termLets(key("KeyB", "b", { ctrl: true, alt: true }), false), "Ctrl+Alt+B too");
ok(termLets(key("Tab", "Tab", { ctrl: true }), false) && termLets(key("PageDown", "PageDown", { ctrl: true }), false)
  && termLets(key("PageUp", "PageUp", { ctrl: true }), false), "the tab keys are the window's");
ok(termLets(key("KeyT", "T", { ctrl: true, shift: true }), false), "Ctrl+Shift+T brings a tab back off a Mac");
ok(termLets(key("KeyW", "w", { meta: true }), true) && termLets(key("KeyK", "k", { meta: true }), true), "on a Mac every ⌘ chord is the window's");
ok(!termLets(key("KeyW", "w", { ctrl: true }), true) && !termLets(key("KeyT", "T", { ctrl: true, shift: true }), true),
  "and Control is the shell's there, ⌃⇧T included");
ok(termLets(key("Tab", "Tab", { ctrl: true }), true), "⌃Tab still switches tabs on a Mac");
ok(termLets(key("Backquote", "`", { ctrl: true }), false) && termLets(key("Backquote", "`", { ctrl: true }), true),
  "Ctrl+` opens another terminal below, from inside one too");
ok(!termLets(key("Backquote", "~", { ctrl: true, shift: true }), false), "Ctrl+Shift+` stays the shell's in a terminal");
