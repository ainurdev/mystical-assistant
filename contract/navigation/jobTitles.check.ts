/* A job's chat on the pages that manage it and that count what sharing it would include, in the app itself (app.ts says what
   is real in here): its own title, which can be the prompt's first words, is neither drawn, read out nor put in a field.
   Every name is invented, and nothing runs or is sent to anyone. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { addChatManagement } from "../chatManagement/mock.ts";
import type { MockChat } from "../mock/desktop.ts";
import { DEMO_PAIRING, IDS } from "../mock/index.ts";
import { addShares } from "../teamShares/mock.ts";
import { createAppHarness, twinWorld } from "./app.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, NAME = "Invented lighthouse job", PROMPT = "INVENTED PROMPT words", TWIN = "Laptop lamp chat", NEW = "Lamp room, tidied";
const JOB = { kind: "review", title: NAME, request: "r1", instance: "11111111", outcome: "completed" };
const wait = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

async function setup(t: TestContext, { chat = {}, name = NAME }: { chat?: object; name?: string } = {}) {
  const world = twinWorld(), of = (id: string) => (world.desktop(id)["chats"] as Map<string, MockChat>).get(C)!.chat;
  // First: it makes a teammate's copy of this very chat, under the title that it has by then.
  const shares = addShares(world);
  Object.assign(of(S), { title: PROMPT, origin: "rivendell:team", device: null, team: null, job: JOB }, chat); Object.assign(of(L), { title: TWIN });
  for (const id of [S, L]) world.desktop(id).experimental = true;
  const manage = addChatManagement(world), x = createAppHarness(world); t.after(() => x.end());
  await x.draw(); await x.until(() => x.has("Recent"), "the sidebar"); await x.tap("Recent"); await x.until(() => x.has(new RegExp(`^${TWIN}`)), "the lists");
  /** All that is drawn, read out, hinted at or stands in a field. */
  const out = () => [...x.texts(), ...x.said, ...x.nodes().flatMap((n) => ["accessibilityLabel", "accessibilityHint", "accessibilityValue", "value", "defaultValue", "placeholder"].map((k) => n.props[k]))].filter(Boolean).map((s) => (typeof s === "string" ? s : JSON.stringify(s)));
  const clean = (when: string) => assert.deepEqual(out().filter((s) => s.includes(PROMPT)), [], when);
  const field = () => x.nodes().findLast((n) => typeof n.props["onChangeText"] === "function" && /^(New name|Name)/.test(String(n.props["accessibilityLabel"])))!;
  const type = async (s: string) => { (field().props["onChangeText"] as (s: string) => void)(s); await x.settle(); };
  const session = async (row: RegExp) => { await x.tap(row); await x.until(() => !!x.field("composer"), "the chat"); await x.tap("About this chat"); await x.until(() => x.has(/^Manage chat/), "the Session tab"); };
  const job = async () => { await x.tap(/^Plugins/); await x.until(() => x.has(new RegExp(`^${name}`)), "the job"); await session(new RegExp(`^${name}`)); };
  const page = async (row: RegExp, there: () => boolean) => { await x.tap(row); await x.until(there, String(row)); };
  const toManage = () => page(/^Manage chat/, () => x.has("Rename")), toShare = () => page(/^What sharing would include/, () => x.has("Count what would go"));
  const review = async (s: string) => { await x.tap("Rename"); await type(s); await x.tap("Review"); await x.until(() => x.sees("Rename?"), "the review"); };
  return { ...x, of, manage: manage.get(S)!, shares: shares.get(S)!, out, clean, field, type, session, job, toManage, toShare, review };
}

