// Run: node --test shared/dictation/answers.check.ts
//
// What a voice can say on a card. The point is what must NOT count: a permission is never given by
// a negated, mixed, longer or lasting phrase, and an unclear answer picks nothing.
import assert from "node:assert";
import { test } from "node:test";
import { asksPermission, permissionAnswer, questionAnswer } from "./answers.ts";

test("a whole phrase allows once or denies", () => {
  for (const t of ["Allow.", "allow", "Allow it.", "Allow once!", "Yes, allow it.", "ALLOW THIS"]) assert.equal(permissionAnswer(t), "allow", t);
  for (const t of ["Deny.", "No, deny it.", "Don't allow.", "Don’t allow it.", "Do not allow this."]) assert.equal(permissionAnswer(t), "deny", t);
});
test("nothing else ever allows", () => {
  for (const t of ["", "Yes.", "No.", "OK", "Sure, go ahead.", "Allow?", "Should I allow it?", "Never allow.", "Not allow.", "I don't want to allow it.", "Allow. No, deny.", "Allow, deny",
    "Deny. Allow.", "Allow. Allow.", "Always allow.", "Allow always.", "Allow everything.", "Allow all.", "Allow it for this chat.", "Always allow in this turn.", "Allow it, but not the last one.",
    "He said allow.", "Allow Bash.", "Allowed.", "Aloud.", "A loud", "Disallow.", "Please allow it", "[laughs] Allow.", "Allow…", "Permit.", "Approve.", "Don't deny.", "Do not deny it.", "Don't, allow", "allow\nit now"]) assert.equal(permissionAnswer(t), null, t);
});
test("no phrase with a no in it reads as allow", () => {
  for (const no of ["no", "not", "don't", "do not", "never", "deny", "cancel", "stop", "wait"]) for (const a of ["allow", "allow it", "yes allow it", "allow once"]) {
    assert.notEqual(permissionAnswer(`${no} ${a}`), "allow", `${no} ${a}`);
    assert.notEqual(permissionAnswer(`${a} ${no}`), "allow", `${a} ${no}`);
    assert.notEqual(permissionAnswer(`${a}, ${no}`), "allow", `${a}, ${no}`);
  }
});

const o = (...l: string[]) => l.map((label) => ({ label }));
const color = { header: "Color", question: "Which?", options: o("Blue (Recommended)", "Dark blue", "Red") };
test("one option named, however you say it, is picked", () => {
  for (const t of ["Blue.", "the blue one", "I'd like blue, please.", "Option A.", "A", "the first one", "Number one.", "one, blue"]) assert.deepEqual(questionAnswer(t, color), { pick: ["Blue (Recommended)"] }, t);
  assert.deepEqual(questionAnswer("Dark blue.", color), { pick: ["Dark blue"] });
  assert.deepEqual(questionAnswer("let's go with the third one", { ...color, options: o("x", "y", "z") }), { text: "let's go with the third one" });
  assert.deepEqual(questionAnswer("third", color), { pick: ["Red"] });
});
test("several named: none on a pick-one question, all on a pick-several one", () => {
  assert.ok("unclear" in questionAnswer("Blue and red.", color));
  assert.ok("unclear" in questionAnswer("Blue, red", color));
  assert.deepEqual(questionAnswer("Red and dark blue.", { ...color, multiSelect: true }), { pick: ["Dark blue", "Red"] });
});
test("anything more is your own words, and nothing is picked", () => {
  for (const t of ["Not blue.", "Blue but with a white border.", "Whatever you think is best.", "Don't use red.", "Neither."]) assert.deepEqual(questionAnswer(t, color), { text: t }, t);
  assert.ok("unclear" in questionAnswer("  ", color));
});
test("a question that gives permission isn't one a voice may answer", () => {
  assert.ok(asksPermission({ ...color, options: o("Allow", "Deny") }));
  assert.ok(asksPermission({ ...color, options: o("A) Yes, allow it", "Later") }));
  assert.ok(asksPermission({ ...color, options: o("Always allow", "Skip") }));
  for (const no of ["Don't", "Don’t", "Don‘t", "Donʼt", "Don`t", "Don´t", "Don＇t", "Dont", "DON’T", "No, don’t", "B · Don’t", "“Don’t"]) for (const verb of ["allow", "approve it", "grant access"]) {
    assert.ok(asksPermission({ ...color, options: o("Skip", `${no} ${verb}`) }), `${no} ${verb}`);
  }
  for (const yes of ["Yes — allow it", "Yes: allow", "No - deny", "Always, allow", "Never allow", "Don’t ever allow", "I don’t allow", "OK, allow", "Yes, please allow", "Do not allow"]) assert.ok(asksPermission({ ...color, options: o("Skip", yes) }), yes);
  assert.ok(!asksPermission({ ...color, options: o("Don’t cache it", "Yes — red") }));
  assert.ok(asksPermission({ ...color, header: "Access" }));
  assert.ok(asksPermission({ ...color, computer: {} }));
  assert.ok(!asksPermission(color));
  assert.ok(!asksPermission({ ...color, options: o("The allow list", "Red") }));
});
