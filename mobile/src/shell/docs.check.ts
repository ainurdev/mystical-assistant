/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/docs.check.ts
   #92's docs over the app's own link, with #66's session and #68's files, as App.tsx joins them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addSendTargets, placeOn } from "../../../contract/projects/sendMock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS, manualClock } from "../../../contract/mock/index.ts";
import { addReceived, TEAM_CHAT } from "../../../contract/mock/received.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addDocs, DOC_CHATS, withDocs } from "../../../contract/projectDocs/mock.ts";
import { createMystical, withholdReceived, type NodeLink } from "../../../shared/node/index.ts";
import { createDocs } from "../../../shared/projectDocs/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { createTrays } from "../controls/tray.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { draftInto } from "./docs.ts";

const S = IDS.studio, WORDS = "Write the page about baskets.";
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };

async function setup(chat: string = DOC_CHATS.main) {
  const clock = manualClock(), world = createMockWorld(withDocs(demoDesktops()), { clock, latencyMs: 0 }), storage = memory(), { grant, code } = DEMO_PAIRING.studio;
  world.desktop(S).openCode(grant, code, true);
  world.pairNow(S, grant);
  addProjects(world, demoProjects());
  addDocs(world, clock.now);
  addSendTargets(world);
  let down = false;
  const wire: NodeLink = { ...world.link, async request(r) { if (down && r.method === "POST") throw Object.assign(new Error("lost"), { code: "no_reply" }); return world.link.request(r); } };
  const pins = pinWorktrees(withholdReceived(quietLink(wire)), storage), link = ruleless(pins.link), app = createMystical({ link, pairing: world.pairing });
  const sessions = createSessions({ app, storage, clock: { now: clock.now, sleep: () => new Promise(() => {}) } }), trays = createTrays();
  const book = createDocs({ link, desktop: (id) => app.desktop(id), now: clock.now }), s = await sessions.session(S, chat);
  await s.open();
  return { world, book, s, trays, tray: trays.of(S, chat), draft: draftInto(s, () => trays.of(S, chat).get()), lose: (on: boolean) => { down = on; }, docs: () => world.traffic.filter((r) => /chat\/doc/.test(r.path)).length };
}
const put = (k: Awaited<ReturnType<typeof setup>>, text = WORDS) => k.draft({ nodeId: S, chatId: DOC_CHATS.main, text });

test("an empty box takes the words under a key of their own, and nothing is sent", async () => {
  const k = await setup(), had = k.s.getSnapshot().draft.key, sent = k.world.traffic.length;
  assert.equal(put(k), "placed");
  const { draft } = k.s.getSnapshot();
  assert.equal(draft.text, WORDS);
  assert.notEqual(draft.key, had);
  assert.equal(k.world.traffic.length, sent);
  assert.equal(put(k, "Other words."), "occupied");
  assert.equal(k.s.getSnapshot().draft.text, WORDS);
});

test("words, blanks, a file in any state, and another chat or desktop all keep it out", async () => {
  const k = await setup();
  for (const t of ["mine", " "]) { k.s.setDraft(t); assert.equal(put(k), "occupied"); assert.equal(k.s.getSnapshot().draft.text, t); }
  k.s.setDraft("");
  assert.equal(k.draft({ nodeId: IDS.laptop, chatId: DOC_CHATS.main, text: WORDS }), "failed");
  assert.equal(k.draft({ nodeId: S, chatId: DOC_CHATS.worktree, text: WORDS }), "failed");
  let give = (_: string) => {};
  const reading = k.trays.add(S, DOC_CHATS.main, [{ name: "a.txt", mime: "text/plain", size: 2, read: () => new Promise((ok) => { give = ok; }) }]);
  assert.equal(put(k), "occupied", "being read");
  give("aGk="); await reading;
  assert.equal(put(k), "occupied", "staged");
  k.trays.answerWith(S, DOC_CHATS.main, "card"); assert.equal(put(k), "occupied", "meant for a card");
  k.trays.clear(S, DOC_CHATS.main);
  assert.equal(put(k), "placed");
});