for (const [what, chat, name] of [
  ["with a name", {}, NAME], ["without one", { job: { ...JOB, title: "" } }, "Review"], ["whose name holds an address", { job: { ...JOB, title: "See sample.example/path?item=fake" } }, "Review"], ["known only by where it came from", { job: null }, "Rivendell job"],
] as const) test(`a job's chat ${what}: neither page shows its own title, and Rename starts empty`, async (t) => {
  const x = await setup(t, { chat, name }); await x.job(); await x.toManage();
  assert.ok(x.sees(name)); x.clean("the menu");
  await x.tap("Rename"); assert.equal(x.field().props["value"], ""); assert.equal(x.grab("Review"), null, "nothing typed, nothing to look at"); x.clean("the field");
  assert.ok(x.out().some((s) => /can be the first words of the job's prompt, so it isn't shown here/.test(s)), "says why it is empty");
  await x.tap("Cancel"); await x.until(() => x.has("Rename"), "the menu"); await x.tap("Close");
  await x.toShare(); assert.ok(x.sees(name)); x.clean("before the count");
  await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); assert.ok(x.sees(name)); x.clean("the count");
  assert.ok(x.out().some((s) => s.includes(`The title that goes is the one the chat has on Studio, not “${name}”`)));
  assert.deepEqual([x.writes().length, x.shares.writes.length], [0, 0]); assert.equal(x.of(S).title, PROMPT);
});

test("a new name for a job's chat goes out once, as typed, after a yes; Cancel, Back and blanks send nothing", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); const none = (when: string) => assert.equal(x.writes().length, 0, when);
  await x.tap("Rename"); await x.type("   "); assert.equal(x.grab("Review"), null); await x.type(NEW); await x.tap("Cancel"); none("cancelled");
  await x.until(() => x.has("Rename"), "the menu"); await x.tap("Rename"); assert.equal(x.field().props["value"], "", "what was given up isn't kept"); await x.tap("Back"); none("back");
  await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW); assert.ok(x.sees(NEW)); x.clean("the review"); await x.tap("Cancel"); none("the review, cancelled");
  await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW); await x.tap("Rename", 2); await x.until(() => x.sees(new RegExp(`^Studio calls it “${NEW}” now\\. This phone goes on calling it “${NAME}”`)), "the result"); x.clean("the result");
  assert.deepEqual(x.writes().map((r) => [r.nodeId, r.path, r.body]), [[S, `/node/api/sessions/${C}/retitle`, { title: NEW }]]);
  assert.deepEqual([x.of(S).title, x.of(L).title], [NEW, TWIN], "the same id on another desktop is another chat");
});

test("a job's chat that got another title meanwhile isn't renamed, a lost answer names neither, and archiving shows the job's name", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); await x.review(NEW);
  x.of(S).title = `${PROMPT}, again`; await x.tap("Rename"); await x.until(() => x.sees("Not changed"), "stale"); assert.equal(x.writes().length, 0); x.clean("stale");
  await x.tap("Back"); await x.until(() => x.has("Rename"), "the menu"); await x.review(NEW);
  x.world.lose("request"); await x.tap("Rename"); await x.until(() => x.has("Look at the chat again"), "not known"); x.clean("not known");
  assert.ok(x.out().some((s) => s.includes(`the chat “${NAME}” still had its old name there`))); assert.equal(x.of(S).title, `${PROMPT}, again`);
  await x.tap("Look at the chat again"); await x.until(() => x.has(/^Archive as done/), "the menu"); await x.tap(/^Archive as done/);
  await x.until(() => x.sees("Not changed") || x.sees("Archive as done?"), "what archiving would do"); x.clean("archiving");
});

test("Copy or move and the archived list, one step further, keep to the job's name too", async (t) => {
  const x = await setup(t); await x.job(); await x.toManage(); await x.tap(/^Copy or move/); await x.until(() => x.has(/^Copy this chat/), "its page"); assert.ok(x.sees(NAME)); x.clean("Copy or move"); await x.tap("Close");
  // A history's row doesn't carry the job. The lists did, before it was archived.
  x.of(S).archived = 1; await x.tap("Back to the chat"); await x.tap(/^Back to the sidebar/); await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/);
  const row = new RegExp(`^${NAME}, .*Done|^${NAME}, .*Archived`); await x.until(() => x.has(row), "the archived job"); x.clean("the list"); await x.tap(row); await x.until(() => x.has("Rename"), "its page"); assert.ok(x.sees(NAME)); x.clean("its page"); assert.equal(x.writes().length, 0);
});

