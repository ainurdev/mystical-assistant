/** Team shares on the phone, over the mock desktops, and the mock over what the real handlers said. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LinkRequest, NodeLink } from "../../shared/node/index.ts";
import { apart, createTeamShares, desktopName, mayReview, peopleOf, rowsOf, sayCopy, sayEntry, sayOnDesktop, sayOpen, sayRead, sayRelation, sayReview, saySent, saySentMore, sayWhy, sentOf, type Gate, type Room, type TeamShares } from "../../shared/teamShares/index.ts";
import { pieces } from "../../shared/teamShares/rows.ts";
import { line, markOf, readCopy, readOverview, readPreview } from "../../shared/teamShares/wire.ts";
import { createDemoWorld, IDS } from "../mock/index.ts";
import { addShares, PEOPLE } from "./mock.ts";

const answers = JSON.parse(readFileSync(new URL("./answers.json", import.meta.url), "utf8")) as { name: string; status?: number; body: any }[];
const real = (name: string) => answers.find((a) => a.name === name) ?? assert.fail(name);
const S = IDS.studio, ON: Gate = { level: "admin", online: true, route: "lan" };

/** The app's client over the mock. `hold` keeps answers back until it is let go. */
function start(wrap: (l: NodeLink) => NodeLink = (l) => l) {
  const world = createDemoWorld({ latencyMs: 0 }), team = addShares(world), asked: LinkRequest[] = [];
  const link = wrap({ request: (r) => { asked.push(r); return world.link.request(r); } });
  const shares = createTeamShares({ link, now: () => 1_798_190_000_000 });
  shares.allow(S, ON);
  return { world, studio: team.get(S)!, team, shares, asked, room: () => shares.room(S)! };
}
function holding() {
  const gates: (() => void)[] = [];
  let on = false;
  return { gates, hold: (v: boolean) => { on = v; }, wrap: (l: NodeLink): NodeLink => ({ async request(r) { const got = await l.request(r); if (on) await new Promise<void>((ok) => gates.push(ok)); return got; } }) };
}
const tick = () => new Promise((ok) => setTimeout(ok, 5));
const got = <T,>(s: { k: string } | null | undefined): T => (s?.k === "got" ? (s as unknown as { value: T }).value : assert.fail(JSON.stringify(s)));
async function opened(shares: TeamShares, id = "s-kiln") { await shares.read(S); await shares.openCopy(S, id); }

test("the mock answers in the shapes the real desktop did", async () => {
  const { world, studio } = start();
  const ask = async (sub: string) => (await world.link.request({ nodeId: S, method: "GET", path: `/node/api/${sub}` })) as { status: number; body: any };
  const keys = (x: object) => Object.keys(x).sort();
  const mine = await ask("rivendell/team"), theirs = real("the list");
  assert.deepEqual(keys(mine.body), keys(theirs.body));
  for (const box of ["inbox", "roster"]) assert.deepEqual(keys(mine.body[box][0]), keys(theirs.body[box][0]), box);
  assert.deepEqual(keys(mine.body.outbox[0]), keys(theirs.body.outbox[0]));      // the queued one first, there too
  assert.deepEqual(keys((await ask(`rivendell/team/preview?session=${IDS.shortChat}`)).body), keys(real("the review of a chat").body));
  assert.deepEqual(keys((await ask("rivendell/team/earlier?id=s-kiln")).body), keys(real("what came before it").body));
  const copy = await ask(`sessions/${studio.shares.get("s-kiln")!.chat}?tail=5`), was = real("a received chat");
  assert.deepEqual(keys(JSON.parse(copy.body.session.team)), keys(JSON.parse(was.body.session.team)));
  for (const [name, sub] of [["the review of a teammate's chat", `rivendell/team/preview?session=${studio.shares.get("s-kiln")!.chat}`], ["the review of no chat", "rivendell/team/preview?session=none"], ["nothing came before", "rivendell/team/earlier?id=p-curve"]] as const) {
    const r = await ask(sub);
    assert.deepEqual([r.status, r.body], [real(name).status, real(name).body], name);
  }
  studio.installed = false;
  assert.deepEqual((await ask("rivendell/team")).body, real("the list, Rivendell not installed").body);
  studio.desktop.setLevel("work");
  assert.deepEqual((await ask("rivendell/team")).body, real("the list, at work").body);
});

