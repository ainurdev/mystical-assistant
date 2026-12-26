/* The switch for the Codex hook warning, in the development build's own mock (mobile/src/dev/mock.tsx) under the app itself.
   devMock.ts says what is pretended. No layout and no screen reader: those are for an emulator. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { StoredEvent, Turn } from "../../shared/node/wire.ts";
import { HOOKS_TEXT, HOOKS_TITLE } from "../../shared/sessions/hooks.ts";
import { HOOK_CHAT, HOOK_TITLE } from "../mock/hookWarning.ts";
import { IDS } from "../mock/index.ts";
import { openDevMock } from "./devMock.ts";

const SWITCH = `Studio lists '${HOOK_TITLE}'`;

test("off, the sample desktops are as they were; on, the reported Codex turn alone has one warning, seen and spoken", async (t) => {
  const x = await openDevMock(t);
  const row = new RegExp(`^${HOOK_TITLE}`), labels = (id: string) => x.nodes().filter((n) => n.props["testID"] === id).map((n) => n.props["accessibilityLabel"]);
  assert.equal(x.has(row), false, "not there by itself");

  await x.tap("Settings"); await x.until(() => x.has(SWITCH), "the switch"); await x.tap(SWITCH); await x.tap(SWITCH);
  // The smoke test scrolls a set number of times to what stands above it.
  const ids = x.nodes(), at = (f: (n: (typeof ids)[number]) => boolean) => ids.findIndex(f);
  assert.ok(at((n) => n.props["accessibilityLabel"] === SWITCH) > at((n) => n.props["testID"] === "mock-writes"));
  await x.back(); await x.refresh(); await x.until(() => x.has(row), "its row"); await x.tap(row); await x.until(() => x.sees("There are 12 pears."), "the chat");

  assert.deepEqual(labels("turn-warning"), [`${HOOKS_TITLE}. ${HOOKS_TEXT}`]);
  const told = x.texts(), place = (s: string) => { const i = told.indexOf(s); assert.ok(i >= 0, s); assert.equal(told.lastIndexOf(s), i, `${s}: once`); return i; };
  // As it is stored: twice in the first turn, never in the second, and both turns are Codex's.
  const { turns, events } = await x.ask<{ turns: Turn[]; events: StoredEvent[] }>(IDS.studio, `sessions/${HOOK_CHAT}`), kinds = (turn: Turn) => events.filter((e) => e.turn_id === turn.id).map((e) => e.type);
  assert.deepEqual(turns.map((u) => [u.prompt, u.runtime, kinds(u)]), [
    ["Count the pears", "acp:codex", ["log", "tool", "tool_done", "log", "text", "result"]], ["What does the old note say?", "acp:codex", ["text", "result"]]]);
  // As it is drawn: the list is upside down, so its first row is the newest and the lowest on the screen.
  assert.ok(x.nodes().some((n) => n.props["inverted"] === true));
  const order = ["The old note says that Codex didn't trust Mystical's hooks one day in spring.", "What does the old note say?", "There are 12 pears.", HOOKS_TITLE, HOOKS_TEXT, "Count the pears"].map(place);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "between the reported turn's prompt and its answer");
  assert.doesNotMatch(told.join("\n"), /wouldn't trust|hold OFF/, "the desktop's own line stays out of sight");
});

test("it is the desktop's own event, word for word, on a chat that Codex runs", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), said = /^const SAID = "(.+)";$/m.exec(read("../../shared/sessions/hooks.ts"))![1]!;
  const there = /ensure_trust\([\s\S]*?"text": ((?:"[^"\n]*"\s*)+)/.exec(read("../../bridge/runner.py"))![1]!;
  assert.equal([...there.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]).join(""), said);
  assert.ok(read("../mock/hookWarning.ts").includes(`{ type: "log", src: "codex", text: "${said}" }`));
  assert.match(HOOK_CHAT, /^[0-9a-f]{32}$/);
});
