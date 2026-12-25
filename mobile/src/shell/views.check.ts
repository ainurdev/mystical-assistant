/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/views.check.ts
   Data views over the app's own link and in its order. Invented numbers, and a share sheet that is only a list. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { addViews, VIEW_CHATS, withViews } from "../../../contract/views/mock.ts";
import { SAMPLES } from "../../../contract/views/samples.gen.ts";
import { feedbackGate } from "../../../shared/designBoards/index.ts";
import { createMystical, withholdReceived, type RunEvent } from "../../../shared/node/index.ts";
import { createAppearanceBook } from "../../../shared/projectAppearance/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { foldTurn, keepSame, type Row } from "../../../shared/sessions/fold.ts";
import { createSessions } from "../../../shared/sessions/index.ts";
import { createViewShare, createViewsBook, readView, sheetOf, show, type Payload, type ShareAsk } from "../../../shared/views/index.ts";
import { quietLink, ruleless } from "../data/quiet.ts";

const S = IDS.studio, L = IDS.laptop, C = VIEW_CHATS.numbers;
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };
const until = async (f: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => { setTimeout(r, 1); }); } assert.fail(what); };
function setup() {
  const specs = withViews(demoDesktops()), laptop = specs.find((d) => d.id === L)!, own = laptop.chats.find((c) => c.chat.id === VIEW_CHATS.laptop)!;
  laptop.chats.push({ ...own, chat: { ...own.chat, id: C, title: "Laptop's own" } });      // one id on two desktops
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addProjects(world, demoProjects());
  const mocks = addViews(world), storage = memory(), placed = withholdReceived(feedbackGate(quietLink(world.link)).link);
  const link = ruleless(createAppearanceBook(pinWorktrees(placed, storage).link).link), app = createMystical({ link, pairing: world.pairing });
  return { world, mocks, link, app, sessions: createSessions({ app, storage }), book: createViewsBook(link) };
}
const turn = { id: "t".repeat(32), prompt: "How is it?", started: 0, sent_by: null, runtime: "claude", status: "done" } as Parameters<typeof foldTurn>[0];
const costs = SAMPLES.costs as unknown as RunEvent, board = SAMPLES.board as unknown as RunEvent, ref = (e: RunEvent) => `[[view:${(e as { ref?: string }).ref}]]`;
const kinds = (rows: Row[]) => rows.map((r) => (r.k === "event" ? r.row.kind : r.k === "text" ? r.text.trim() : r.k));

test("a finished answer has its views in their places, a running one only loses the marker", async () => {
  const events: RunEvent[] = [costs, board, { type: "result", result: `Before.\n\n${ref(costs)}\n\nAfter, as in \`[[view:v9]]\`. [[view:v7]]`, cost: 0, elapsed: 1 }];
  const over = foldTurn(turn, events, { live: false }), live = foldTurn(turn, events, { live: true });
  assert.deepEqual(kinds(over), ["prompt", "data", "Before.", "data", "After, as in `[[view:v9]]`."]);
  assert.deepEqual(over.flatMap((r) => (r.k === "event" ? [r.row.event] : [])), [board, costs], "the unnamed one stays above, each is the object that came");
  assert.equal(new Set(over.map((r) => r.key)).size, over.length);
  assert.deepEqual(kinds(live).slice(0, 3), ["prompt", "data", "data"]);
  assert.ok(!kinds(live).at(-1)!.includes(ref(costs)));
  const again = keepSame(over, foldTurn(turn, events, { live: false }));
  assert.ok(again.every((r, i) => r === over[i]), "nothing is drawn again");
  assert.notEqual(keepSame(over, foldTurn(turn, [{ ...costs, title: "Other" } as RunEvent, ...events.slice(1)], { live: false }))[3], over[3]);
  // The sample chat, through the app's link: nothing but the marker in code is left in words.
  const k = setup(), s = await k.sessions.session(S, C);
  await until(() => s.getSnapshot().link === "online", "opens");
  const { rows } = s.getSnapshot();
  assert.ok(rows.filter((r) => r.k === "event" && r.row.kind === "data").length >= 12);
  assert.deepEqual(rows.flatMap((r) => (r.k === "text" ? r.text.match(/.?\[\[view:[^\]]*\]\]/g) ?? [] : [])), ["`[[view:v1]]"]);
  assert.ok(!k.world.traffic.some((r) => /views|view-/.test(r.path)), "drawing asks for nothing");
  await s.close();
});

