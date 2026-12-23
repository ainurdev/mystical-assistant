// Run: node --experimental-strip-types src/lib/sidesearch.check.ts  (from web/)
//
// The sidebar search: a project's name or path finds it and its chats, and the suggestions
// rank a name that starts with the needle over one that only contains it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hitTarget, chatMatches, fit, projectHay, rank, stepPick } from "./sidesearch.ts";

test("a name starting with the needle beats a word of it, which beats anywhere, which beats the path", () => {
  assert.equal(fit("finance", "/finance", "fin"), 0);
  assert.equal(fit("finance-app", "/finance-app", "app"), 1);
  assert.equal(fit("myapp", "/myapp", "app"), 2);
  assert.equal(fit("web", "/projects/honestgroup/web", "honest"), 3);
  assert.equal(fit("web", "/web", "zzz"), -1);
  assert.equal(fit("web", "/web", ""), -1);
});

test("a chat matches by its project's name or path, not only its title and branch", () => {
  const hay = projectHay("mystical-assistant", "/projects/private/mystical-assistant", "~/Documents/projects/private/mystical-assistant");
  assert.ok(chatMatches("mystical", "fix the sidebar", "main", hay));
  assert.ok(chatMatches("private/myst", "fix the sidebar", "main", hay));
  assert.ok(chatMatches("sidebar", "fix the sidebar", "main", hay));
  assert.ok(chatMatches("feat/x", "untitled", "feat/x", projectHay("a", "/a")));
  assert.ok(!chatMatches("rivendell", "fix the sidebar", "main", hay));
});

test("rank keeps the best fits, in the given order within a fit, and caps", () => {
  const ps = [
    { n: "my-finance", p: "/my-finance" },
    { n: "finance-app", p: "/finance-app" },
    { n: "atlas", p: "/finance/atlas" },
    { n: "finance", p: "/finance" },
  ];
  const got = rank(ps, "finance", (x) => x.n, (x) => x.p, 3).map((x) => x.n);
  assert.deepEqual(got, ["finance-app", "finance", "my-finance"]);
});

test("arrows wrap, and from none land on an end", () => {
  assert.equal(stepPick(-1, 3, 1), 0);
  assert.equal(stepPick(-1, 3, -1), 2);
  assert.equal(stepPick(2, 3, 1), 0);
  assert.equal(stepPick(0, 3, -1), 2);
  assert.equal(stepPick(0, 0, 1), -1);
});

// Picking a transcript hit: the message it was found in, or only the chat from an older bridge.
const said = { session_id: "s", title: "t", project: "/p", at: 1, snippet: "x" };
console.assert(JSON.stringify(hitTarget({ ...said, turn: "a", kind: "result", seq: 0 }, "x")) === '{"turn":"a","seq":0,"q":"x"}', "an event's seq, 0 too");
console.assert(hitTarget({ ...said, turn: "a", kind: "prompt", seq: null }, "x")?.seq === null, "a prompt has none");
console.assert(hitTarget(said, "x") === null, "a bridge that doesn't say");