test("an ordinary chat, also one of the same id, has its own title on both pages and in the field", async (t) => {
  const x = await setup(t); await x.session(new RegExp(`^${TWIN}`)); await x.toManage(); assert.ok(x.sees(TWIN));
  await x.tap("Rename"); assert.equal(x.field().props["value"], TWIN); assert.equal(x.field().props["accessibilityLabel"], "Name"); assert.equal(x.grab("Review"), null, "its name already");
  await x.type(NEW); await x.tap("Review"); await x.until(() => x.sees("Rename?"), "the review"); assert.ok(x.sees("Name now")); await x.tap("Rename"); await x.until(() => x.sees(`It is called “${NEW}” now.`), "the result");
  assert.deepEqual([x.of(L).title, x.of(S).title, x.writes().length], [NEW, PROMPT, 1]); await x.tap("Close");
  await x.toShare(); await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); assert.ok(x.sees(NEW)); assert.ok(!x.out().some((s) => /The title that goes is/.test(s)));
});

type App = Awaited<ReturnType<typeof setup>>;
const LEFT = /lighthouse|INVENTED PROMPT|Lamp room/;
const lose = async (x: App, level: "work" | "run" | "removed") => { if (level === "removed") x.world.desktop(S).removeDevice(); else x.world.desktop(S).setLevel(level); await x.refresh(); await wait(50); await x.settle(); };
/** Each page with something of the job's chat on it. Gives the presses a finger could still be on. */
const PAGES: Record<string, (x: App) => Promise<(() => void)[]>> = {
  "a new name being typed": async (x) => { await x.toManage(); await x.tap("Rename"); await x.type(NEW); return [x.grab("Review")!, x.grab("Cancel")!]; },
  "the review of a new name": async (x) => { await x.toManage(); await x.review(NEW); return [x.grab("Rename")!, x.grab("Cancel")!]; },
  "Manage chat": async (x) => { await x.toManage(); return [x.grab("Rename")!, x.grab(/^Archive as done/)!, x.grab(/^Copy or move/)!, x.grab(/^Star/)!]; },
  "Copy or move": async (x) => { await x.toManage(); await x.tap(/^Copy or move/); await x.until(() => x.has(/^Move to a worktree/), "its page"); return [x.grab(/^Move to a worktree/)!, x.grab("Back")!]; },
  "what sharing would include": async (x) => { await x.toShare(); await x.tap("Count what would go"); await x.until(() => x.has("Count again"), "the count"); return [x.grab("Count again")!, x.grab("Close")!]; },
};
const COVER = ["Rename?", "Rename chat", "Manage chat", "Copy or move", "What sharing would include"];
const covers = (x: App) => x.nodes().filter((n) => n.props["accessibilityRole"] === "header").map((n) => x.words(n)).filter((w) => COVER.some((c) => w.startsWith(c)));

for (const [what, open] of Object.entries(PAGES)) for (const level of ["run", "removed"] as const) test(`${what}, ${level === "removed" ? level : `lowered to ${level}`}: page, names and typed words go at once, no kept press asks or sends, and a new pairing brings nothing back`, async (t) => {
  const x = await setup(t); await x.job(); const kept = await open(x); assert.ok(x.out().some((s) => s.includes(NAME)), "there before"); assert.equal(covers(x).length, 1);
  x.said.length = 0; await lose(x, level);
  const gone = (when: string) => assert.deepEqual([x.out().filter((s) => LEFT.test(s)), covers(x)], [[], []], when); gone("lost");
  const press = async () => { const n = x.world.traffic.length; for (const f of kept) f(); await wait(50); await x.settle(); return x.world.traffic.slice(n).filter((r) => r.nodeId === S).map((r) => r.path); };
  assert.deepEqual(await press(), [], "nothing asked"); gone("after the old presses");
  if (level === "removed") x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.world.desktop(S).setLevel("admin"); await x.refresh(); await wait(50); await x.settle();
  await press(); assert.deepEqual([covers(x), x.out().filter((s) => /Lamp room|INVENTED PROMPT/.test(s)), x.writes().length, x.of(S).title], [[], [], 0, PROMPT], "let in again");
});