test("a kept view is written once and nothing of it is left once the desktop turned the phone away", async () => {
  const k = setup(), studio = k.mocks.get(S)!, view = k.world.desktop(S)["chats"].get(C)!.events.find((e) => e.type === "data")!;
  await Promise.all([k.book.refresh(S, C), k.book.refresh(L, C)]);
  assert.ok(k.book.get(S, C).drawn!.length > k.book.get(L, C).drawn!.length, "one id, two desktops");
  const [one, two] = await Promise.all([k.book.keep(S, C, view), k.book.keep(S, C, view)]);
  assert.deepEqual([one.ok, two.ok, studio.writes.length, k.mocks.get(L)!.writes.length], [true, false, 1, 0]);
  k.world.lose("reply", (r) => r.path.endsWith("saved-views/delete"));
  assert.equal((await k.book.remove(S, C, k.book.get(S, C).kept![0]!)).ok, true, "the list says it is gone");
  assert.equal(studio.writes.length, 2);
  // On its way when the app forgets the desktop: it lands nowhere.
  const late = k.book.refresh(S, C);
  k.book.forget(S);
  await late;
  assert.deepEqual([k.book.get(S, C).kept, k.book.get(S, C).drawn], [null, null]);
  assert.ok(k.book.get(L, C).kept, "the other desktop's stay");
  k.world.impostors.add(L);
  await k.book.refresh(L, C);
  assert.deepEqual([k.book.get(L, C).kept, k.book.get(L, C).problem?.kind], [null, "wrong_machine"]);
  k.world.impostors.delete(L); k.world.down.add("tailscale");
  await k.book.refresh(L, C);
  assert.equal(k.book.get(L, C).kept, null, "silence gives nothing back");
  assert.ok(!k.world.traffic.some((r) => /send|telegram/i.test(r.path)));
});

test("sharing: the whole text, once, for the chat and desktop it was reviewed on, by the access at the press", () => {
  const sent: Payload[] = [], share = createViewShare((p) => sent.push(p)), shown = show(sheetOf(readView(costs).ev!), { sort: null, q: "" });
  const ask: ShareAsk = { machine: { id: S, name: "Studio" }, readable: true, from: `${C}/v2`, title: "Costs", shown, format: "csv" };
  for (const other of [{ readable: false }, { machine: { id: L, name: "Studio" } }, { from: `${VIEW_CHATS.odd}/v2` }]) { share.open(ask); assert.equal(share.confirm({ ...ask, ...other }), false); assert.equal(share.confirm(ask), false, "a closed review stays closed"); }
  share.open(ask); share.left(); assert.equal(share.confirm(ask), false);
  assert.deepEqual(sent, []);
  share.open(ask); const { review } = share.get();
  assert.deepEqual([share.confirm(ask), share.confirm(ask)], [true, false]);
  assert.deepEqual(sent, [review!.payload]);
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), screen = read("../views/ViewScreen.tsx"), app = read("./App.tsx");
  assert.match(screen, /share\.confirm\(\{ \.\.\.now, readable: now\.readable && ok\(\) \}\)/);
  assert.match(screen, /place\.still\?\.\(\) !== false && AppState\.currentState === "active"/);
  assert.match(screen, /<Note tone="care">\{PLAIN\}<\/Note>/);
  assert.match(screen, /<FlatList data=\{text\}/);
  assert.match(app, /pasting\.forget\(id\); views\.forget\(id\); \}/);
  assert.match(app, /if \(id === null\) views\.forgetAll\(\); else views\.forget\(id\);/);
  assert.match(app, /still: \(\) => lets\(at\.ref\.machine\) && desktops\.data\(\)/);
  assert.match(app, /views = createViewsBook\(link\)/);
});