test("the real answers are read, and what a screen needn't have stays behind", () => {
  const o = readOverview(real("the list").body)!;
  assert.deepEqual([o.odd, o.error, o.inbox.length], [0, null, 4]);
  assert.doesNotMatch(JSON.stringify(o), /attachment\?path|bridge_uploads|pictures\.example|team\/file/);
  const back = o.inbox.find((r) => r.id === "b1")!, up = o.inbox.find((r) => r.id === "s2")!;
  assert.deepEqual([back.relation, back.yours, up.relation, up.version, up.prev], ["back", "Basket rules", "update", 2, { state: "opened", version: 1 }]);
  assert.deepEqual(o.sent.map((s) => [s.id, s.state, s.sends]), [["q-000000000001", "queued", 1], ["o2", "opened", 2]]);
  const page = real("a received chat").body, copy = readCopy(page, markOf(page.session)!, null)!;
  assert.deepEqual(copy.turns.map((t) => [t.prompt, t.unfinished, t.parts!.map((p) => p.k)]), [["Why is the kiln cold?", false, ["step", "said"]], ["[helper: Probe] Look at the seal", true, ["note"]]]);
  assert.deepEqual([copy.turns[0]!.hidden.outputs, copy.turns[0]!.hidden.thoughts, copy.before?.turns], [1, 1, 1]);
  const away = readOverview(real("the list without Rivendell").body)!;
  assert.ok(away.error && away.inbox.length && !away.people.length);
  // The desktop's review is the same with and without a helper's turns, and when steps are left out: so the words must say it.
  assert.deepEqual(real("the review of a chat with a helper").body, real("the review of a chat too big for one share").body);
  assert.deepEqual([real("whose turns those are").body, real("what was left out of it").body.trimmed, real("what reading told the sender").body], [["Look", "[helper: Probe] Look"], "outputs", []]);
});

test("nothing is asked until a person asks, each ask is one read, and no write ever leaves", async () => {
  const { shares, studio, asked, room } = start();
  shares.sync([{ id: S, state: "online", via: "lan" }], () => "admin");
  shares.allow(S, { ...ON, online: false }); shares.allow(S, ON); shares.pause();
  assert.equal(asked.length, 0);
  await shares.openCopy(S, "s-kiln");                                            // not in a list that was read
  assert.equal(asked.length, 0);
  await opened(shares);
  await shares.older(S);
  await shares.readBefore(S);
  await shares.review(S, { id: IDS.shortChat, title: "x" });
  assert.deepEqual(asked.map((r) => [r.method, r.path.replace("/node/api/", "").replace(/[0-9a-f]{32}/, "…")]), [
    ["GET", "rivendell/team"], ["GET", "sessions/…?tail=5"], ["GET", `sessions/…?tail=5&before=${asked[2]!.path.split("before=")[1]}`], ["GET", "rivendell/team/earlier?id=s-kiln"], ["GET", "rivendell/team/preview?session=…"]]);
  assert.equal(studio.writes.length, 0);
  assert.equal(room().copy!.before!.k, "got");
  await Promise.all([shares.read(S), shares.read(S)]);                           // two taps in a row
  assert.equal(asked.length, 6);
});

