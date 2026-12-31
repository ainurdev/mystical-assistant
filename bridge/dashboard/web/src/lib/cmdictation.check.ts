// Run: node --experimental-strip-types src/lib/cmdictation.check.ts  (from web/)
//
// Spoken words landing in a draft that is being edited meanwhile.
import assert from "node:assert";
import { test } from "node:test";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { begin, cancel, clean, dictation, end, original, partial, settle, swaps } from "./cmdictation.ts";
import { behind, spaced } from "../../../../../shared/dictation/spacing.ts";

function box(doc: string, caret = doc.length) {
  const v = {
    state: EditorState.create({ doc, selection: { anchor: caret }, extensions: [history(), dictation, swaps] }),
    dispatch(...s: TransactionSpec[]) { v.state = v.state.update(...s).state; },
    get text() { return v.state.doc.toString(); },
    get head() { return v.state.selection.main.head; },
    say(t: string) { v.dispatch(partial(v.state, t)!); },
    settle(t: string) { settle(v, t); },
    /** You typing `s` over from..to; the caret ends behind it. */
    type(from: number, s: string, to = from) { v.dispatch({ changes: { from, to, insert: s }, selection: { anchor: from + s.length }, userEvent: "input.type" }); },
    undo() { undo({ state: v.state, dispatch: (tr) => { v.state = tr.state; } }); },
  };
  v.dispatch(begin(v.state));
  return v;
}