test("lowered to work, the chat and its safe name stay readable, and a review or typed name doesn't", async (t) => {
  for (const what of ["a new name being typed", "the review of a new name"]) {
    const x = await setup(t); await x.job(); const kept = await PAGES[what]!(x); x.said.length = 0; await lose(x, "work"); await x.until(() => x.sees(/^Renaming and archiving need full access/), "the menu, read anew");
    for (const f of kept) f(); await wait(50); await x.settle();
    assert.deepEqual([x.sees("Rename?"), x.sees("Rename chat"), x.out().filter((s) => /Lamp room|INVENTED PROMPT/.test(s)), x.writes().length], [false, false, [], 0], what); assert.ok(x.sees(NAME));
  }
});

test("an answer that comes after the loss draws nothing, and a yes that was still being checked isn't sent", async (t) => {
  for (const step of ["the review", "the yes"]) {
    const x = await setup(t); await x.job(); await x.toManage();
    if (step === "the yes") await x.review(NEW); else { await x.tap("Rename"); await x.type(NEW); }
    const link = x.world.link, ask = link.request.bind(link), waits: (() => void)[] = []; let slow = true;
    // The desktop did answer: the words of a time when this phone was let in.
    link.request = async (r) => { const got = await ask(r); if (slow && r.nodeId === S && r.path.includes(`sessions/${C}?tail=10`)) await new Promise<void>((ok) => { waits.push(ok); }); return got; };
    await x.tap(step === "the yes" ? "Rename" : "Review"); await x.until(() => waits.length > 0, "asked"); x.said.length = 0; slow = false;
    await lose(x, "removed"); waits.forEach((f) => f()); await wait(100); await x.settle();
    assert.deepEqual([x.out().filter((s) => LEFT.test(s)), covers(x), x.writes().length, x.of(S).title], [[], [], 0, PROMPT], step);
  }
});

test("silence ends no page, and another desktop's loss leaves the page of the chat with the same id", async (t) => {
  const x = await setup(t); await x.job(); await PAGES["a new name being typed"]!(x); x.world.down.add("lan"); x.world.down.add("tailscale"); await x.refresh(); await wait(50); await x.settle();
  assert.equal(x.field().props["value"], NEW); assert.ok(x.sees("Rename chat")); x.world.down.clear();
  const y = await setup(t); await y.session(new RegExp(`^${TWIN}`)); await y.toManage(); await y.review(NEW); await lose(y, "removed"); assert.ok(y.sees("Rename?"));
  await y.tap("Rename"); await y.until(() => y.sees(`It is called “${NEW}” now.`), "the result"); assert.deepEqual([y.of(L).title, y.of(S).title], [NEW, PROMPT]);
});

test("the archived list goes with the access too", async (t) => {
  const x = await setup(t); x.of(S).archived = 1; await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/); const row = new RegExp(`^${NAME}, .*Archived`); await x.until(() => x.has(row), "the list");
  await x.tap(row); await x.until(() => x.has("Rename"), "its page"); await x.review(NEW); const yes = x.grab("Rename")!; x.said.length = 0; await lose(x, "run"); yes(); await wait(50); await x.settle();
  assert.deepEqual([x.sees("Rename?"), x.has(row), x.out().filter((s) => LEFT.test(s)), x.writes().length], [false, false, [], 0]);
});

// bridge/rivendell_jobs.py backfill files only a kind on an older run that a terminal's or an editor's record brought in, and only
// under a title that opens like this. store.history has no column for it: the mock's rows leave it out like the recorded ones.
const OPENS = `You are an experienced software engineer perform ${PROMPT}`, HELD = "Terminal chat, name not shown", ID = `id …${C.slice(-6)}`;
const archive = async (x: App) => { await x.tap("Settings"); await x.until(() => x.has(/^Archived chats/), "the settings"); await x.tap(/^Archived chats/); await x.until(() => x.sees(/^Newest first/), "the list"); };
/** What a row of the archived list is called, as it is read out. */
const rows = (x: App) => x.nodes().map((n) => String(n.props["accessibilityLabel"] ?? "")).filter((s) => / · (Archived|Done|Abandoned) · /.test(s));
const row = (x: App, name: string) => rows(x).filter((s) => s.startsWith(`${name}, `));

