/**
 * An answer waiting on its last read when this phone's access goes and comes back, by the two ways in that tabAccess.check.ts
 * doesn't take: a question in a chat, and a request on a Butler's board. The old tap never leaves, and a new one does, once.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LinkRequest } from "../../shared/node/index.ts";
import { withButlers } from "../butler/index.ts";
import type { DesktopSpec, MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { SCRIPTS } from "../mock/scripts.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
/** A question under one of Mystical's own ids: the turn is read once more right before its answer leaves. */
SCRIPTS["ownquestion"] = { about: "One question under Mystical's own id", steps: () => [{ after: 200, ask: { request_id: "gw-00000000a5ce", kind: "question", tool_name: "AskUserQuestion", questions: [{ header: "Basket", question: "What should an empty basket show?", multiSelect: false, options: [{ label: "A short hint" }, { label: "Nothing" }] }] }, allow: [], deny: [] }, { after: 60_000, end: "done" }] };

async function setup(t: TestContext) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  world.desktop(S).experimental = true;
  const specs = [S, IDS.laptop].map((id) => ({ id, chats: [] as MockChat[] })), live = withButlers(specs as unknown as DesktopSpec[]);
  for (const d of specs) for (const c of d.chats) chats(d.id).set(c.chat.id, c);
  live(world);
  const held: { of: RegExp | null; go: (() => void)[] } = { of: null, go: [] }, real = world.link.request.bind(world.link);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (r.nodeId === S && held.of?.test(`${r.method} ${r.path}`)) await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
  const x = createAppHarness(world); t.after(() => { for (const go of held.go) go(); x.end(); });
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  const calm = async (ms = 60) => { await wait(ms); await x.settle(); };
  return { ...x, held, calm, sent: () => world.traffic.filter((r) => r.nodeId === S && r.method === "POST" && /\/respond$/.test(r.path)).length };
}
type X = Awaited<ReturnType<typeof setup>>;
const WAYS = {
  "a question in a chat": {
    async open(x: X) { await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has("About this chat"), "the chat"); await x.calm(); await x.type("composer", "ownquestion"); await x.until(() => !!x.grab(/^Send to Studio/), "Send"); await x.tap(/^Send to Studio/); },
    async ready(x: X) { await x.until(() => x.has(/^A short hint/), "the question"); await x.readCard(); await x.tap(/^A short hint/); }, press: "Send answer", held: { "its last look": /^GET .*\/run\/\w+\?cursor=\d{1,3}(&|$)/, "the second read": /^GET .*\/run\/\w+\?cursor=1000000000/ },
  },
  "a request on a Butler's board": {
    async open(x: X) { await x.tap(/Harbor release/); await x.until(() => x.has("About this chat"), "the chat"); await x.calm(); await x.tap("About this chat"); await x.until(() => x.has("Butler"), "the tabs"); await x.tap("Butler"); },
    async ready(x: X) { await x.until(() => x.has(/^#1 /) || x.has("Read and answer"), "the board"); if (!x.has("Read and answer")) await x.tap(/^#1 /); await x.until(() => !!x.grab("Read and answer"), "the task"); await x.tap("Read and answer"); await x.until(() => x.has("Allow once"), "the card"); await x.readCard(); }, press: "Allow once", held: { "its last look": /^GET .*\/run\/\w+/ },
  },
};
for (const [what, w] of Object.entries(WAYS)) for (const [at, read] of Object.entries(w.held)) for (const how of ["Work", "a new pairing"] as const) test(`${what}, at ${at}: an answer tapped before ${how} never leaves once full access is back, and a new tap does once`, async (t) => {
  const x = await setup(t), d = x.world.desktop(S);
  const pressable = async () => { await w.ready(x); await x.until(() => !!x.grab(w.press), "it can be pressed"); };
  await w.open(x); await x.calm(300); await pressable();
  x.held.of = read; x.grab(w.press)!(); await x.until(() => x.held.go.length > 0, "its last look");
  assert.equal(x.sent(), 0);
  if (how === "Work") d.setLevel("work"); else d.removeDevice();
  await x.refresh(); await x.calm();
  x.held.of = null;
  if (how === "Work") d.setLevel("admin"); else x.world.pairNow(S, DEMO_PAIRING.studio.grant);
  await x.refresh(); await x.calm();
  for (const go of x.held.go.splice(0)) go();
  await x.calm(250); assert.equal(x.sent(), 0, "the old tap");
  for (let i = 0; i < 2; i++) { await x.appState("background"); await x.appState("active"); await x.calm(100); }
  assert.equal(x.sent(), 0, "nor when the app comes back");
  await pressable(); await x.tap(w.press); await x.calm(300); assert.equal(x.sent(), 1, "the new tap");
});
