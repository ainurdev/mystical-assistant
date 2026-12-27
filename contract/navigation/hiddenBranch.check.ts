/* A chat whose desktop says that its branch isn't to be shown (bridge/paired_titles.py at cf0b8565, `branch_visible`), in the app
   itself (app.ts says what is real in here): in its row, over the chat, on its Session tab and in the search. Invented, and nothing runs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MockChat } from "../mock/desktop.ts";
import { IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, SLUG = "feat/mystical-a-task-of-yours-moved-1-count";

for (const [mark, shown] of [[false, false], [undefined, true], [true, true], ["false", true]] as const) test(`branch_visible ${JSON.stringify(mark)}: the branch is ${shown ? "drawn as before" : "neither drawn nor read out"}`, async (t) => {
  const world = twinWorld(), of = (id: string) => (world.desktop(id)["chats"] as Map<string, MockChat>).get(C)!.chat, real = world.link.request.bind(world.link);
  of(S).title = "Counting Stock"; of(L).title = "Laptop lamp chat";
  // The pretend projects say the branch of every chat, so this one's is put into the answers, a page's too: a real page has none so far.
  world.link.request = async (r) => {
    const got = await real(r), b = got.body as { session?: { id: string }; sessions?: { id: string }[] } | null;
    if (r.nodeId === S) for (const c of [...(b?.session ? [b.session] : []), ...(b?.sessions ?? [])]) if (c.id === C) Object.assign(c, { branch: SLUG, title_visible: true, ...(mark === undefined ? {} : { branch_visible: mark }) });
    return got;
  };
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Counting Stock/), "the lists");
  const drawn = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value"].map((k) => JSON.stringify(n.props[k] ?? "")))].some((s) => /yours-moved/.test(s));
  assert.equal(drawn(), shown, "its row");
  await x.tap(/^Counting Stock/); await x.until(() => !!x.field("composer"), "the chat"); await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab");
  assert.ok(x.sees("Counting Stock")); assert.equal(drawn(), shown, "the chat and its Session tab");
});
