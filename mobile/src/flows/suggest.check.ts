/* node --import ./shared/themes/extless.mjs --test mobile/src/flows/suggest.check.ts
   A suggested command over the app's own link and latch: it needs nothing new from the shell, holds no message box,
   and an access lost on the way ends it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { addFlows } from "../../../contract/flows/mock.ts";
import { createDemoWorld, IDS, manualClock } from "../../../contract/mock/index.ts";
import type { Contact } from "../../../shared/deviceRuns/index.ts";
import { createSuggester } from "../../../shared/flows/index.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { createFlows } from "../shell/flowHub.ts";

const S = IDS.studio, WORDS = "Add a filter for authors", settled = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const clock = manualClock(), world = createDemoWorld({ clock, latencyMs: 0 }), there = addFlows(world, undefined, clock)(S), gates: (() => void)[] = [], held = { on: false };
  const slow: NodeLink = { async request(r) { const got = await world.link.request(r); if (held.on && r.path.endsWith("/route")) await new Promise<void>((ok) => { gates.push(ok); }); return got; } };
  const link = ruleless(withholdReceived(quietLink(slow))), over = (l: NodeLink, id: string) => createMystical({ link: l, pairing: world.pairing }).desktop(id);
  let contact: Contact = { desktop: null, problem: null, readAt: null };
  const never = () => assert.fail("a suggestion starts nothing, so it takes no hold");
  const flows = createFlows({ link, over, contact: () => contact, pins: { mayRun: never }, begin: never, starting: never, blocked: never, staged: never });
  const read = async () => { const got = await over(link, S).connect(); assert.ok(got.ok); contact = { desktop: got.value, problem: null, readAt: 1 }; flows.saw(S); };
  await read();
  const opened = await flows.on(S).open({ chatId: IDS.shortChat });
  assert.ok(opened.ok);
  const s = createSuggester(flows.on(S)); s.write(WORDS); s.look(opened.value);
  return { world, there, flows, s, read, held, gates, posts: () => world.traffic.filter((r) => r.method === "POST").map((r) => [r.path, r.body]), project: opened.value.chat.project };
}
type Kit = Awaited<ReturnType<typeof setup>>;

test("it passes the app's connection as it is, once, and leaves nothing on the desk", async () => {
  const k = await setup();
  assert.deepEqual(k.posts(), []);
  k.s.ask(); k.s.ask(); await settled();
  const n = k.s.now(); assert.ok(n.at === "answer", n.at);
  assert.equal(n.got?.command, "/mattpocock-skills:grill-with-docs");
  assert.deepEqual([k.posts(), k.flows.desk.count(), k.flows.desk.acts(S), k.there.started], [[["/node/api/route", { project: k.project, text: WORDS }]], 0, [], []]);
});

test("access lost while the answer is out: it isn't shown, also when the access is back by then", async () => {
  const k = await setup(); k.held.on = true;
  k.s.ask(); await settled();
  assert.equal(k.gates.length, 1);
  k.world.desktop(S).setLevel("run"); await k.read(); k.world.desktop(S).setLevel("admin"); await k.read(); k.flows.enter(S);
  k.gates[0]!(); await settled();
  assert.equal(k.s.now().at, "failed");
  assert.equal(k.posts().length, 1);
});

test("shut out or unpaired before the yes: nothing leaves", async () => {
  for (const act of [async (k: Kit) => { k.world.desktop(S).setLevel("work"); await k.read(); }, async (k: Kit) => { k.flows.forget(S); }]) {
    const k = await setup(); await act(k);
    k.world.traffic.length = 0;
    k.s.ask(); await settled();
    assert.equal(k.s.now().at, "failed"); assert.equal(k.world.traffic.length, 0);
  }
});
