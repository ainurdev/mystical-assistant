/**
 * A chat that stays open while this phone's access goes down to Work and back to full: its message box comes back by itself, with
 * the text, as soon as the lists hear of it. Nothing leaves by itself, a tap from before stays void, and a new one sends once.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { LinkRequest } from "../../shared/node/index.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, DRAFT = "invented words, kept here", wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
async function written(t: TestContext) {
  const world = twinWorld(), held: { of: RegExp | null; go: (() => void)[] } = { of: null, go: [] }, real = world.link.request.bind(world.link);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (r.nodeId === S && held.of?.test(r.path)) await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
  const x = createAppHarness(world); t.after(() => { for (const go of held.go) go(); x.end(); });
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(/^Tidy the reading list/), "the lists");
  await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => x.has("About this chat"), "the chat");
  const calm = async (ms = 60) => { await wait(ms); await x.settle(); }, refresh = async () => { await x.refresh(); await calm(); };
  await calm(); await x.type("composer", DRAFT); await x.until(() => !!x.grab(/^Send to Studio/), "Send");
  const box = () => { const f = x.field("composer"); return f ? f.props["value"] ?? f.props["text"] : null; };
  const reads = () => world.traffic.filter((r) => r.nodeId === S && r.path.includes(IDS.shortChat)).length;
  return { ...x, held, calm, refresh, box, reads, may: (to: "work" | "admin") => world.desktop(S).setLevel(to), sent: () => x.writes().filter((r) => /\/run$/.test(r.path)).length };
}

for (const read of ["before", "still under way"] as const) test(`the chat left open: from Work back to full access, heard with the read of the lowering ${read === "before" ? "done" : read}`, async (t) => {
  const x = await written(t), first = x.writes().length;
  if (read !== "before") x.held.of = new RegExp(IDS.shortChat);
  x.may("work"); await x.refresh(); await x.calm();
  if (read === "before") { await x.until(() => x.sees(/^Read only\. This phone may read Studio's chats/), "read only"); assert.equal(x.box(), null, "the box is hidden"); }
  x.held.of = null; x.may("admin"); await x.refresh(); for (const go of x.held.go.splice(0)) go();
  await x.until(() => x.has(/^Send to Studio/) && !!x.grab(/^Send to Studio/), "Send again, with the chat never closed");
  assert.equal(x.box(), DRAFT, "the same text"); assert.equal(x.writes().length, first, "nothing by itself");
  await x.tap(/^Send to Studio/); await x.calm(200); assert.equal(x.sent(), 1, "one press, one message");
});

test("the chat left open: a Send that waits across Work and back never leaves, and a new one goes once", async (t) => {
  const x = await written(t);
  x.held.of = /session\/settings/; x.grab(/^Send to Studio/)!(); await x.until(() => x.held.go.length > 0, "its last look");
  x.may("work"); await x.refresh(); x.held.of = null; x.may("admin"); await x.refresh(); for (const go of x.held.go.splice(0)) go();
  await x.calm(200); assert.equal(x.sent(), 0, "the old one");
  await x.until(() => x.has(/^Send to Studio/) && !!x.grab(/^Send to Studio/), "Send again"); assert.equal(x.box(), DRAFT);
  await x.tap(/^Send to Studio/); await x.calm(200); assert.equal(x.sent(), 1);
});

test("the chat left open: it is asked anew once for the raise, and not at every refresh", async (t) => {
  const x = await written(t); x.may("work"); await x.refresh(); x.may("admin"); await x.refresh(); await x.until(() => x.box() === DRAFT, "the box");
  const before = x.reads(); await x.refresh(); await x.refresh(); assert.equal(x.reads(), before);
});

for (const at of ["what it may do", "the chat"] as const) for (const newer of ["Work again", "removed", "another machine", "a new pairing at Work"] as const) test(`the chat left open: a late answer of full access, held at ${at}, gives no Send once ${newer} is known`, async (t) => {
  const x = await written(t), d = x.world.desktop(S), first = x.writes().length;
  x.may("work"); await x.refresh(); await x.calm(); await x.until(() => x.box() === null, "read only");
  x.may("admin");
  if (at === "the chat") { x.held.of = new RegExp(IDS.shortChat); await x.refresh(); }
  else { // the lists ask first, and only then the chat
    x.held.of = /^\/node\/info/; const lists = x.refresh(); await x.until(() => x.held.go.length > 0, "the lists' question");
    for (let i = 0; i < 40 && x.held.go.length; i++) { x.held.go.shift()!(); await wait(15); if (x.held.go.length) break; }
    await Promise.race([lists, wait(300)]);
  }
  await x.until(() => x.held.go.length > 0, "the chat's own question, answered with full access and on its way"); assert.equal(x.box(), null);
  x.held.of = null; const late = x.held.go.splice(0);
  if (newer === "Work again") x.may("work"); else if (newer === "another machine") x.world.impostors.add(S); else d.removeDevice();
  await x.refresh(); await x.calm();
  if (newer === "a new pairing at Work") { x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.may("work"); await x.refresh(); await x.calm(); }
  for (const go of late) go();
  for (let i = 0; i < 4; i++) { await x.calm(60); assert.ok(!x.has(/^Send to Studio/) || !x.grab(/^Send to Studio/), "Send can't be pressed"); }
  await x.refresh(); await x.calm(); assert.ok(!x.has(/^Send to Studio/) || !x.grab(/^Send to Studio/), "nor after the next refresh");
  assert.equal(x.writes().length, first);
});
