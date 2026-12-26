/* The chats a share leaves at a desktop, outside the Team shares page: the read only copy of what came, and the person's own chat
   that "Continue here" makes of it. The desktop calls both by the first words of the title they went under (89bc66d1, bridge/team.py
   _materialize and adopt), which can be a job's prompt. In the app itself (app.ts says what is real in here), all that is drawn, read
   out or stands in a field is looked at. Every name is invented, and nothing runs or is sent to anyone. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { addShares, JOB_PROMPT, PEOPLE, THREADS } from "../teamShares/mock.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, NAME = "Invented lighthouse job", TWIN = "Laptop lamp chat";
const PROMPT = "SENTINEL-JOB words", CAME = "SENTINEL-CAME words", MINE = "SENTINEL-MINE words", BRANCH = "from-alex/sentinel-mine-words", HELD = /SENTINEL|sentinel|You are an/;
const COPY = "7ea5".padEnd(32, "1"), OTHER = "7ea6".padEnd(32, "2"), OWN = "c0de".padEnd(32, "3"), T = Date.UTC(2026, 11, 25, 8) / 1000;
const BACK = `${NAME}, sent back by Alex Kim (id …${COPY.slice(-6)})`, ON = `${NAME}, continued (id …${OWN.slice(-6)})`;
const JOB = { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" };
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
const meta = (thread: string | null) => ({ project: "/shop", branch: "main", turns: 1, pictures: 0, code: false, thread });

async function setup(t: TestContext, { job = JOB as object | null } = {}) {
  const world = twinWorld(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>, shares = addShares(world);
  Object.assign(chats(S).get(C)!.chat, { title: PROMPT, origin: job ? "rivendell:team" : "dashboard", device: null, team: null, job }); // A real list says of every chat whether it has a job.
  Object.assign(chats(L).get(C)!.chat, { title: TWIN, job: null });
  for (const id of [S, L]) {
    world.desktop(id).experimental = true;
    chats(id).set(OWN, structuredClone(chats(id).get(C)!)); Object.assign(chats(id).get(OWN)!.chat, { id: OWN, origin: "dashboard", job: null, updated: T, asked: T, ...(id === S ? { title: MINE, branch: BRANCH } : { title: "Laptop's own lamp notes" }) });
    shares.get(id)!.put({ id: "s-came", kind: "session", title: id === S ? CAME : "Laptop lamp chat, sent back", from: PEOPLE.alex, sent: T, chat: COPY, meta: meta(THREADS.own), relation: "back", new_turns: 1, yours: { id: id === S ? OWN : C, title: "x" } }, [{ prompt: "And now", events: [{ type: "text", text: "Done." }] }]);
  }
  shares.get(S)!.put({ id: "s-other", kind: "session", title: "You are an experienced SENTINEL", from: PEOPLE.sam, sent: T, chat: OTHER, meta: meta("b".repeat(16)) }, [{ prompt: "x", events: [] }]);
  const x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(new RegExp(`^${TWIN}`)), "the lists");
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "defaultValue", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  /** `but`: the one that no row tells. */
  const clean = (when: string, but: readonly string[] = []) => assert.deepEqual(out().filter((s) => HELD.test(s) && !but.some((b) => s.includes(b))), [], when);
  const called = (name: string) => x.nodes().map((n) => String(n.props["accessibilityLabel"] ?? "")).filter((s) => s.startsWith(name));
  const archive = async () => { await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/); await x.until(() => x.sees(/^Newest first/), "the list"); };
  const read = async () => { await x.tap("Settings"); await x.until(() => x.has(/^Team shares on Studio/), "the settings"); await x.tap(/^Team shares on Studio/); await x.until(() => x.has("Read team shares"), "the page"); await x.tap("Read team shares"); await x.until(() => x.sees("You sent"), "the shares"); await x.tap("Close"); await x.refresh(); };
  return { ...x, out, clean, called, archive, read, shares, chat: (id: string, chat: string) => chats(id).get(chat)!.chat };
}
/** With a prompt of its own since, `Continue here` isn't in its row, so until its page or the shares were read its title stands: its title and its branch. */
const UNTOLD = [MINE, BRANCH, BRANCH.split("/")[1]!];

