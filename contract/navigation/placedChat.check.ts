/**
 * What the whole app shows in a chat that came back from another machine, runs on one, or doesn't say: the Queue button
 * and the Session tab, drawn from the `node` texts that contract/projects/real_placed.py recorded from the desktop's own code.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, { cases } = JSON.parse(readFileSync(new URL("../projects/placed.json", import.meta.url), "utf8")) as { cases: Record<string, { page: { body: { session: { node: unknown } } } }> };
const stored = (name: string) => cases[name]!.page.body.session.node;

for (const [name, node, on, queue] of [
  ["on the desktop", stored("on the desktop"), /^Studio$/, true],
  ["came back", stored("came back"), /^Studio$/, false],
  ["on the other machine", stored("on the other machine"), /^Another machine, through Studio$/, false],
  ["unreadable", "{", /^Not clear from what Studio says$/, false],
] as const) test(`a busy chat, ${name}: what its composer offers and its Session tab says`, async (t) => {
  const world = twinWorld(), real = world.link.request.bind(world.link), set: { node: unknown } = { node: null };
  Object.assign(world.link, { request: async (r: Parameters<typeof real>[0]) => { const got = await real(r), one = (got.body as { session?: { id?: string; node?: unknown } } | null)?.session; if (r.nodeId === S && r.path.includes(`sessions/${IDS.shortChat}`) && one) one.node = set.node; return got; } });
  const x = createAppHarness(world); t.after(() => x.end());
  const chat = async () => { await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has("About this chat") && !!x.field("composer"), "the chat"); };
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await chat(); await x.type("composer", "long"); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/); await x.until(() => x.has(/^Stop the work/), "its turn");
  set.node = node; await x.tap(/^Back to the/); await chat(); await x.until(() => x.has(/^Stop the work/), "its turn, read again");
  await x.type("composer", "Also this"); await x.until(() => !!x.grab(/^Add to the work/), "Add");
  if (queue) await x.until(() => x.has("Queue"), "Queue"); else assert.equal(x.has("Queue"), false);
  await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/) || x.sees(/^This session$/i), "the Session tab");
  await x.until(() => on.test(x.texts()[x.texts().lastIndexOf("Runs on") + 1] ?? ""), "where it runs, right under those words");
  assert.equal(x.sees(/^The agent works on Studio with/), name === "on the desktop" || name === "came back");
  assert.equal(x.writes().filter((r) => /\/(run|enqueue|steer)$/.test(r.path)).length, 1, "only the first message left");
});

const RETURNED = stored("came back"), OTHER = "Pick the paper bags";
for (const [name, node, moves] of [["an ordinary chat", null, true], ["a chat that came back", RETURNED, false]] as const) test(`Move it, pressed in the queue of an ordinary busy chat, into ${name}`, async (t) => {
  const world = twinWorld(), desk = world.desktop(S), real = world.link.request.bind(world.link);
  const chats = (desk as unknown as { chats: Map<string, { chat: { id: string; title: string; project: string } }> }).chats, model = chats.get(IDS.shortChat)!, id = "c0".repeat(16);
  chats.set(id, { ...structuredClone(model), chat: { ...structuredClone(model.chat), id, title: OTHER } });
  Object.assign(world.link, { request: async (r: Parameters<typeof real>[0]) => { const got = await real(r), one = (got.body as { session?: { node?: unknown } } | null)?.session; if (r.nodeId === S && r.path.includes(`sessions/${id}`) && one) one.node = node; return got; } });
  const x = createAppHarness(world); t.after(() => x.end());
  desk.sendThere(IDS.shortChat, "long"); desk.queueThere(IDS.shortChat, "Then the maps");
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has(/^Queue on Studio: 1 waiting/), "its queue");
  const before = x.writes().length;
  await x.tap(/^Queue on Studio: 1 waiting/); await x.until(() => x.has(/^Number 1, Then the maps/), "what waits"); await x.tap(/^Number 1, Then the maps/);
  await x.until(() => !!x.grab("Move to another chat…"), "Move"); await x.tap("Move to another chat…");
  await x.until(() => x.has(new RegExp(OTHER)), "the other chat is offered"); await x.tap(new RegExp(`${OTHER}(?!.*Studio)`)); await x.until(() => x.has("Move it"), "the question"); await x.tap("Move it");
  if (moves) {
    await x.until(() => x.sees("Moved to the other chat."), "it went");
    assert.deepEqual(x.writes().slice(before).map((r) => r.path), ["/node/api/queue/move"]);
    return;
  }
  await x.until(() => x.sees("Nothing was sent. That chat has worked on another machine before. A queued prompt doesn't carry its folder, so it could run in another one."), "the reason");
  assert.equal(x.writes().length, before, "nothing left"); assert.ok(x.has(/^Number 1, Then the maps/), "and it still waits here");
});