test("a message on its way, and one whose reply was lost, keep it out, also with files", async () => {
  const k = await setup();
  await k.trays.add(S, DOC_CHATS.main, [{ name: "a.txt", mime: "text/plain", size: 2, read: async () => "aGk=" }]);
  await k.trays.carry(S, DOC_CHATS.main, "x", async () => { assert.equal(put(k), "occupied", "files on their way"); }, () => "unsure");
  assert.equal(put(k), "occupied", "files in doubt");
  k.trays.clear(S, DOC_CHATS.main);
  for (let i = 0; i < 200 && !placeOn(k.s); i++) await new Promise((r) => setImmediate(r));
  k.s.setDraft("run it"); k.lose(true);
  const going = k.s.send({ place: placeOn(k.s) });
  assert.equal(put(k), "occupied", "sending");
  await going;
  const { draft } = k.s.getSnapshot();
  assert.ok(draft.unsure, `in doubt: ${JSON.stringify([draft, k.s.getSnapshot().notice])}`);
  assert.equal(put(k), "occupied");
  assert.deepEqual(k.s.getSnapshot().draft, draft);
});

test("a chat not known to be ours to drive gets nothing", () => {
  const free = { link: "online", access: "drive", received: null, busy: null, held: null, draft: { text: "", key: "k" } }, none = createTrays().of(S, "c").get();
  let wrote = 0;
  const at = (part: object) => draftInto({ nodeId: S, chatId: "c", getSnapshot: () => ({ ...free, ...part }) as never, setDraft: () => { wrote++; } }, () => none)({ nodeId: S, chatId: "c", text: WORDS });
  for (const access of ["unknown", "read", "mirror", "none", "received"]) assert.equal(at({ access }), "failed", access);
  for (const link of ["opening", "retrying", "offline", "away"]) assert.equal(at({ link }), "occupied", link);
  assert.equal(wrote, 0);
  assert.equal(at({}), "failed", "a box that didn't take them isn't filled");
});

test("opening Docs asks the docs routes nothing; a no, less access and a level not known end the visit", async () => {
  const k = await setup(), d = k.book.open(S, DOC_CHATS.main);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(k.docs(), 0);
  await d.find();
  assert.ok(d.get().source);
  assert.equal(k.docs(), 0, "the place is said first");
  await d.agree(d.get().source!);
  assert.ok(d.get().listed && k.docs() > 0);
  k.book.saw(S, "admin"); assert.ok(d.get().agreed);
  k.book.saw(S, null); assert.equal(d.get().agreed, false);
  await d.find(); await d.agree(d.get().source!);
  k.book.saw(S, "work"); assert.equal(d.get().listed, null);
  d.close();
});

test("a teammate's chat, a hosted run and a chat nobody can place reach no docs route", async () => {
  const k = await setup(), spec = k.world.desktop(S).spec, before = new Set(spec.chats.map((c) => c.chat.id));
  addReceived(spec);
  const ids = [TEAM_CHAT, ...spec.chats.map((c) => c.chat.id).filter((id) => !before.has(id)), "ffffffffffffffffffffffffffffffff"];
  assert.ok(ids.length > 2);
  for (const id of ids) { const d = k.book.open(S, id); await d.find(); if (d.get().source) await d.agree(d.get().source!); assert.equal(d.get().listed, null, id); d.close(); }
  assert.equal(k.docs(), 0);
});

test("the app gives the docs its guarded link, and mounts them only for a chosen tab with nothing over it", () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /createDocs\(\{ link, desktop: \(id\) => app\.desktop\(id\) \}\)/);
  assert.equal(app.match(/<DocsTab/g)?.length, 1);
  assert.match(app, /on=\{nav\.state\.detail === DOCS_TAB && !nav\.state\.sheets\.length\}/);
  assert.match(app, /docs\.forget\(x\)/);
});
