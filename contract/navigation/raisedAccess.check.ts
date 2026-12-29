/**
 * A chat that stays open while this phone's access goes down to Work and back to full: its message box comes back by itself, with
 * the text, as soon as the lists hear of it. Nothing leaves by itself, a tap from before stays void, and a new one sends once.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createDesktops } from "../../mobile/src/data/desktops.ts";
import { createMystical, withholdReceived, type LinkRequest } from "../../shared/node/index.ts";
import type { MockChat } from "../mock/desktop.ts";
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
  return { ...x, held, calm, refresh, box, reads, may: (to: "work" | "run" | "admin") => world.desktop(S).setLevel(to), sent: () => x.writes().filter((r) => /\/api\/(run|send)$/.test(r.path)).length };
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

for (const newer of ["nothing newer", "Work again", "removed", "another machine", "a new pairing at Work", "Run", "Run, then full access again"] as const) test(`the chat left open: a late answer of full access, held at the chat, ${newer === "nothing newer" ? "gives Send, with nothing newer known" : `gives no Send${newer.startsWith("Run") ? " and no text" : ""} once ${newer} is known`}`, async (t) => {
  const x = await written(t), d = x.world.desktop(S), first = x.writes().length, run = newer.startsWith("Run");
  const said = (d["chats"] as Map<string, MockChat>).get(IDS.shortChat)!.turns.map((v) => v.prompt).filter(Boolean), text = () => said.some((p) => x.texts().some((l) => l.includes(p)));
  assert.ok(text(), "its text is on screen first");
  x.may("work"); await x.refresh(); await x.calm(); await x.until(() => x.box() === null, "read only");
  x.may("admin");
  x.held.of = new RegExp(IDS.shortChat); await x.refresh();
  await x.until(() => x.held.go.length > 0, "the chat's own question, answered with full access and on its way"); assert.equal(x.box(), null);
  x.held.of = null; const late = x.held.go.splice(0);
  if (newer === "nothing newer") { for (const go of late) go(); await x.until(() => x.has(/^Send to Studio/) && !!x.grab(/^Send to Studio/), "Send: it was the chat's own question that waited"); assert.equal(x.box(), DRAFT); return; }
  if (newer === "Work again") x.may("work"); else if (run) x.may("run"); else if (newer === "another machine") x.world.impostors.add(S); else d.removeDevice();
  await x.refresh(); await x.calm();
  if (newer === "a new pairing at Work") { x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.may("work"); await x.refresh(); await x.calm(); }
  if (run) assert.equal(text(), false, "its text goes at Run");
  if (newer === "Run, then full access again") { x.may("admin"); await x.refresh(); await x.calm(); }
  for (const go of late) go();
  for (let i = 0; i < 4; i++) { await x.calm(60); assert.ok(!x.has(/^Send to Studio/) || !x.grab(/^Send to Studio/), "Send can't be pressed"); if (run) assert.equal(text(), false, "nor is its text back"); }
  await x.refresh(); await x.calm(); assert.ok(!x.has(/^Send to Studio/) || !x.grab(/^Send to Studio/), "nor after the next refresh"); if (run) assert.equal(text(), false);
  assert.equal(x.writes().length, first);
  if (newer === "Run, then full access again") { await x.tap(/^Back to the sidebar/); await x.until(() => x.has(/^Tidy the reading list/), "its row"); await x.tap(/^Tidy the reading list, .*Studio/); await x.until(() => text() && x.box() === DRAFT, "opened again: its text and the draft"); }
});

// In the app the lists ask the same of the desktop, so here the chat stands alone with them: only its own question waits.
for (const newer of ["nothing newer", "Work again", "removed", "another machine", "Run", "Run, then full access again"] as const) test(`the chat's own question what it may do, answered with full access, lands after ${newer}`, async (t) => {
  const world = twinWorld(), kept = new Map<string, string>(), held: { on: boolean; go: (() => void)[] } = { on: false, go: [] }, real = world.link.request.bind(world.link), d = world.desktop(S);
  Object.assign(world.link, { request: async (r: LinkRequest) => { const got = await real(r); if (held.on && r.nodeId === S && r.path === "/node/info") await new Promise<void>((ok) => { held.go.push(ok); }); return got; } });
  const link = withholdReceived(world.link), app = createMystical({ link, pairing: world.pairing });
  const lists = createDesktops(app, { getItem: async (n) => kept.get(n) ?? null, setItem: async (n, v) => void kept.set(n, v), removeItem: async (n) => void kept.delete(n), getAllKeys: async () => [...kept.keys()] }, { link });
  await lists.refresh();
  const s = await lists.sessions.session(S, IDS.shortChat), now = () => s.getSnapshot(), until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 300 && !ok(); i++) await wait(5); assert.ok(ok(), what); };
  t.after(() => { for (const go of held.go) go(); return s.close(); });
  await until(() => now().access === "drive" && now().link === "online" && now().rows.length > 0, "the chat"); s.setDraft(DRAFT);
  d.setLevel("work"); await lists.refresh(); lists.sessions.heardAccess(S, null, true); await until(() => now().access === "read" && now().link === "online", "read only");
  d.setLevel("admin"); await lists.refresh(); held.on = true; lists.sessions.heardAccess(S, null, false, true);
  await until(() => held.go.length === 1, "its own question"); held.on = false; assert.equal(now().access, "read", "and no more until it is answered");
  const drives = () => now().access === "drive" && now().link === "online" && !now().noQueue;
  if (newer === "Work again") { d.setLevel("work"); await lists.refresh(); lists.sessions.heardAccess(S, null, true); }
  else if (newer.startsWith("Run")) { d.setLevel("run"); await lists.refresh(); assert.equal(now().rows.length, 0, "its text goes at Run"); }
  else if (newer !== "nothing newer") { if (newer === "removed") d.removeDevice(); else world.impostors.add(S); await lists.refresh(); const why = lists.contact(S).problem; assert.ok(why); lists.sessions.heardAccess(S, why, false); }
  if (newer === "Run, then full access again") { d.setLevel("admin"); await lists.refresh(); }
  for (const go of held.go.splice(0)) go();
  if (newer === "nothing newer") return until(() => drives() && now().draft.text === DRAFT, "full access and the text");
  await wait(150); const before = world.traffic.filter((r) => /\/api\/(run|send)$|enqueue$/.test(r.path)).length;
  assert.equal(await s.send(), false, "no Send"); assert.equal(await s.queue(async () => { assert.fail("asked to queue"); }), false, "nor the queue");
  assert.equal(world.traffic.filter((r) => /\/api\/(run|send)$|enqueue$/.test(r.path)).length, before); assert.equal(now().draft.text, DRAFT, "the draft stays");
  if (newer.startsWith("Run")) assert.deepEqual([now().access, now().rows.length], ["none", 0], "nor the text");
});