test("a returned copy goes by the job this desktop lists, in the sidebar, on its page and in the archive; the same id elsewhere by its own", async (t) => {
  const x = await setup(t), asked = x.world.traffic.length;
  assert.ok(x.called(BACK).length); assert.ok(x.sees(BACK)); x.clean("the sidebar", UNTOLD);
  assert.ok(x.called("Laptop lamp chat, sent back").length, "Laptop's goes back to an ordinary chat there"); assert.ok(x.called("Kiln door, second firing").length, "a teammate's own keeps the title they gave it");
  assert.equal(x.called(`Chat from Sam Lee, name not shown (id …${OTHER.slice(-6)})`).length > 0, true, "nothing tells where it began, and it opens like a prompt");
  assert.equal(new Set(x.called(BACK).concat(x.called(NAME))).size >= 2, true, "told apart from the job itself");
  await x.tap(new RegExp(`^${NAME}, sent back by Alex Kim \\(id …${COPY.slice(-6)}`)); await x.until(() => x.out().some((s) => /teammate/.test(s)), "its page"); assert.ok(x.sees(BACK)); x.clean("its page", UNTOLD);
  assert.ok(!x.world.traffic.slice(asked).some((r) => r.path.includes(COPY)), "nothing is asked about it");
  for (const id of [COPY, OTHER]) x.chat(S, id).archived = 1; await x.tap(/^Back to the sidebar/); await x.refresh(); await x.archive();
  assert.ok(x.called(BACK).length); assert.ok(x.called("Chat from Sam Lee, name not shown").length); x.clean("the archive", UNTOLD); assert.equal(x.writes().length, 0);
});

test("an ordinary chat of this desktop that came back keeps its title", async (t) => {
  const x = await setup(t, { job: null }); assert.ok(x.called(CAME).length); assert.equal(x.called(BACK).length, 0); assert.ok(!x.out().some((s) => s.includes(JOB_PROMPT)));
});

test("archived and never listed: a copy whose title opens like a prompt is held back, any other isn't", async (t) => {
  const world = twinWorld(), shares = addShares(world).get(S)!, chats = world.desktop(S)["chats"] as Map<string, MockChat>;
  for (const [id, title] of [[OTHER, "You are an experienced SENTINEL"], [COPY, "Drawings of the pier"]] as const) { shares.put({ id: `s-${id}`, kind: "session", title, from: PEOPLE.sam, sent: T, chat: id, meta: meta("b".repeat(16)) }); chats.get(id)!.chat.archived = 1; }
  const x = createAppHarness(world); t.after(() => x.end()); await x.draw(); await x.until(() => x.has("Settings"), "the sidebar"); await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/); await x.until(() => x.sees(/^Newest first/), "the list");
  const all = [...x.texts(), ...x.nodes().map((n) => String(n.props["accessibilityLabel"] ?? ""))];
  assert.ok(all.some((s) => s.startsWith(`A teammate's chat, name not shown (id …${OTHER.slice(-6)})`))); assert.ok(all.some((s) => s.startsWith("Drawings of the pier"))); assert.ok(!all.some((s) => HELD.test(s)));
});

test("Continue here, with a prompt of its own since: its row doesn't tell it, the shares do once somebody read them; then its lists, page, new name and archive are the job's, and Laptop's of the same id is its own", async (t) => {
  const x = await setup(t); assert.ok(x.called(MINE).length, "until then it can't be told from any chat of theirs");
  await x.read(); assert.ok(x.called(ON).length); x.clean("the sidebar"); assert.ok(x.called("Laptop's own lamp notes").length);
  await x.tap(new RegExp(`^${NAME}, continued`)); await x.until(() => !!x.field("composer"), "the chat"); assert.ok(x.sees(ON)); x.clean("the chat");
  await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab"); x.clean("the Session tab"); await x.tap(/^Manage chat/); await x.until(() => x.has("Rename"), "Manage"); assert.ok(x.sees(ON)); x.clean("Manage");
  await x.tap("Rename"); assert.ok(x.out().some((s) => s.startsWith("This chat goes on with one that a teammate sent"))); assert.equal(x.nodes().findLast((n) => typeof n.props["onChangeText"] === "function" && /^New name on/.test(String(n.props["accessibilityLabel"])))!.props["value"], ""); x.clean("Rename"); await x.tap("Cancel"); await x.until(() => x.has("Rename"), "the menu"); await x.tap("Close");
  x.chat(S, OWN).archived = 1; await x.tap("Back to the chat"); await x.tap(/^Back to the sidebar/); await x.refresh(); await x.archive(); assert.ok(x.called(ON).length); x.clean("the archive"); assert.equal(x.writes().length, 0);
});

for (const level of ["run", "removed"] as const) test(`${level === "removed" ? "unpaired and paired again" : "lowered and raised again"}: what the shares told is gone, a returned copy is named anew from the lists, and Laptop keeps what it said`, async (t) => {
  const x = await setup(t); await x.read(); assert.ok(x.called(ON).length);
  if (level === "removed") x.world.desktop(S).removeDevice(); else x.world.desktop(S).setLevel("run");
  await x.refresh(); await wait(50); await x.settle(); assert.equal(x.called(ON).length, 0); assert.equal(x.called(BACK).length, 0); x.clean("without access");
  if (level === "removed") x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.world.desktop(S).setLevel("admin"); await x.refresh(); await wait(50); await x.settle();
  await x.until(() => x.called(BACK).length > 0, "its lists again"); assert.equal(x.called(ON).length, 0); x.clean("again", UNTOLD); assert.ok(x.called(TWIN).length); assert.ok(x.called("Laptop's own lamp notes").length);
});

