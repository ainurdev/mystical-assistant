/**
 * Work, "Ask for a command", by its own field and buttons in the app itself: typing and editing ask nothing and leave the chat's own
 * message alone, and a double press on the yes asks once. Nothing starts.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { addFlows } from "../flows/mock.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, DRAFT = "my own draft", LABEL = "What do you want to do, in a few words?", wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
async function page(t: TestContext) {
  const world = twinWorld(); world.desktop(S).experimental = true;
  const flows = addFlows(world)(S), x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has("About this chat"), "the chat"); await wait(30); await x.settle();
  await x.type("composer", DRAFT); await x.tap("About this chat"); await x.until(() => x.has("Work"), "the tabs"); await x.tap("Work");
  await x.until(() => x.has("Ask for a command"), "the way in"); await x.tap("Ask for a command");
  const field = () => x.nodes().findLast((n) => n.props["accessibilityLabel"] === LABEL && typeof n.props["onChangeText"] === "function");
  await x.until(() => !!field(), "the field");
  const words = async (s: string) => { (field()!.props["onChangeText"] as (s: string) => void)(s); await x.settle(); assert.equal(field()!.props["value"], s, "the field keeps what is typed"); };
  const draft = () => { const f = x.field("composer"); return f?.props["value"] ?? f?.props["text"]; };
  return { ...x, flows, words, field, draft, asked: () => world.traffic.filter((r) => r.path === "/node/api/route").length };
}

test("typing and editing keep the page and the words, ask nothing, and the review's yes asks once however often it is pressed", async (t) => {
  const x = await page(t), before = x.writes().length, started = x.flows.started.length, all = "Add a filter for authors";
  for (let i = 1; i <= all.length; i++) await x.words(all.slice(0, i));
  await x.words("Add a filter"); await x.words(all);
  await x.tap("Look before you ask"); await x.until(() => x.sees("Send these words?"), "the review"); assert.ok(x.sees(all));
  assert.deepEqual([x.asked(), x.writes().length - before], [0, 0]);
  const yes = x.grab("Ask Studio")!; yes(); yes(); await x.until(() => x.sees("A command that may fit"), "the answer"); yes(); await wait(50); await x.settle();
  assert.deepEqual([x.asked(), x.writes().length - before, x.flows.started.length - started], [1, 1, 0], "one question, and nothing else");
  assert.equal(x.draft(), DRAFT);
});