test("the archive says nothing of a job, on the real desktop's answer and here", async (t) => {
  const real = JSON.parse(readFileSync(new URL("../chatManagement/answers.json", import.meta.url), "utf8")) as { answers: { path: string; body: { sessions?: object[] } }[] };
  const old = real.answers.filter((a) => a.path.includes("history")).flatMap((a) => a.body.sessions ?? []); assert.ok(old.length); assert.ok(old.every((r) => !("job" in r)));
  const x = await setup(t, { chat: { title: OPENS, origin: "terminal", job: { kind: "review" }, archived: 1 } }), got = (await x.world.link.request({ nodeId: S, method: "GET", path: "/node/api/history?archived=1" })).body as { sessions: { id: string }[] };
  assert.ok(got.sessions.some((r) => r.id === C)); assert.ok(got.sessions.every((r) => !("job" in r)));
});

for (const [origin, held] of [["terminal", HELD], ["vscode", "Editor chat, name not shown"]] as const) for (const [job, then] of [[{ kind: "review" }, "Review"], [null, OPENS]] as const) test(`archived and never seen (${origin}): no name until it is opened, then ${job ? "the job's" : "its own title"}`, async (t) => {
  const x = await setup(t, { chat: { title: OPENS, origin, job, archived: 1 } }), n = x.world.traffic.length; await archive(x);
  assert.equal(row(x, held).length, 1); assert.ok(row(x, held)[0]!.includes(ID)); assert.ok(x.sees(/^Some names aren't shown\. Studio doesn't say/)); x.clean("the list");
  assert.ok(!x.out().some((s) => /You are an/.test(s))); assert.deepEqual(x.world.traffic.slice(n).filter((r) => r.path.includes(C)), [], "nothing is asked about it");
  await x.tap(new RegExp(`^${held}, `)); await x.until(() => x.has("Reopen, Puts it back in the lists. Starts nothing."), "its page"); assert.ok(x.sees(then)); if (job) x.clean("its page");
  await x.tap("Back"); await x.until(() => row(x, then).length === 1, "named from then on"); assert.equal(row(x, held).length, 0); if (job) x.clean("the list again"); assert.equal(x.writes().length, 0);
});

test("what this phone was told before names an archived chat at once, and other titles stay as they are", async (t) => {
  for (const [chat, says, seen] of [[{ origin: "terminal", job: { kind: "review" } }, "Review", true], [{ origin: "terminal", job: null }, OPENS, true], [{ origin: "bridge", job: { kind: "review" } }, "Review", false], [{ origin: "terminal", job: null, title: "Sort the lamps" }, "Sort the lamps", false]] as const) {
    const x = await setup(t, { chat: { title: OPENS, ...chat, archived: seen ? 0 : 1 } }); x.of(S).archived = 1; await archive(x);
    assert.equal(row(x, says).length, 1, JSON.stringify([chat, rows(x)])); assert.ok(!x.sees(/^Some names aren't shown/));
  }
});

for (const level of ["run", "removed"] as const) test(`${level === "removed" ? "unpaired and paired again" : "lowered and raised again"}, the phone no longer knows which archived chat was a job, and the other desktop's of the same id is its own`, async (t) => {
  const x = await setup(t, { chat: { title: OPENS, origin: "terminal", job: { kind: "review" } } }); Object.assign(x.of(L), { title: OPENS, origin: "terminal", job: null });
  await x.refresh(); x.of(S).archived = 1; x.of(L).archived = 1; await archive(x); assert.equal(row(x, "Review").length, 1); await x.tap("Laptop"); await x.until(() => row(x, OPENS).length === 1, "Laptop's own word on its chat"); await x.tap("Close");
  await lose(x, level); if (level === "removed") x.world.pairNow(S, DEMO_PAIRING.studio.grant); x.world.desktop(S).setLevel("admin"); await x.refresh(); await wait(50); await x.settle();
  await x.tap(/^Archived chats/); await x.until(() => x.sees(/^Newest first/), "the list"); await x.tap("Studio"); await x.until(() => row(x, HELD).length === 1, "not known now"); assert.deepEqual([row(x, "Review"), row(x, OPENS)], [[], []]);
  await x.tap("Laptop"); await x.until(() => row(x, OPENS).length === 1, "still known there");
});