/** As store.copy_turns leaves it: the copy's turns, at the moments they began, in a chat made later. A real list has both times. */
const LAST = T - 7200.123456, COPIED = `Chat with copied messages, name not shown (id …${OWN.slice(-6)})`;
function justContinued(x: Awaited<ReturnType<typeof setup>>, on = S, o: { asked?: number; created?: number; title?: string } = {}) {
  const chats = x.world.desktop(on)["chats"] as Map<string, MockChat>, copy = chats.get(COPY)!, mine = chats.get(OWN)!;
  Object.assign(copy.chat, { asked: LAST, created: T }); copy.turns = [{ ...copy.turns[0]!, started: LAST }];
  Object.assign(mine.chat, { created: T + 60, asked: LAST, ...o }); mine.turns = [{ ...copy.turns[0]!, id: "c0dea".padEnd(32, "1") }]; mine.events = [];
}

test("Continue here, before anybody read the shares: the lists alone hold its title back and name no job, on its page, in the archive and after a new pairing too; the shares name it", async (t) => {
  const x = await setup(t); justContinued(x); const n = x.world.traffic.length; await x.refresh();
  assert.ok(x.called(COPIED).length); assert.ok(x.sees(COPIED)); assert.equal(x.called(ON).length, 0); x.clean("the sidebar"); assert.ok(x.called("Laptop's own lamp notes").length, "the same id there is another chat");
  await x.tap(/^Chat with copied messages/); await x.until(() => !!x.field("composer"), "the chat"); assert.ok(x.sees(COPIED)); x.clean("its page");
  await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab"); await x.tap(/^What sharing would include/); await x.until(() => x.has("Count what would go"), "sharing"); assert.ok(!x.out().some((s) => /the job's chat/.test(s))); await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); x.clean("the count"); assert.ok(!x.out().some((s) => /listed under Rivendell jobs/.test(s)), "it isn't listed there"); await x.tap("Close");
  await x.tap(/^Manage chat/); await x.until(() => x.has("Rename"), "Manage"); await x.tap("Rename"); assert.ok(x.out().some((s) => s.startsWith("This chat has messages copied from another one, and this phone can't tell from which. It calls it"))); assert.ok(!x.out().some((s) => /This is the chat of a Rivendell job/.test(s))); x.clean("Rename"); await x.tap("Cancel"); await x.until(() => x.has("Rename"), "the menu"); await x.tap("Close"); await x.tap("Back to the chat"); await x.tap(/^Back to the sidebar/);
  assert.deepEqual(x.world.traffic.slice(n).filter((r) => r.path.includes("rivendell/team")).map((r) => [r.nodeId, r.method, r.path]), [[S, "GET", `/node/api/rivendell/team/preview?session=${OWN}`]], "only the count that was pressed for, and never the shares");
  x.world.desktop(S).removeDevice(); await x.refresh(); await wait(50); await x.settle(); assert.equal(x.called(COPIED).length, 0); x.clean("unpaired");
  x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.world.desktop(S).setLevel("admin"); await x.refresh(); await wait(50); await x.settle(); await x.until(() => x.called(COPIED).length > 0, "told anew by the lists"); x.clean("paired again");
  x.chat(S, OWN).archived = 1; await x.refresh(); await x.archive(); assert.ok(x.called(COPIED).length); x.clean("the archive"); assert.equal(x.writes().length, 0);
  x.chat(S, OWN).archived = 0; await x.tap("Close"); await x.read(); assert.ok(x.called(ON).length, "by the desktop's record of its id"); assert.equal(x.called(COPIED).length, 0); x.clean("after the shares");
});

/** Words in `Continue here`'s turns, typed over the sidebar's chats, archived ones too. */
async function across(x: Awaited<ReturnType<typeof setup>>, words: string) {
  const n = x.nodes().findLast((k) => typeof k.props["onChangeText"] === "function")!; (n.props["onChangeText"] as (s: string) => void)(words); await wait(700); await x.settle();
}
const DUP = "d0b1e".padEnd(32, "4"), DUPLICATE = `Chat with copied messages, name not shown (id …${DUP.slice(-6)})`, searches = (x: Awaited<ReturnType<typeof setup>>) => x.world.traffic.filter((r) => /chats-search/.test(r.path)).length;