test("a partial is replaced as it grows, then by the settled text; the next stretch follows", () => {
  const b = box("");
  b.say("fix"); b.say("fix the lock in"); b.say("fix the login");
  assert.equal(b.text, "fix the login");
  b.settle("Fix the login.");
  b.say("then"); b.settle("Then test.");
  assert.equal(b.text, "Fix the login. Then test.");
  assert.equal(b.head, b.text.length);
});
test("the caret in the middle of a draft: the words still go at the end, and the caret with them", () => {
  const b = box("Please now.", 6);
  b.say("look");
  assert.equal(b.text, "Please now. look");
  b.settle("Look here.");
  assert.equal(b.text, "Please now. Look here.");
  assert.equal(b.head, b.text.length);
});
test("recordings in a row with edits between: each goes at the end and touches nothing before it", () => {
  const b = box("Typed.");
  b.say("fir"); b.say("first"); b.settle("First."); b.dispatch(end());
  b.type(0, "Note: "); b.type(b.text.length, "\nMore typing");
  const before = b.text;
  b.dispatch(begin(b.state));
  for (const t of ["s", "sec", "second one"]) { b.say(t); assert.ok(b.text.startsWith(before), "earlier text untouched by a partial"); }
  b.settle("Second."); b.dispatch(end());
  assert.equal(b.text, "Note: Typed. First.\nMore typing Second.");
  b.dispatch(begin(b.state));
  b.say("third"); b.settle("Third."); b.say("fourth");
  cancel(b);
  assert.equal(b.text, "Note: Typed. First.\nMore typing Second.", "cancel takes only this recording's words");
});
test("one recording that comes at once at its end goes behind what you typed meanwhile", () => {
  const b = box("One.");
  b.type(4, " Two.");
  b.settle("Three.");
  assert.equal(b.text, "One. Two. Three.");
});
test("typing elsewhere while words come: both stay, and the caret stays yours", () => {
  const b = box("one ");
  b.say("two");
  b.type(0, "Zero ");
  assert.equal(b.head, 5);
  b.say("two three");
  assert.equal(b.text, "Zero one two three");
  assert.equal(b.head, 5);
  b.settle("Two, three.");
  assert.equal(b.text, "Zero one Two, three.");
});
test("typed right behind the partial: it stays behind the words", () => {
  const b = box("");
  b.say("hello");
  b.type(5, " (typed)");
  b.say("hello there");
  assert.equal(b.text, "hello there (typed)");
  b.settle("Hello there."); b.say("more");
  assert.equal(b.text, "Hello there. (typed) more");
});
test("typed before the first word came: the words go behind it", () => {
  const b = box("");
  b.type(0, "Note:");
  b.say("hello");
  assert.equal(b.text, "Note: hello");
});
test("edited inside the partial: yours stays, and only later words are added", () => {
  const b = box("");
  b.say("meet at tree");
  b.type(8, "three", 12);
  b.say("meet at tree today");
  assert.equal(b.text, "meet at three today");
  b.settle("Meet at tree today, please.");
  assert.equal(b.text, "meet at three today, please.");
  b.say("bye");
  assert.equal(b.text, "meet at three today, please. bye");
});
test("the whole draft cleared mid-way: old words don't come back, new ones do", () => {
  const b = box("old ");
  b.say("one two");
  b.type(0, "", b.text.length);
  b.settle("One two three.");
  assert.equal(b.text, "three.");
});
test("cancel takes out this recording's words and nothing else", () => {
  const b = box("Draft.", 6);
  b.settle("First.");
  b.settle("Second.");
  b.say("third");
  assert.equal(b.text, "Draft. First. Second. third");
  cancel(b);
  assert.equal(b.text, "Draft.");
  assert.equal(b.state.field(dictation), null);
});
test("cancel leaves a stretch you edited, and what you typed", () => {
  const b = box("");
  b.settle("Keep this.");
  b.settle("Drop this.");
  b.type(5, "THAT", 9);
  b.type(0, "> ");
  cancel(b);
  assert.equal(b.text, "> Keep THAT.");
});
test("undo steps over settled stretches, never into a partial", () => {
  const b = box("Draft.");
  b.say("on"); b.say("one"); b.settle("One.");
  b.say("tw"); b.settle("Two.");
  b.undo();
  assert.equal(b.text, "Draft. One.");
  b.undo();
  assert.equal(b.text, "Draft.");
});
test("a selection is never replaced", () => {
  let s = EditorState.create({ doc: "abc def", selection: { anchor: 0, head: 3 }, extensions: [dictation] });
  s = s.update(begin(s)).state;
  s = s.update(partial(s, "x")!).state;
  assert.equal(s.doc.toString(), "abc def x");
});
test("over: what is on show stays, and later words have nowhere to go", () => {
  const b = box("");
  b.say("half a");
  b.dispatch(end());
  assert.equal(b.text, "half a");
  assert.equal(partial(b.state, "ghost"), null);
});
test("cleaned up: only this recording's words change, in one step, and they come back", () => {
  const b = box("Typed, uh.");
  b.settle("So fix fix it."); b.settle(""); b.settle("Then then test.");
  assert.equal(clean(b, ["Fix it.", "Then test."]), "changed");
  assert.equal(b.text, "Typed, uh. Fix it. Then test.");
  assert.equal(b.head, b.text.length);
  b.type(b.text.length, " More.");
  assert.ok(original(b));
  assert.equal(b.text, "Typed, uh. So fix fix it. Then then test. More.");
  assert.ok(!original(b), "once");
  const u = box("Typed.");
  u.settle("So fix fix it.");
  clean(u, ["Fix it."]);
  u.undo();
  assert.equal(u.text, "Typed. So fix fix it.");
});
test("cleaned up: a stretch you edited stays yours, and one whose edit failed stays as said", () => {
  const b = box("");
  b.settle("One one."); b.settle("Two two."); b.settle("Three three.");
  b.type(0, "THE ONE", 7);
  assert.equal(clean(b, ["One.", "Two.", null]), "changed");
  assert.equal(b.text, "THE ONE. Two. Three three.");
  b.type(9, "2", 12);
  assert.ok(!original(b));
  const c = box("");
  c.say("meet at tree"); c.type(8, "three", 12); c.settle("Meet at tree today.");
  assert.equal(clean(c, ["Meet at the tree today."]), "yours");
  assert.equal(c.text, "meet at three today.");
  const d = box("");
  d.settle("Fine.");
  assert.equal(clean(d, ["Fine."]), "same");
  assert.equal(d.state.field(dictation), null);
});
test("spaces", () => {
  assert.equal(spaced("hi", "", ""), "hi");
  assert.equal(spaced("hi", "a", "b"), " hi ");
  assert.equal(spaced(", then", "a", ""), ", then");
  assert.equal(spaced("hi", "(", ")"), "hi");
  assert.equal(spaced("hi", "\n", "\n"), "hi");
  assert.equal(spaced("世界", "好", ""), "世界");
  assert.equal(spaced("hi", ".", ""), " hi");
  assert.equal(behind("Old draft", "New words."), "Old draft New words.");
  assert.equal(behind("", "New."), "New.");
});
