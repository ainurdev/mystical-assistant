/* The development build's own mock starts, with nothing in it switched on, and samples of two parts are chats of their own. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "../mock/index.ts";
import { DOC_CHATS } from "../projectDocs/mock.ts";
import { VIEW_CHATS } from "../views/mock.ts";
import { openDevMock } from "./devMock.ts";

const STUDIO = { [DOC_CHATS.main]: "Tidy the docs", [DOC_CHATS.worktree]: "Checkout page", [VIEW_CHATS.numbers]: "Close the month", [VIEW_CHATS.odd]: "Odd views" };

test("the mock starts, and the sample docs and the sample views are each a chat of their own that opens", async (t) => {
  const x = await openDevMock(t), { sessions } = await x.ask<{ sessions: { id: string; title: string }[] }>(IDS.studio, "sessions");
  assert.deepEqual(Object.fromEntries(sessions.filter((c) => Object.values(STUDIO).includes(c.title)).map((c) => [c.id, c.title])), STUDIO);
  // The sidebar stays drawn behind an open chat, so only what is in the chat's own frame counts: its header and its messages.
  type Node = ReturnType<typeof x.nodes>[number];
  const under = (n: Node, ok: (k: Node) => boolean): boolean => ok(n) || n.kids.some((k) => under(k, ok));
  const opened = () => { const n = x.nodes().findLast((k) => under(k, (m) => /^Back to the sidebar/.test(String(m.props["accessibilityLabel"] ?? ""))) && under(k, (m) => m.props["testID"] === "transcript")); return n ? x.words(n) : ""; };
  const MONTH = "Close the month", ASKED = "How did November go?", DOCS = "Tidy the docs";
  await x.tap(/^Close the month/); await x.until(() => opened().includes(ASKED), "the views"); assert.deepEqual([opened().includes(MONTH), opened().includes(DOCS)], [true, false]);
  await x.tap(/^Back to the sidebar/); await x.until(() => x.has(/^Tidy the docs/), "the lists");
  // This one has no messages: its docs are in the Docs tab.
  await x.tap(/^Tidy the docs/); await x.until(() => opened().includes(DOCS), "the docs"); assert.deepEqual([opened().includes(MONTH), opened().includes(ASKED)], [false, false]);
});

test("what a sample desktop sends as bytes gets through every mock that stands in front of it: a picture and a code map", async (t) => {
  const x = await openDevMock(t), S = IDS.studio;
  assert.equal(await x.bytes(S, `chat-images/file?session=${IDS.shortChat}&path=${encodeURIComponent(".mystical/images/2026-12-25_08-00-00.png")}`), "image/png");
  assert.match(String(await x.bytes(S, `graph/html?project=${encodeURIComponent("/shop")}`)), /^text\/html/);
});