for (const later of [false, true]) test(`archived, and found by a search whose hits stay on screen while the shares are read: ${later ? "with a prompt of its own its title goes" : "equal times name no job"}, then the desktop's record names it, and no other chat`, async (t) => {
  const x = await setup(t), chats = x.world.desktop(S)["chats"] as Map<string, MockChat>; justContinued(x, S, later ? { asked: T + 120 } : {}); justContinued(x, L);
  chats.set(DUP, structuredClone(chats.get(OWN)!)); Object.assign(chats.get(DUP)!.chat, { id: DUP, title: "SENTINEL of an unrelated chat", asked: LAST }); chats.get(DUP)!.turns[0]!.id = "d0b1e".padEnd(32, "5");
  await x.refresh(); for (const [at, id] of [[S, OWN], [S, DUP], [L, OWN]] as const) x.chat(at, id).archived = 1; await x.refresh();
  assert.equal(x.called(COPIED).length + x.called(DUPLICATE).length, 0, "the sidebar has neither");
  await across(x, "And now"); await x.until(() => x.called("Laptop's own lamp notes").length > 0 && x.called(DUPLICATE).length > 0, "the hits");
  assert.ok(x.called(later ? MINE : COPIED).length); assert.equal(x.called(ON).length, 0, "no job by times"); x.clean("before the shares", later ? UNTOLD : []); assert.ok(x.called(DUPLICATE)[0]!.includes("And now"), "what was found stays");
  assert.ok(!x.world.traffic.some((r) => r.path.includes("rivendell/team")), "a search reads no shares"); const n = searches(x);
  await x.read(); await x.until(() => x.called(ON).length > 0, "its name"); x.clean("after the shares"); assert.equal(searches(x), n, "not searched again");
  assert.ok(x.called(DUPLICATE).length, "the unrelated one is still no job's"); assert.equal(x.called(COPIED).length, 0); assert.ok(x.called("Laptop's own lamp notes").length); assert.ok(x.called(ON)[0]!.includes("And now"));
  await x.tap(new RegExp(`^${NAME}, continued`)); await x.until(() => x.has("Show it in the chat"), "its message"); x.clean("over its message"); await x.tap("Show it in the chat"); await x.settle(); assert.ok(x.sees(ON)); x.clean("its chat"); assert.equal(x.writes().length, 0);
});

test("Continue here, with a prompt of its own since: its page tells it by the turns that are older than the chat", async (t) => {
  const x = await setup(t); justContinued(x, S, { asked: T + 120 }); const mine = (x.world.desktop(S)["chats"] as Map<string, MockChat>).get(OWN)!; mine.turns.push({ ...mine.turns[0]!, id: "c0dea".padEnd(32, "2"), seq: 1, started: T + 120 });
  await x.refresh(); assert.ok(x.called(MINE).length, "its row alone doesn't"); await x.tap(new RegExp(`^${MINE}`)); await x.until(() => !!x.field("composer"), "the chat"); await x.tap(/^Back to the sidebar/); await x.refresh();
  assert.ok(x.called(COPIED).length); assert.equal(x.called(ON).length, 0); x.clean("the sidebar"); assert.equal(x.shares.get(S)!.asked.length, 0);
});

test("times that aren't exactly a copy's, a chat no older than its prompts, and one that goes on with an ordinary chat keep their title", async (t) => {
  for (const [why, o, job] of [["another moment", { asked: LAST + 0.001 }, JOB], ["its own prompt", { created: LAST - 1 }, JOB], ["an ordinary chat's", {}, null]] as const) {
    const x = await setup(t, { job }); justContinued(x, S, o); await x.refresh(); assert.ok(x.called(MINE).length, why); assert.equal(x.called(ON).length + x.called(COPIED).length, 0, why);
  }
});

test("Continue here on two desktops at once: each goes by what its own lists say of its own copy", async (t) => {
  const x = await setup(t); justContinued(x, S); justContinued(x, L); await x.refresh();
  assert.ok(x.called(COPIED).length); assert.ok(x.called("Laptop's own lamp notes").length, "Laptop's copy goes back to an ordinary chat"); x.clean("both");
});

test("what a teammate began and somebody went on with: only a title that opens like a prompt is held back", async (t) => {
  for (const [title, held] of [["You are an experienced SENTINEL", true], ["Drawings of the pier", false]] as const) {
    const x = await setup(t), chats = x.world.desktop(S)["chats"] as Map<string, MockChat>; justContinued(x, S, { title }); const facts = JSON.parse(String((chats.get(COPY)!.chat as { team?: unknown }).team)); facts.meta.thread = "b".repeat(16); Object.assign(chats.get(COPY)!.chat, { title, team: JSON.stringify(facts) });
    await x.refresh(); assert.equal(x.called(COPIED).length > 0, held); assert.equal(x.called(title).length > 0, !held);
  }
});
