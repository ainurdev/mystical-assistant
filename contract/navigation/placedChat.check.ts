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