test("a copy is read in pages, as text, and says what it leaves out", async () => {
  const { shares, room } = start();
  await opened(shares);
  let c = got<any>(room().copy!.slot);
  assert.deepEqual(c.turns.map((t: any) => t.parts !== null), [...Array(7).fill(false), ...Array(5).fill(true)]);
  const first = rowsOf(c).length;
  await shares.older(S); await shares.older(S);
  c = got(room().copy!.slot);
  assert.equal(c.older, null);
  assert.ok(c.turns.every((t: any) => t.parts) && rowsOf(c).length > first);
  assert.equal(new Set(rowsOf(c).map((r) => r.key)).size, rowsOf(c).length);
  const all = JSON.stringify(c);
  assert.doesNotMatch(all, /PRIVATE-THOUGHT|PRIVATE-OUTPUT|\/home\/you\/private/);
  assert.match(all, /\[the log\]\(https:/);                                      // as written: nothing makes a link of it
  assert.equal(c.turns[0].parts.filter((p: any) => p.k === "said").length, 1);   // the answer once, though it came twice
  assert.deepEqual([c.turns[3].hidden.pictures, c.turns[4].parts[0].failed, c.turns[11].unfinished], [1, true, true]);
});

test("a copy is shown only when the desktop says it is that very share", async () => {
  for (const change of [(t: any) => { t.share = "s-back"; }, (t: any) => { t.from.id = PEOPLE.otherSam.id; }, (t: any) => { t.meta.project = "/other"; }, (t: any) => { t.meta.thread = "f".repeat(16); }, (t: any) => { t.meta.turns = 13; }, (t: any) => { t.instance = 7; }, (t: any) => { t.sent = "2026-12-01T00:00:00.000Z"; }, (_t: any, s: any) => { s.origin = "dashboard"; }, (_t: any, s: any) => { s.origin = "team:other"; }, (_t: any, s: any) => { s.team = "{"; }, (_t: any, s: any) => { s.id = "0".repeat(32); }]) {
    const { shares, room } = start((l) => ({ async request(r) {
      const a = await l.request(r) as any;
      if (r.path.includes("/sessions/")) { const s = a.body.session, t = JSON.parse(s.team); s.team = null; change(t, s); s.team ??= JSON.stringify(t); }
      return a;
    } }));
    await opened(shares);
    assert.deepEqual(room().copy!.slot, { k: "no", why: "changed" }, change.toString());
  }
});

test("replaced while it is open: its text goes, and the newer one is another share", async () => {
  const { shares, studio, room } = start();
  await opened(shares);
  studio.replaceKiln();
  await shares.older(S);
  assert.deepEqual(room().copy!.slot, { k: "no", why: "gone" });
  await shares.read(S);
  assert.equal(room().copy, null);
  const now = room().list!.value.inbox.find((r) => r.id === "s-kiln-3")!;
  assert.match(sayRelation(now, "Studio")!, /took the place of the 2 versions.*was version 1.*1 new turn/);
  await opened(shares, "s-kiln-3");
  studio.drop("s-kiln-3");                                                        // dismissed at the desktop, and the list read again
  await shares.read(S);
  assert.equal(room().copy, null);
});

test("an answer that comes after something changed is thrown away", async () => {
  const h = holding(), { shares, room, world } = start(h.wrap);
  await shares.read(S);
  const late: [string, () => void, () => unknown][] = [
    ["background", () => shares.pause(), () => (room().copy!.slot as any).why === "late"],
    ["access", () => shares.allow(S, { ...ON, level: "work" }), () => room().copy === null && room().list === null],
    ["route", () => shares.allow(S, { ...ON, route: "cloudflare" }), () => room().copy === null && room().list === null],
    ["closed", () => shares.closeCopy(S), () => room().copy === null],
    ["unpaired", () => shares.allow(S, null), () => shares.room(S) === null],
    ["removed", () => shares.sync([{ id: S, state: "removed" }], () => "admin"), () => shares.room(S) === null],
  ];
  for (const [name, change, holds] of late) {
    h.hold(false); shares.allow(S, null); shares.allow(S, ON); await shares.read(S); h.hold(true);
    const p = shares.openCopy(S, "s-kiln"); await tick();
    change(); h.gates.splice(0).forEach((f) => f()); await p;
    assert.ok(holds(), name);
  }
  // Another share opened meanwhile, and the first one again: only the last ask lands.
  h.hold(false); shares.allow(S, null); shares.allow(S, ON); await shares.read(S); h.hold(true);
  const a = shares.openCopy(S, "s-kiln"), b = shares.openCopy(S, "s-back"); await tick();
  h.gates[1]!(); await b; h.gates[0]!(); await a;
  assert.deepEqual([room().copy!.share, got<any>(room().copy!.slot).turns.length], ["s-back", 2]);
  assert.equal(world.traffic.filter((r) => r.method !== "GET").length, 0);
});

test("the background takes texts and the review, not the list", async () => {
  const { shares, room, asked } = start();
  await opened(shares); await shares.review(S, { id: IDS.shortChat, title: "x" });
  const n = asked.length;
  shares.pause();
  assert.ok(room().list);
  assert.deepEqual([room().copy!.slot, room().review!.slot], [{ k: "no", why: "late" }, { k: "no", why: "late" }]);
  assert.equal(asked.length, n);
});

test("no answer, no access, no Rivendell, an older desktop: each says why, and nothing is asked twice", async () => {
  const { shares, room, world, studio, asked } = start();
  await shares.read(S);
  world.down.add("lan");
  await shares.read(S);
  assert.deepEqual([room().asked, !!room().list], [{ k: "no", why: "offline" }, true]);
  world.down.delete("lan");
  world.lose("reply", () => true);
  await shares.read(S);
  assert.equal((room().asked as any).why, "offline");
  studio.installed = false; await shares.read(S);
  assert.deepEqual([(room().asked as any).why, room().list], ["not_installed", null]);
  studio.installed = true; studio.desktop.lacks.add("rivendell"); await shares.read(S);
  assert.equal((room().asked as any).why, "old");
  studio.desktop.lacks.clear(); await shares.read(S); assert.ok(room().list);
  studio.desktop.setLevel("work"); await shares.openCopy(S, "s-kiln"); await shares.read(S);
  assert.deepEqual([(room().asked as any).why, room().list, room().copy], ["access", null, null]);
  const n = asked.length;
  shares.allow(S, { ...ON, level: "run" }); await shares.read(S); await shares.review(S, { id: IDS.shortChat, title: "x" });
  assert.equal(asked.length, n);
  assert.match(sayWhy((room().asked as any).why, "Studio").text, /“Everything” access/);
  shares.allow(S, ON); studio.desktop.setLevel("admin"); studio.desktop.removeDevice(); await shares.read(S);
  assert.equal((room().asked as any).why, "unpaired");
});

test("what can't be read is said, never shown as something else or as nothing", () => {
  const body = structuredClone(real("the list").body);
  body.inbox.push(null, { id: "../x", kind: "session" }, { ...body.inbox[0], kind: "flow" }, { ...body.inbox[0] });
  const o = readOverview(body)!;
  assert.deepEqual([o.inbox.length, o.odd], [4, 4]);
  for (const bad of [null, [], {}, { inbox: [] }, { ...body, outbox: null }]) assert.equal(readOverview(bad), null);
  const p = real("the review of a chat").body;
  assert.ok(readPreview(p));
  for (const k of ["title", "project", "turns", "pictures", "redacted", "running", "earlier"]) { const { [k]: _, ...rest } = p; assert.equal(readPreview(rest), null, k); }
  assert.equal(line("Sam‮gnp.exe\u0007\n Lee​"), "Samgnp.exe Lee");
  const long = `${"é".repeat(5000)}\n${"x".repeat(5000)}😀`;
  assert.ok(pieces(long).every((x) => x.length <= 3000));
  assert.equal(pieces(long).join("").replace(/\n/g, ""), long.replace(/\n/g, ""));
});

test("two people, or two desktops, with one name are told apart", async () => {
  const { shares, room, team } = start();
  await shares.read(S);
  const who = apart(peopleOf(room().list!.value));
  assert.deepEqual([who(PEOPLE.sam), who(PEOPLE.otherSam), who(PEOPLE.alex)], ["Sam Lee (id ends in aaaa)", "Sam Lee (id ends in bbbb)", "Alex Kim"]);
  assert.equal(apart([{ id: "1111", name: "Sam  LEE" }, { id: "2222", name: "sam lee" }])({ id: "2222", name: "sam lee" }), "sam lee (id is 2222)");
  const all = [{ id: "a".repeat(32), name: "Studio" }, { id: "b".repeat(32), name: "studio " }];
  assert.equal(desktopName(all[1]!.id, all), "studio (id ends in bbbb)");
  shares.allow(IDS.laptop, { ...ON, route: "tailscale", level: "work" });
  assert.equal(shares.room(IDS.laptop)!.list, null);                              // one desktop's answer is never another's
  assert.equal(team.get(IDS.laptop)!.asked.length, 0);
});

test("a review names what goes, what isn't counted, and that it isn't sent from here", async () => {
  const { shares, room, world } = start();
  await shares.read(S); await shares.review(S, { id: IDS.shortChat, title: "x" });
  const p = got<any>(room().review!.slot), had = sentOf(room().list, p.thread), who = apart(peopleOf(room().list!.value));
  const parts = sayReview(p, had, who, "Studio", 1_798_190_000), text = parts.flatMap((x) => [x.title, ...x.points.map((y) => y.text)]).join("\n");
  for (const want of [/Helpers' chats are counted in/, /doesn't say how many/, /4 turns from Alex Kim/, /3 pictures\. Nobody looks/, /weren't committed/, /starts with \.env stay behind\. Other files with keys in them go/, /2 texts that looked like a secret are blanked\. Only known kinds/,
    /doesn't say when any of that happens/, /don't prove what is in it/, /by its id, not by its title/, /before it aren't in that number/, /not a copy that is held/, /Alex Kim already has a version: opened/, /This app doesn't send it/, /two people can have the same/]) assert.match(text, want);
  assert.doesNotMatch(text, /\bsafe\b|\bsecure\b/i);
  const busy = sayReview({ ...p, blanked: 0, running: true }, [], who, "Studio", 0).flatMap((x) => x.points.map((y) => y.text)).join("\n");
  assert.match(busy, /Nothing that looks like a secret was found\. Only known kinds/);
  assert.match(busy, /A turn is running\. Sent now, it goes unfinished\. Sent when it ends, everything added until then goes too/);
  await shares.review(S, { id: "f".repeat(32), title: "gone" });
  assert.equal((room().review!.slot as any).said, "That session is gone.");
  assert.deepEqual([{ origin: "dashboard" }, { origin: "team:x" }, { origin: "device-run:x" }, { origin: "mirror:x" }, { mirror: {} }].map(mayReview), [true, false, false, false, false]);
  assert.equal(world.traffic.filter((r) => r.method !== "GET").length, 0);
});

test("a waiting share says that what it holds can still change, and a received one what stays on the desktop", async () => {
  const { shares, room } = start();
  await shares.read(S);
  const o = (room() as Room).list!.value, by = (id: string) => o.sent.find((s) => s.id === id)!;
  assert.match(saySentMore(by("q-000000000001"), "Studio").join(" "), /as it is then.*goes too.*can't be said/);
  assert.match(saySentMore(by("q-000000000002"), "Studio").join(" "), /won't try again.*can't be reached/);
  assert.match(saySentMore(by("o-3"), "Studio").join(" "), /1 turn still ran.*printed was left out.*code went along.*no way to take back/);
  assert.deepEqual(["q-000000000001", "q-000000000002", "o-2", "o-3"].map((id) => saySent(by(id), 1_798_190_000).tone), ["warn", "err", "ok", "warn"]);
  const kiln = o.inbox.find((r) => r.id === "s-kiln")!, file = o.inbox.find((r) => r.id === "f-setup")!;
  assert.match(sayOnDesktop(kiln, "Studio").map((x) => x.text).join(" "), /changes files there.*runs its scripts with your rights/);
  assert.match(sayOnDesktop(file, "Studio")[0]!.text, /nothing sure about what is in it.*code that runs/);
  assert.match(sayCopy("Sam Lee", "Studio"), /isn't asked by you.*isn't told/);
  assert.equal(sayEntry(room(), "Studio"), "3 shares for you");
});

test("which press does what at the desktop, by its own code, and the screen says it before the press", async () => {
  const did = (name: string) => real(`what it did: ${name}`).body;
  const there = { "its chat": true, "its folder": true, "its pictures": true, "the other's file": true, listed: ["x1", "x2"] };
  for (const name of ["reading a copy that ran out", "reading what came before it", "counting a chat of yours"])
    assert.deepEqual(did(name), { "asked Rivendell": [], marked: { s3: [], x1: [], x2: [] }, "ran out, still there": there }, name);
  assert.deepEqual(did("reading the list"), { "asked Rivendell": ["GET /plugin/shares?box=out", "GET /plugin/teammates"], marked: { s3: [] },
    "ran out, still there": { "its chat": false, "its folder": false, "its pictures": false, "the other's file": false, listed: [] } });
  assert.deepEqual(did("reading the list again at once")["asked Rivendell"], []);
  assert.deepEqual(real("what reading told the sender").body, []);
  assert.deepEqual(real("the list, long after the last ask").body, { "team in the answer": 0, "team at Rivendell": 3, "asked behind it": ["GET /plugin/shares?box=out", "GET /plugin/teammates"] });
  const say = sayRead("Studio");
  assert.match(say.does, /may ask Rivendell.*marks nothing as opened and tells no sender/);
  assert.match(say.deletes, /delete its copies of received shares that have run out.*can't tell which.*even if the answer doesn't arrive/);
  assert.match(sayOpen("Sam Lee", "Studio"), /isn't told, and it isn't marked as opened/);
  // A list whose answer was lost may have deleted something: no failure says otherwise.
  for (const why of ["offline", "late", "desktop", "unreadable"] as const) assert.doesNotMatch(sayWhy(why, "Studio").text, /[Nn]othing was (changed|deleted)/, why);
});

test("only a press on the list deletes what ran out, and its text goes from the phone too", async () => {
  const { shares, studio, room, asked } = start();
  await opened(shares);
  studio.ranOut.add("s-kiln");
  await shares.older(S); await shares.readBefore(S); await shares.review(S, { id: IDS.shortChat, title: "x" });
  shares.pause(); shares.allow(S, { ...ON, online: false }); shares.allow(S, ON); shares.sync([{ id: S, state: "online", via: "lan" }], () => "admin");
  assert.ok(studio.shares.has("s-kiln"));
  const n = asked.length;
  await shares.read(S);
  assert.deepEqual([asked.length, studio.shares.has("s-kiln"), room().copy, room().list!.value.inbox.some((r) => r.id === "s-kiln")], [n + 1, false, null, false]);
});

test("a further page is put only on the same text: same connection, same turns", async () => {
  const changes: ((b: any) => void)[] = [
    (b) => { const t = JSON.parse(b.session.team); t.instance = "second"; b.session.team = JSON.stringify(t); b.session.origin = "team:second"; },
    (b) => { b.turns.pop(); }, (b) => { b.turns[0].id = "0".repeat(32); },
  ];
  for (const change of changes) {
    const { shares, room } = start((l) => ({ async request(r) { const a = await l.request(r) as any; if (r.path.includes("before=")) { a.body = structuredClone(a.body); change(a.body); } return a; } }));
    await opened(shares); await shares.older(S);
    assert.deepEqual(room().copy!.slot, { k: "no", why: "changed" }, change.toString());
  }
  for (const change of [(b: any) => { b.turns.push(b.turns[0]); }, (b: any) => { b.from = PEOPLE.sam; }, (b: any) => { b.sent = "2026-12-01T00:00:00.000Z"; }]) {
    const { shares, room } = start((l) => ({ async request(r) { const a = await l.request(r) as any; if (r.path.includes("team/earlier")) { a.body = structuredClone(a.body); change(a.body); } return a; } }));
    await opened(shares); await shares.readBefore(S);
    assert.deepEqual(room().copy!.before, { k: "no", why: "changed" }, change.toString());
  }
});

test("without a sure sender or time nothing is asked and nothing is shown", async () => {
  for (const from of [{ id: "", name: "Sam Lee" }, { id: `${PEOPLE.sam.id}\u200b`, name: "Sam Lee" }, { id: "a".repeat(65), name: "Sam Lee" }]) {
    const { shares, studio, room, asked } = start();
    studio.shares.get("s-kiln")!.from = from;
    await opened(shares);
    assert.deepEqual([room().copy!.slot, asked.length], [{ k: "no", why: "unsure" }, 1], JSON.stringify(from));
  }
});

test("one name and one id ending: told apart by more of the id, and a name alone says so", () => {
  const a = { id: "11111111-aaaa", name: "Sam Lee" }, b = { id: "22222222-aaaa", name: "Sam Lee" }, short = { id: "aaaa", name: "Sam Lee" }, who = apart([a, b, short]);
  assert.deepEqual([who(a), who(b), who(short)], ["Sam Lee (id ends in 1-aaaa)", "Sam Lee (id ends in 2-aaaa)", "Sam Lee (id is aaaa)"]);
  assert.equal(who({ id: "", name: "Sam Lee" }), "Sam Lee (which one isn't said)");
  assert.equal(apart([a])({ id: "", name: "Sam Lee" }), "Sam Lee");
  const all = [{ id: `${"1".repeat(28)}aaaa`, name: "Studio" }, { id: `${"2".repeat(28)}aaaa`, name: "Studio" }];
  assert.deepEqual(all.map((m) => desktopName(m.id, all)), ["Studio (id ends in 1aaaa)", "Studio (id ends in 2aaaa)"]);
  // Two people whose ids can't be read aren't one: what went to them isn't folded.
  const box = structuredClone(real("the list").body), o = box.outbox.find((x: any) => x.id === "o2");
  box.outbox = [{ ...o, id: "n1", to: { id: "", name: "Sam" } }, { ...o, id: "n2", to: { id: "", name: "Kim" } }];
  assert.equal(readOverview(box)!.sent.length, 2);
});

test("the share's id picks the earlier chat, there and here: two alike in all else are never mixed", async () => {
  // The desktop's own code: one sender, time, title and number of turns, and each id gives its own text or none.
  const by = real("the earlier chat, by share id").body, meta = (k: string) => by[k].slice(0, 3);
  assert.deepEqual([meta("y1"), meta("y3")], [meta("y2"), meta("y2")]);
  assert.deepEqual(["y1", "y2", "y3", "y2 after that"].map((k) => by[k][3]), [["Only in y1."], ["Only in y2."], ["Only in y3."], ["Only in y2."]]);
  for (const k of ["y1, replaced by y3", "y2, dismissed", "an id nobody has", "no id"]) assert.equal(by[k], "not found", k);

  const h = holding(), { shares, studio, team, room, asked } = start(h.wrap), kiln = studio.shares.get("s-kiln")!, twin = (words: string) => ({ ...kiln.earlier!, turns: [{ prompt: "Same", answer: words }] });
  const words = () => got<any>(room().copy!.before).turns[0].answer;
  studio.put({ ...kiln, earlier: twin("one") }, [{ prompt: "x", events: [] }]);
  studio.put({ ...kiln, id: "s-twin", chat: "7eab".padEnd(32, "5"), earlier: twin("two") }, [{ prompt: "x", events: [] }]);
  for (const [id, want] of [["s-kiln", "one"], ["s-twin", "two"]] as const) {
    await opened(shares, id); await shares.readBefore(S);
    assert.deepEqual([words(), asked.at(-1)], [want, { nodeId: S, method: "GET", path: `/node/api/rivendell/team/earlier?id=${id}` }]);
  }
  // Asked for one, the other opened and asked for meanwhile: the first one's answer comes last, and is dropped.
  await opened(shares); h.hold(true);
  const a = shares.readBefore(S); await tick(); h.hold(false);
  await shares.openCopy(S, "s-twin"); await shares.readBefore(S); h.gates.splice(0).forEach((f) => f()); await a;
  assert.deepEqual([room().copy!.share, words()], ["s-twin", "two"]);
  // Replaced between the two presses: neither text stays.
  studio.drop("s-twin"); await shares.openCopy(S, "s-kiln"); studio.replaceKiln(); await shares.readBefore(S);
  assert.deepEqual([room().copy!.slot, room().copy!.before], [{ k: "no", why: "gone" }, null]);
  // The same share id at another desktop is asked for there, and answered from there.
  const other = team.get(IDS.laptop)!; other.desktop.setLevel("admin");
  other.put({ ...kiln, earlier: twin("three") }, [{ prompt: "x", events: [] }]);
  shares.allow(IDS.laptop, ON); await shares.read(IDS.laptop); await shares.openCopy(IDS.laptop, "s-kiln"); await shares.readBefore(IDS.laptop);
  assert.equal(got<any>(shares.room(IDS.laptop)!.copy!.before).turns[0].answer, "three");
  assert.equal(asked.at(-1)!.nodeId, IDS.laptop);
});

test("each ask names its desktop and its share or chat by id, and a title picks nothing", async () => {
  assert.deepEqual(real("the review of two chats with one title").body, [{ title: "One title", turns: 1 }, { title: "One title", turns: 2 }]);
  const { shares, studio, asked, room } = start();
  await opened(shares); await shares.older(S);
  const chat = studio.shares.get("s-kiln")!.chat!;
  await shares.review(S, { id: IDS.shortChat, title: "One title" }); await shares.review(S, { id: IDS.longChat, title: "One title" });
  assert.equal(room().review!.chat.id, IDS.longChat);
  assert.ok(asked.every((r) => r.nodeId === S && r.method === "GET" && r.body === undefined && !/title/i.test(r.path)));
  assert.deepEqual(asked.map((r) => r.path.replace("/node/api/", "").replace(/before=\d+/, "before=…")), ["rivendell/team", `sessions/${chat}?tail=5`, `sessions/${chat}?tail=5&before=…`, `rivendell/team/preview?session=${IDS.shortChat}`, `rivendell/team/preview?session=${IDS.longChat}`]);
  // Access goes, or the page closes: nothing more is asked with what was open.
  shares.allow(S, { ...ON, level: "work" });
  await shares.readBefore(S); await shares.older(S); await shares.openCopy(S, "s-kiln"); await shares.review(S, { id: IDS.shortChat, title: "x" });
  shares.allow(S, ON); await opened(shares); const n = asked.length; shares.closeCopy(S); await shares.readBefore(S); await shares.older(S);
  assert.deepEqual([asked.length, n, studio.writes.length], [7, 7, 0]);
});
