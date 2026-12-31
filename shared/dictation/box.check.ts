// Run: node --test shared/dictation/box.check.ts
//
// Spoken words landing in a plain text that is being edited meanwhile: the cases of the dashboard's
// lib/cmdictation.check.ts, less the caret and undo, so both boxes behave the same.
import assert from "node:assert";
import { test } from "node:test";
import { SpokenBox } from "./box.ts";

class Typing extends SpokenBox {
  say(t: string) { this.partial(t); }
  type(from: number, s: string, to = from) { this.typed(this.text.slice(0, from) + s + this.text.slice(to)); }
}
function box(doc: string) { const b = new Typing(doc); b.begin(); return b; }

test("a partial is replaced as it grows, then by the settled text; the next stretch follows", () => {
  const b = box("");
  b.say("fix"); b.say("fix the lock in"); b.say("fix the login");
  assert.equal(b.text, "fix the login");
  b.settle("Fix the login.");
  b.say("then"); b.settle("Then test.");
  assert.equal(b.text, "Fix the login. Then test.");
});
test("the words go at the end", () => {
  const b = box("Please now.");
  b.say("look");
  assert.equal(b.text, "Please now. look");
  b.settle("Look here.");
  assert.equal(b.text, "Please now. Look here.");
});
test("recordings in a row with edits between: each goes at the end and touches nothing before it", () => {
  const b = box("Typed.");
  b.say("fir"); b.say("first"); b.settle("First."); b.end();
  b.type(0, "Note: "); b.type(b.text.length, "\nMore typing");
  const before = b.text;
  b.begin();
  for (const t of ["s", "sec", "second one"]) { b.say(t); assert.ok(b.text.startsWith(before), "earlier text untouched by a partial"); }
  b.settle("Second."); b.end();
  assert.equal(b.text, "Note: Typed. First.\nMore typing Second.");
  b.begin();
  b.say("third"); b.settle("Third."); b.say("fourth");
  b.cancel();
  assert.equal(b.text, "Note: Typed. First.\nMore typing Second.", "cancel takes only this recording's words");
});
test("one recording that comes at once at its end goes behind what you typed meanwhile", () => {
  const b = box("One.");
  b.type(4, " Two.");
  b.settle("Three.");
  assert.equal(b.text, "One. Two. Three.");
});
test("typing elsewhere while words come: both stay", () => {
  const b = box("one ");
  b.say("two");
  b.type(0, "Zero ");
  b.say("two three");
  assert.equal(b.text, "Zero one two three");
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
  const b = box("Draft.");
  b.settle("First.");
  b.settle("Second.");
  b.say("third");
  assert.equal(b.text, "Draft. First. Second. third");
  b.cancel();
  assert.equal(b.text, "Draft.");
});
test("cancel leaves a stretch you edited, and what you typed", () => {
  const b = box("");
  b.settle("Keep this.");
  b.settle("Drop this.");
  b.type(5, "THAT", 9);
  b.type(0, "> ");
  b.cancel();
  assert.equal(b.text, "> Keep THAT.");
});
test("cleaned up: only this recording's words change, and they come back", () => {
  const b = box("Typed, uh.");
  b.settle("So fix fix it."); b.settle(""); b.settle("Then then test.");
  assert.equal(b.clean(["Fix it.", "Then test."]), "changed");
  assert.equal(b.text, "Typed, uh. Fix it. Then test.");
  b.type(b.text.length, " More.");
  assert.ok(b.original());
  assert.equal(b.text, "Typed, uh. So fix fix it. Then then test. More.");
  assert.ok(!b.original(), "once");
});
test("cleaned up: a stretch you edited stays yours, and one whose edit failed stays as said", () => {
  const b = box("");
  b.settle("One one."); b.settle("Two two."); b.settle("Three three.");
  b.type(0, "THE ONE", 7);
  assert.equal(b.clean(["One.", "Two.", null]), "changed");
  assert.equal(b.text, "THE ONE. Two. Three three.");
  b.type(9, "2", 12);
  assert.ok(!b.original());
  const c = box("");
  c.say("meet at tree"); c.type(8, "three", 12); c.settle("Meet at tree today.");
  assert.equal(c.clean(["Meet at the tree today."]), "yours");
  assert.equal(c.text, "meet at three today.");
  const d = box("");
  d.settle("Fine.");
  assert.equal(d.clean(["Fine."]), "same");
});
test("over: what is on show stays, and later words have nowhere to go", () => {
  const b = box("");
  b.say("half a");
  assert.deepEqual(b.partialAt, { from: 0, to: 6 });
  b.end();
  b.partial("ghost"); b.settle("ghost");
  assert.equal(b.text, "half a");
});
