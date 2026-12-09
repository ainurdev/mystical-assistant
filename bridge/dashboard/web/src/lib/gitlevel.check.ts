// Run: node --experimental-strip-types src/lib/gitlevel.check.ts  (from web/)
//
// The GIT row's caption says where the level in force comes from, and what the next scope up says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GIT_LEVELS, gitLevelSays, type GitLevelState } from "./gitlevel.ts";

const base: GitLevelState = { level: "ask", source: "default", levels: ["off", "ask", "commit", "push"], default: "ask",
  machine: null, project: null, chat: null, project_key: "/p" };

test("four levels, lowest first", () => {
  assert.deepEqual(GIT_LEVELS.map((l) => l.id), ["off", "ask", "commit", "push"]);
});

test("each source says what governs it and what's above", () => {
  assert.match(gitLevelSays(base), /default/);
  assert.match(gitLevelSays({ ...base, level: "off", source: "machine", machine: "off" }), /machine/);
  assert.equal(gitLevelSays({ ...base, level: "push", source: "project", project: "push", machine: "off" }),
    "this project's · machine Off elsewhere");
  assert.equal(gitLevelSays({ ...base, level: "push", source: "chat", chat: "push", project: "commit", machine: "off" }),
    "this chat only · else project Commit");
  assert.equal(gitLevelSays({ ...base, level: "push", source: "chat", chat: "push", machine: "off" }),
    "this chat only · else machine Off");
});
