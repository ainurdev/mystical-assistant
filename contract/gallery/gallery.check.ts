/** node --test contract/gallery/gallery.check.ts: which pictures there are, who gets them, what is refused, and what happens to late answers. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import type { LinkBytes, LinkResponse, Level, NodeLink, RunEvent, StoredEvent } from "../../shared/node/index.ts";
import { accessOf, blocked, clampPan, createPastes, createPictures, endTouch, FIT, fitScale, headOf, moveTouch, nudge, picturesOf, questionPictures, sayMode, sayPaste, sayWhy, stagedPictures, textPictures, toggleAt, touch, withLocal,
  type Access, type Got, type Picture, type Pictures, type Stage, type Want } from "../../shared/gallery/index.ts";
import { DEMO_PAIRING, IDS } from "../mock/fixtures.ts";
import { createGalleryDemo } from "./mock.ts";
import { heads, samplePng, toBase64 } from "./samples.ts";

const ALL: Access = { uploads: true, text: true };
const at = { nodeId: IDS.studio, chatId: IDS.shortChat };
const why = (g: Got) => (g.ok ? "ok" : g.why);
const get = async (p: Pictures, pic: Picture, want: Want = "full", place = at, asked = true) => why(await p.load(place, pic, want, asked).done);
const upload = (path: string, more: Partial<Picture> = {}): Picture => ({ key: path, at: "t:0", turn: "t", kind: "looked", name: "x", source: { from: "upload", path }, ...more });
interface Answer { name: string; level: Level; method: "GET" | "POST"; path: string; sent?: unknown; status?: number; body?: unknown; bytes?: [string, string] }
/** What the real handlers of 89bc66d1 said: real_pictures.py. */
const REAL = JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8")) as Answer[];
const real = (name: string): Answer => { const a = REAL.find((x) => x.name === name); assert.ok(a, name); return a; };
const tick = () => new Promise((r) => { setTimeout(r, 0); });

function demo() {
  const { world, galleries } = createGalleryDemo({ latencyMs: 0 });
  const chat = world.desktop(IDS.studio)["chats"].get(IDS.shortChat)!, turn = chat.turns.at(-1)!;
  const all = picturesOf(turn, chat.events.filter((e) => e.turn_id === turn.id)), named = (n: string) => { const p = all.find((x) => x.name === n); assert.ok(p, n); return p; };
  return { world, studio: galleries.get(IDS.studio)!, turn, all, named };
}
/** A link whose answers come when the test says. */
function held() {
  const asked: { path: string; max: number; nodeId: string; say: (b: LinkBytes) => void; fail: (code: string) => void }[] = [];
  const pictures = createPictures({ link: { bytes: (r) => new Promise((ok, bad) => { asked.push({ path: r.path, max: r.maxBytes, nodeId: r.nodeId, say: ok, fail: (code) => bad(Object.assign(new Error("https://secret.example.com"), { code })) }); }) } });
  return { asked, pictures };
}
const PNG: LinkBytes = { status: 200, contentType: "image/png", base64: samplePng(20, 10) };

test("a turn's pictures, in order, each at its row with its caption", () => {
  const { all, turn, named } = demo();
  assert.deepEqual(all.slice(0, 4).map((p) => [p.kind, p.at, p.name, p.caption, p.tool]), [
    ["sent", `${turn.id}:p`, "sketch.png", undefined, undefined], ["text", `${turn.id}:p`, "2026-12-25_08-00-00.png", undefined, undefined],
    ["looked", `${turn.id}:0`, "list-wide.png", "The list before", "Screenshot"], ["looked", `${turn.id}:0`, "list-tall.png", "The list before", "Screenshot"]]);
  assert.deepEqual(named("After"), { ...named("After"), kind: "shown", at: `${turn.id}:4`, caption: "Reading list, sorted: before and after", size: { width: 600, height: 400 } });
  assert.equal(new Set(all.map((p) => p.key)).size, all.length);
  // The result repeats the last text, code isn't a picture, and damaged fields are no crash.
  const said = "Look: ![a b](<x y.png>) `![no](c.png)`\n```\n![no](d.png)\n```";
  const odd = [{ type: "text", text: said }, { type: "result", result: said, cost: 0, elapsed: 1 }, { type: "tool_done", id: "?", images: "x.png" }, { type: "figure", images: [null, 3, "/u/t/1.png"], sizes: [["a"]] }, { type: "tool_done", images: ["/u/t/notes.csv"] }] as unknown as RunEvent[];
  assert.deepEqual(picturesOf({ id: "t", prompt: "", started: 1 }, odd).map((p) => [p.key, p.name, p.caption]), [["t:0#t0", "x y.png", "a b"], ["t:3#0", "1.png", undefined]]);
  assert.deepEqual(questionPictures([{ question: "Which?", header: "", options: [{ label: "Wide", preview: "![In the box](/u/t/q-1-a.png)" }, { label: "Tall" }] }], "t:9", "t").map((p) => [p.caption, p.source]),
    [["Wide: In the box", { from: "upload", path: "/u/t/q-1-a.png" }]]);
});

test("everything in the sample turn is shown, or says why not", async () => {
  const { world, all, studio } = demo(), pictures = createPictures({ link: world.link });
  pictures.allow(at, ALL);
  const got = Object.fromEntries(await Promise.all(all.map(async (p) => [`${p.name}${p.source.from === "text" ? ` ${p.at.split(":")[1]}` : ""}`, await get(pictures, p)])));
  assert.deepEqual(got, {
    "sketch.png": "ok", "2026-12-25_08-00-00.png p": "ok", "list-wide.png": "ok", "list-tall.png": "ok", "fake.png": "damaged", "bomb.png": "too_big", "heavy.png": "too_big", "page.png": "desktop",
    "gone.png": "gone", "logo.svg": "kind", "walk.webm": "clip", "there.png": "other_machine", Before: "ok", After: "ok", "2026-12-25_08-00-00.png 5": "ok", "badge.png 5": "web" });
  assert.ok(!studio.asked.some((p) => /svg|webm|node:|https/.test(p)), "what is refused here never leaves the phone");
  const png = (await pictures.load(at, all[2]!, "full").done) as Got & { ok: true };
  assert.deepEqual([png.width, png.height, png.uri.slice(0, 22)], [1080, 720, "data:image/png;base64,"]);
});

test("who may see what follows the desktop's two routes", async () => {
  assert.equal(accessOf({ may: "unknown", level: "admin" }), null);
  assert.equal(accessOf({ may: "drive", level: null }), null);
  assert.deepEqual(accessOf({ may: "drive", level: "run" }), { uploads: true, text: "level" });
  assert.deepEqual(accessOf({ may: "read", level: "work" }), { uploads: false, why: "level" });
  assert.deepEqual(accessOf({ may: "mirror", level: "admin" }), { uploads: false, why: "other_machine" });
  assert.deepEqual(accessOf({ may: "drive", level: "admin", experimental: false }), { uploads: true, text: "experimental" });
  // The desktop agrees when it is asked past the phone's own rule.
  for (const [level, mine, sent, text] of [["run", false, "gone", "level"], ["run", true, "ok", "level"], ["work", false, "gone", "level"], ["work", true, "ok", "level"], ["admin", false, "ok", "ok"]] as [Level, boolean, string, string][]) {
    const { world, all } = demo(), d = world.desktop(IDS.studio);
    d.setLevel(level);
    if (mine) d["chats"].get(IDS.shortChat)!.chat.origin = `node:${d.device!.id}`;
    const pictures = createPictures({ link: world.link });
    pictures.allow(at, ALL);
    assert.equal(await get(pictures, all[0]!), sent, `${level} ${mine} attachment`);
    assert.equal(await get(pictures, all[1]!), text, `${level} ${mine} in the text`);
  }
  const { world, all } = demo(), pictures = createPictures({ link: world.link });
  world.desktop(IDS.studio).experimental = false;
  pictures.allow(at, ALL);
  assert.equal(await get(pictures, all[1]!), "gone");
  const { answers } = JSON.parse(readFileSync(new URL("../answers.json", import.meta.url), "utf8")) as { answers: { name: string; path: string }[] };
  const { asked, pictures: other } = held();
  other.allow(at, ALL);
  void other.load(at, upload("/home/you/work/.bridge_uploads/00000000000000000000000000000003/1-plan.png"), "full");
  assert.equal(asked[0]!.path, answers.find((a) => a.name === "a picture read back")!.path, "the path the real desktop answered");
});

test("no address leads anywhere but to the desktop's two routes", () => {
  const text = (address: string): Picture => ({ ...upload(""), source: { from: "text", address } });
  for (const [p, want] of [
    [text("https://x.example.com/a.png"), "web"], [text("//x.example.com/a.png"), "web"], [text("file:///etc/a.png"), "elsewhere"], [text("data:image/png;base64,AAAA"), "elsewhere"], [text("content://x/a.png"), "elsewhere"],
    [text("/etc/a.png"), "elsewhere"], [text("~/a.png"), "elsewhere"], [text("../a.png"), "elsewhere"], [text("a/../../b.png"), "elsewhere"], [text("a\u0000.png"), "elsewhere"], [text("a.svg"), "kind"], [text("shots/a.png"), null],
    [text(" /home/you/work/other/a.png"), "elsewhere"], [text("\u0085../a.png"), "elsewhere"], [text("a.png\u00a0"), "elsewhere"],
    [{ ...upload("/up/t/a.png"), kind: "option" }, null], [{ ...upload("/up/another/a.png"), kind: "option" }, "elsewhere"],
    [upload("https://x.example.com/a.png"), "web"], [upload("up/a.png"), "elsewhere"], [upload("/up/../a.png"), "elsewhere"], [upload("node:1:/up/a.png"), "other_machine"], [upload("/up/a.heic"), "kind"],
    [upload("/up/a.png"), null], [upload("/up/a.png", { size: { width: 30000, height: 20 } }), "too_big"],
  ] as [Picture, string | null][]) assert.equal(blocked(p, ALL), want, JSON.stringify(p.source));
  assert.equal(blocked(upload("/up/a.png"), null), "unread");
  assert.deepEqual(textPictures("![](< /etc/a.png>) ![](< b.png >)", "", "").map((p) => blocked(p, ALL)), ["elsewhere", null]);
});

test("the size is known before anything is decoded", () => {
  assert.deepEqual(headOf(heads.png(40000, 3)), { mime: "image/png", width: 40000, height: 3 });
  assert.deepEqual(headOf(heads.gif(300, 200)), { mime: "image/gif", width: 300, height: 200, frames: 0 });
  assert.deepEqual(headOf(heads.webp(70000, 200)), { mime: "image/webp", width: 70000, height: 200 });
  assert.deepEqual(headOf(heads.jpeg(4000, 3000)), { mime: "image/jpeg", width: 4000, height: 3000 });
  assert.deepEqual(headOf(heads.jpeg(4000, 3000, 6)), { mime: "image/jpeg", width: 3000, height: 4000 }, "held on its side");
  for (const bad of ["", "=", "éééé", heads.png(5, 5).slice(0, 20), heads.png(0, 5), heads.jpeg(9, 9).slice(0, 24), toBase64([0xff, 0xd8, 0xff, 0xe1, 0, 0]), "PHN2Zz48L3N2Zz4="]) assert.equal(headOf(bad), null, bad);
  assert.equal(headOf(toBase64([0xff, 0xd8, ...Array.from({ length: 90000 }, () => 0xff)])), null);
  // A GIF's frames count, not only what its front says.
  assert.deepEqual(headOf(heads.gif(10, 10, [[0, 0, 10, 10], [5, 0, 10, 3]])), { mime: "image/gif", width: 15, height: 10, frames: 2 });
  assert.deepEqual(headOf(heads.gif(10, 10, [[0, 0, 60000, 60000]])), { mime: "image/gif", width: 60000, height: 60000, frames: 1 });
  assert.equal(headOf(heads.gif(10, 10, Array.from({ length: 5000 }, () => [0, 0, 1, 1])))!.frames, 1001);
  const slow = toBase64([...Buffer.from(heads.gif(10, 10), "base64").subarray(0, 19), ...Array.from({ length: 400_000 }, () => [0x21, 0xfe, 0]).flat()]);
  assert.equal(headOf(slow)!.frames, 1001, "nor may one keep the phone reading");
  // The sample is a real picture, or the emulator would show a hole.
  const raw = Buffer.from(samplePng(50, 40), "base64"), i = raw.indexOf("IDAT");
  assert.equal(inflateSync(raw.subarray(i + 4, i + 4 + raw.readUInt32BE(i - 4))).length, 26 * 40);
});

test("a late answer never shows after the access, the pairing or the chat has changed", async () => {
  for (const change of ["lower", "forget", "leave and return"] as const) {
    const { asked, pictures } = held(), p = upload("/up/t/a.png");
    pictures.allow(at, ALL);
    const first = pictures.load(at, p, "full");
    if (change === "lower") pictures.allow(at, { uploads: false, why: "level" });
    if (change === "forget") pictures.forget(IDS.studio);
    if (change === "leave and return") { pictures.allow(at, null); pictures.allow(at, ALL); }
    assert.equal(why(await first.done), "unread");
    asked[0]!.say(PNG);
    await tick();
    if (change === "leave and return") {
      const again = pictures.load(at, p, "full");
      assert.equal(asked.length, 2, "the old answer wasn't kept, so it is asked for anew");
      asked[1]!.say({ status: 404, body: null });
      assert.equal(why(await again.done), "gone");
    } else assert.equal(await get(pictures, p), change === "lower" ? "level" : "unread");
  }
});

test("one chat's picture is never another's, nor another desktop's", async () => {
  const { asked, pictures } = held(), p = upload("/up/t/a.png");
  const places = [at, { ...at, chatId: IDS.longChat }, { ...at, nodeId: IDS.laptop }];
  for (const x of places) pictures.allow(x, ALL);
  const got = places.map((x) => pictures.load(x, p, "full").done);
  // Two at a time, and the answers come the wrong way round.
  assert.equal(asked.length, 2);
  asked[1]!.say({ status: 404, body: null }); await tick();
  asked[2]!.fail("wrong_machine"); asked[0]!.say(PNG);
  assert.deepEqual((await Promise.all(got)).map(why), ["ok", "gone", "wrong_machine"]);
  assert.deepEqual(asked.map((a) => a.nodeId), [IDS.studio, IDS.studio, IDS.laptop]);
  pictures.allow({ ...at, nodeId: IDS.attic }, ALL);
  void pictures.load({ ...at, nodeId: IDS.attic }, p, "full");
  assert.equal(asked.length, 4, "nothing kept for one desktop answers for another");
});

test("a refusal shuts the chat, a removed phone keeps nothing, and neither asks again", async () => {
  const { asked, pictures } = held();
  pictures.allow(at, ALL);
  const kept = pictures.load(at, upload("/up/t/a.png"), "full"); asked[0]!.say(PNG); await kept.done;
  const no = pictures.load(at, upload("/up/t/b.png"), "full"), gate = pictures.gate(); asked[1]!.say({ status: 403, body: null }); await no.done; await tick();
  assert.ok(pictures.gate() > gate);
  assert.equal(await get(pictures, upload("/up/t/a.png")), "level");
  pictures.allow(at, null); pictures.allow(at, ALL);
  const out = pictures.load(at, upload("/up/t/a.png"), "full"); asked[2]!.say({ status: 401, body: { why: "unpaired" } }); await out.done; await tick();
  assert.equal(await get(pictures, upload("/up/t/a.png")), "removed");
  assert.equal(asked.length, 3);
  // Lowered to run, a chat this phone made still gives what was sent in it.
  const own = held(), text: Picture = { ...upload("t"), source: { from: "text", address: "a.png" } };
  own.pictures.allow(at, ALL);
  const shut = own.pictures.load(at, text, "full", true); own.asked[0]!.say({ status: 403, body: null });
  assert.equal(why(await shut.done), "level"); await tick();
  void own.pictures.load(at, upload("/up/t/a.png"), "full");
  assert.equal(own.asked.length, 2);
  // Paired again, it starts clean.
  pictures.forget(IDS.studio); pictures.allow(at, ALL);
  const back = pictures.load(at, upload("/up/t/a.png"), "full"); asked[3]!.say(PNG);
  assert.equal(why(await back.done), "ok");
});

test("a late refusal or unpaired answer touches only the chat and the pairing it was asked for", async () => {
  const text = (address: string): Picture => ({ ...upload(address), source: { from: "text", address } }), other = { ...at, chatId: IDS.longChat }, laptop = { ...at, nodeId: IDS.laptop };
  const refusals: [string, LinkBytes][] = [["403", { status: 403, body: null }], ["401", { status: 401, body: { why: "unpaired" } }]];
  for (const [name, late] of refusals) for (const p of [text("a.png"), upload("/up/t/a.png")]) for (const change of ["another chat", "the same chat again", "paired again"]) {
    const { asked, pictures } = held(), said = `${name} ${p.source.from} ${change}`;
    pictures.allow(at, ALL);
    const old = pictures.load(at, p, "full", true), next = change === "another chat" ? other : at;
    if (change === "paired again") pictures.forget(IDS.studio); else pictures.allow(at, null);
    pictures.allow(next, ALL);
    const has = pictures.load(next, upload("/up/n/kept.png"), "full"); asked[1]!.say(PNG); await has.done;
    const gate = pictures.gate();
    asked[0]!.say(late); await tick();
    assert.equal(why(await old.done), "unread", said);
    assert.equal(pictures.gate(), gate, `${said}: nothing is drawn anew`);
    assert.equal(await get(pictures, upload("/up/n/kept.png"), "full", next), "ok", `${said}: what was kept stays`);
    void pictures.load(next, text("b.png"), "full", true);
    assert.equal(asked.length, 3, `${said}: and it may still ask`);
  }
  // Not late: a refusal is that chat's alone, and an unpaired answer that desktop's.
  const { asked, pictures } = held();
  for (const x of [at, other, laptop]) pictures.allow(x, ALL);
  const a = pictures.load(at, text("a.png"), "full", true); asked[0]!.say({ status: 403, body: null });
  assert.equal(why(await a.done), "level"); await tick();
  const b = pictures.load(other, text("a.png"), "full", true); asked[1]!.say({ status: 401, body: { why: "unpaired" } });
  assert.equal(why(await b.done), "removed"); await tick();
  assert.equal(await get(pictures, upload("/up/t/a.png")), "removed");
  const c = pictures.load(laptop, upload("/up/t/a.png"), "full"); asked[2]!.say(PNG);
  assert.equal(why(await c.done), "ok");
});

test("a picture named in a text is read only when a person asks for that one, once", async () => {
  // Both are plain names, and only the desktop knows that they lead away. It sends them, and says nothing of it.
  for (const [n, whose] of [["a link to another project", "another project"], ["a link to an upload", "an upload of no chat of this one"]]) {
    const a = real(`in the text, ${n}`);
    assert.deepEqual([a.status, a.bytes], [200, ["image/png", whose]]);
  }
  const { asked, pictures } = held(), [link, next] = textPictures("![](across.png) ![](.mystical/images/a.png)", "t:0", "t") as [Picture, Picture], sent = upload("/up/t/a.png");
  pictures.allow(at, ALL);
  // The chat is opened, scrolled away and back; the gallery opens at one and goes round with Next.
  for (const want of ["thumb", "thumb", "full", "full"] as const) for (const p of [link, next]) assert.equal(await get(pictures, p, want, at, false), "ask");
  assert.equal(asked.length, 0);
  const own = pictures.load(at, sent, "thumb"); asked[0]!.say(PNG);
  assert.equal(why(await own.done), "ok", "what was sent with the chat still loads by itself");
  const one = pictures.load(at, link, "full", true);
  assert.equal(await get(pictures, link, "full", at, false), "ask", "nobody else gets it on that press");
  assert.match(asked[1]!.path, /path=across\.png$/);
  asked[1]!.say(PNG);
  assert.equal(why(await one.done), "ok");
  assert.equal(await get(pictures, link, "thumb", at, false), "ok", "already here");
  assert.equal(await get(pictures, next, "full", at, false), "ask", "one yes is for one picture");
  // Gone from memory, or the chat left and opened again: it may lead elsewhere by now.
  pictures.trim();
  assert.equal(await get(pictures, link, "full", at, false), "ask");
  pictures.allow(at, null); pictures.allow(at, ALL);
  assert.equal(await get(pictures, link, "full", at, false), "ask");
  assert.equal(asked.length, 2);
  // Why it can't be had at all comes first, and nobody is asked for a yes that leads nowhere.
  pictures.allow(at, { uploads: true, text: "level" });
  assert.equal(await get(pictures, link, "full", at, false), "level");
  assert.equal(await get(pictures, stagedPictures([{ id: "1", name: "a", mime: "image/png", read: () => samplePng(4, 4) }])[0]!, "thumb", at, false), "ok");
  const w = sayWhy("ask", "Studio", link);
  assert.ok(w.again && /another project or chat/.test(w.text) && /Nothing was fetched/.test(w.text));
});

test("the real desktop's answers: what only the phone refuses, and what a figure looks like", () => {
  const address = (a: Answer) => decodeURIComponent(/path=([^&]*)/.exec(a.path)![1]!), text = (s: string): Picture => ({ ...upload(s), source: { from: "text", address: s } });
  // At admin the desktop hands these out. The phone never asks.
  for (const n of ["up and out of the project", "a whole path to another project", "a whole path behind a blank"]) {
    const a = real(`in the text, ${n}`);
    assert.deepEqual([a.status, a.bytes?.[1], blocked(text(address(a)), ALL)], [200, "another project", "elsewhere"], n);
  }
  // A link inside the project it can't see: this one is the desktop's to stop, and it only stops at its work folder.
  assert.deepEqual([real("in the text, a link to another project").status, real("in the text, a link out of the work folder").status, blocked(text("across.png"), ALL)], [200, 404, null]);
  for (const n of ["up and out of the work folder", "a whole path outside", "not a picture", "another machine's mark", "an address on the internet", "asked of a chat in another project", "asked of another owner's chat", "Experimental off"]) assert.equal(real(`in the text, ${n}`).status, 404, n);
  for (const l of ["work", "run"]) assert.equal(real(`in the text, at ${l} in this phone's chat`).status, 403);
  assert.deepEqual(accessOf({ may: "mirror", level: "admin" }), { uploads: false, why: "other_machine" }, "the desktop would read a third machine's chat in its own project of that name");
  assert.equal(real("in the text, of a third machine's chat").status, 200);
  assert.ok(real("in the text, asked of no chat, naming a project").status === 200, "why the phone never sends `project`");

  const e = real("the figure, read back with its chat").body as StoredEvent, live = (real("a turn that shows two pictures").body as { events: RunEvent[] }).events;
  const got = picturesOf({ id: e.turn_id, prompt: "", started: 1 }, [e]);
  assert.deepEqual(got.map((p) => [p.kind, p.name, p.caption, p.size, blocked(p, { uploads: true, text: "level" })]),
    ["Before", "After"].map((n) => ["shown", n, "Before and after", { width: 20, height: 10 }, null]));
  assert.deepEqual(picturesOf({ id: e.turn_id, prompt: "", started: 1 }, live).map((p) => p.source), got.map((p) => p.source), "the same while it runs");
  const { asked, pictures } = held();
  pictures.allow(at, ALL);
  void pictures.load(at, got[0]!, "full"); void pictures.load(at, text("shots/a.png"), "full", true);
  assert.equal(asked[0]!.path, real("shown").path);
  assert.match(real("in the text").path, /^\/node\/api\/chat-images\/file\?session=[0-9a-f]+&path=shots%2Fa\.png$/);
  assert.equal(asked[1]!.path.replace(IDS.shortChat, "X"), real("in the text").path.replace(/session=[0-9a-f]+/, "session=X"));
  assert.deepEqual(REAL.filter((a) => a.name.startsWith("shown")).map((a) => [a.name.slice(5), a.status]), [["", 200], [" in the owner's chat, at run", 404], [" in the owner's chat, at work", 404], [" in the owner's chat, at admin", 200],
    [", its place in the project instead", 404], [", up and out of the uploads", 404], [", another turn's by way of this one's folder", 404], [", a link to another chat's upload, at run", 404], [", a link to another chat's upload, at admin", 200], [", a link into a project", 404], [", under no turn", 404], [", another machine's mark", 404]]);
});

test("small ones are bounded, wait their turn, and are let go when scrolled away", async () => {
  const { asked, pictures } = held();
  pictures.allow(at, ALL);
  const all = Array.from({ length: 6 }, (_, i) => pictures.load(at, upload(`/up/t/${i}.png`), "thumb"));
  assert.equal(asked.length, 2);
  assert.ok(asked[0]!.max < 2 * 1024 * 1024);
  for (const i of [2, 3, 4]) all[i]!.drop();
  void pictures.load(at, upload("/up/t/open.png"), "full");
  asked[0]!.say({ status: 413, body: null }); await tick();
  assert.match(asked[2]!.path, /open\.png$/, "what is open goes first");
  assert.equal(why(await all[0]!.done), "tap");
  asked[1]!.fail("not_sent"); await tick();
  assert.equal(why(await all[1]!.done), "offline");
  assert.match(asked[3]!.path, /5\.png$/);
  asked[2]!.say(PNG); asked[3]!.say(PNG); await tick();
  assert.equal(asked.length, 4, "the three that were let go were never asked for");
  assert.equal(await get(pictures, upload("/up/t/big.png", { size: { width: 4000, height: 3000 } }), "thumb"), "tap");
  assert.equal(await get(pictures, upload("/up/t/5.png")), "ok", "kept: open it and it is there");
  pictures.trim();
  void pictures.load(at, upload("/up/t/5.png"), "full");
  assert.equal(asked.length, 5);
});

test("offline, another machine, and a link without bytes", async () => {
  const { world, all } = demo(), pictures = createPictures({ link: world.link });
  pictures.allow(at, ALL);
  world.down.add("lan"); world.down.add("tailscale");
  assert.equal(await get(pictures, all[0]!), "offline");
  world.down.clear();
  assert.equal(await get(pictures, all[0]!), "ok", "Try again");
  pictures.trim();
  world.impostors.add(IDS.studio);
  assert.equal(await get(pictures, all[0]!), "wrong_machine");
  world.impostors.clear();
  world.desktop(IDS.studio).removeDevice();
  assert.equal(await get(pictures, all[0]!), "removed");
  world.pairNow(IDS.studio, DEMO_PAIRING.studio.grant);
  const bare = createPictures({ link: {} });
  bare.allow(at, ALL);
  assert.equal(await get(bare, all[0]!), "app");
});

test("staged pictures open from this phone in both sending modes", async () => {
  const { asked, pictures } = held();
  let mine: string | null = samplePng(30, 20);
  const read = () => mine, files = [{ id: "f1", name: "IMG.png", mime: "image/png", read }, { id: "f2", name: "a.csv", mime: "text/csv", read }, { id: "f3", name: "x.png", mime: "image/png", read: () => heads.png(9000, 9000) }];
  const tray = stagedPictures(files);
  const local = (b64: string) => stagedPictures([{ id: "x", name: "x", mime: "image/png", read: () => b64 }])[0]!;
  for (const want of ["thumb", "full"] as const) {
    assert.equal(await get(pictures, local(heads.gif(10, 10, [[0, 0, 60000, 60000]])), want), "too_big");
    assert.equal(await get(pictures, local(heads.gif(10, 10, Array.from({ length: 2000 }, () => [0, 0, 1, 1]))), want), "too_big");
    assert.equal(await get(pictures, local("A".repeat(14 * 1024 * 1024)), want), "too_big");
    assert.equal(await get(pictures, local("bm90IGEgcGljdHVyZQ=="), want), "damaged");
  }
  assert.equal(await get(pictures, local(heads.png(4000, 3000)), "thumb"), "tap", "its small copy may be drawn");
  assert.deepEqual(tray.map((p) => p.name), ["IMG.png", "x.png"]);
  assert.equal(await get(pictures, tray[0]!), "ok", "before the desktop has said anything");
  assert.equal(await get(pictures, tray[1]!), "too_big");
  const draft = withLocal(textPictures("See ![image](.mystical/images/a.png) and ![image](.mystical/images/b.png)", "draft", ""), (a) => (a.endsWith("a.png") ? files[0] : null));
  assert.deepEqual(draft.map((p) => p.source.from), ["phone", "text"]);
  assert.equal(await get(pictures, draft[0]!), "ok");
  mine = null;
  assert.equal(await get(pictures, draft[0]!), "gone");
  assert.equal(asked.length, 0);
});

/** A request link whose answers come when the test says. */
function heldPastes() {
  const asked: { req: Parameters<NodeLink["request"]>[0]; say: (r: LinkResponse) => void; fail: (code?: string) => void }[] = [];
  const pastes = createPastes({ link: { request: (req) => new Promise((ok, bad) => { asked.push({ req, say: ok, fail: (code) => bad(Object.assign(new Error("https://secret.example.com"), { code })) }); }) } });
  return { asked, pastes };
}
const pasted = (base64: string | null, id = "p1") => ({ id, name: "Pasted.png", mime: "image/png", read: () => base64 });
const saved = (path: string): LinkResponse => ({ status: 200, body: { path, markdown: `![image](${path})` } });

test("which way Send images goes is the desktop's word or nobody's", async () => {
  const { asked, pastes } = heldPastes();
  for (const [name, want] of [["the mode", { mode: "attachment" }], ["the mode, in the text", { mode: "inline" }], ["the mode at run", { mode: null, why: "level" }], ["the mode at work", { mode: null, why: "level" }], ["the mode, Experimental off", { mode: "attachment" }]] as const) {
    const a = real(name), got = pastes.mode(IDS.studio), q = asked.at(-1)!;
    assert.deepEqual([q.req.method, q.req.path], [a.method, a.path]);
    q.say({ status: a.status!, body: a.body });
    assert.deepEqual(await got, want, name);
  }
  // The whole of what comes back: two settings, or a sentence.
  for (const a of REAL.filter((x) => x.path === "/node/api/chat-images")) assert.deepEqual(Object.keys(a.body as object), a.status === 200 ? ["mode", "shown"] : ["error"], a.name);
  for (const w of ["level", "offline", "declined", "refused"] as const) assert.ok(sayMode(w, "Studio").includes("Studio"));
  assert.ok(asked.every((x) => x.req.path === "/node/api/chat-images" && x.req.method === "GET"), "and nothing else is read for it");
  const off = pastes.mode(IDS.studio); asked.at(-1)!.fail("no_reply");
  assert.deepEqual(await off, { mode: null, why: "offline" });
  assert.equal(real("pasted after the owner chose attachments").status, 200, "so an upload that worked doesn't say the mode");
});

test("a picture pasted into the text goes to the chat it was pasted in, once, and opens in the gallery meanwhile", async () => {
  const { asked, pastes } = heldPastes(), a = samplePng(20, 10), b = samplePng(20, 10, 2);
  const { asked: fetched, pictures } = held();
  assert.equal(await get(pictures, stagedPictures([pasted(a)])[0]!), "ok", "before a byte has left");
  const here = { ...at }, one = pastes.inline(here, pasted(a)), two = pastes.inline(here, pasted(b, "p2")), far = pastes.inline({ ...at, chatId: IDS.longChat }, pasted(a, "p3"));
  here.chatId = "somewhere else"; // the person has moved on
  await tick();
  assert.deepEqual(asked.map((x) => (x.req.body as { session_id: string }).session_id), [IDS.shortChat, IDS.longChat], "one at a time in each chat");
  const body = asked[0]!.req.body as { name: string; data: string };
  assert.deepEqual([asked[0]!.req.method, asked[0]!.req.path, Object.keys(body).sort()], [real("pasted under a name").method, real("pasted under a name").path, Object.keys(real("pasted under a name").sent as object).sort()]);
  assert.match(body.name, /^phone-[0-9a-f]{16}\.png$/);
  assert.equal(body.data, `data:image/png;base64,${a}`);
  asked[1]!.say(saved(".mystical/images/far.png")); asked[0]!.say(saved(".mystical/images/one.png")); await tick();
  asked[2]!.say(saved(".mystical/images/two.png"));
  assert.deepEqual((await Promise.all([one, two, far])).map((x) => [x.at.chatId, x.ok && x.address]), [[IDS.shortChat, ".mystical/images/one.png"], [IDS.shortChat, ".mystical/images/two.png"], [IDS.longChat, ".mystical/images/far.png"]]);
  // Written, and later sent: still the copy on this phone, also where the desktop gives none back.
  const draft = withLocal(textPictures("Like ![image](.mystical/images/one.png)", "draft", ""), (x) => pastes.find(at, x));
  assert.equal(await get(pictures, draft[0]!), "ok");
  assert.equal(pastes.find({ ...at, chatId: IDS.longChat }, ".mystical/images/one.png"), null);
  assert.equal(fetched.length, 0);
  pastes.forget(IDS.studio);
  assert.equal(await get(pictures, draft[0]!), "gone");
});

test("a paste that fails says what happened, and becomes no attachment", async () => {
  for (const [name, want] of [["pasted into the owner's chat, at run", "level"], ["pasted into a third machine's chat", "level"], ["pasted into no chat yet", "level"], ["pasted, too large", "declined"], ["pasted, Experimental off", "experimental"]] as const) {
    const { asked, pastes } = heldPastes(), got = pastes.inline(at, pasted(samplePng(20, 10)));
    await tick(); asked[0]!.say({ status: real(name).status!, body: real(name).body });
    assert.deepEqual(await got, { at, ok: false, why: want }, name);
  }
  for (const [code, want] of [["not_sent", "offline"], ["no_reply", "unsure"], [undefined, "unsure"], ["wrong_machine", "wrong_machine"]] as const) {
    const { asked, pastes } = heldPastes(), p = pasted(samplePng(20, 10)), first = pastes.inline(at, p);
    await tick(); asked[0]!.fail(code);
    assert.equal(((x) => !x.ok && x.why)(await first), want);
    await tick();
    assert.equal(asked.length, 1, "nothing goes twice by itself");
    void pastes.inline(at, p); await tick();
    assert.deepEqual(asked[1]!.req.body, asked[0]!.req.body, "and by hand it is the very same, which the desktop answers with the same file");
  }
  assert.deepEqual(real("pasted under a name").body, real("pasted under the same name again").body);
  assert.notDeepEqual(real("pasted under a name").body, real("other bytes under that name").body);
  for (const ext of ["jpg", "gif", "webp"]) assert.equal((real(`pasted under a name, ${ext}`).body as { path: string }).path, `.mystical/images/phone-1.${ext}`);
  const { asked, pastes } = heldPastes();
  assert.deepEqual((await Promise.all([null, "PHN2Zz48L3N2Zz4=", "A".repeat(14 * 1024 * 1024)].map((x) => pastes.inline(at, pasted(x))))).map((x) => !x.ok && x.why), ["gone", "kind", "too_big"]);
  assert.equal(asked.length, 0);
  // Unpaired and paired again while one is under way and one waits.
  const old = pastes.inline(at, pasted(samplePng(20, 10))), waits = pastes.inline(at, pasted(samplePng(9, 9)));
  await tick(); pastes.forget(IDS.studio);
  const now = pastes.inline(at, pasted(samplePng(5, 5))); await tick();
  assert.equal(asked.length, 2, "the new one doesn't wait for the old pairing's");
  asked[0]!.say(saved(".mystical/images/old.png")); asked[1]!.say(saved(".mystical/images/new.png"));
  assert.deepEqual((await Promise.all([old, waits, now])).map((x) => (x.ok ? "ok" : x.why)), ["forgotten", "forgotten", "ok"]);
  assert.equal(pastes.find(at, ".mystical/images/old.png"), null);
  assert.equal(asked.length, 2);
});

test("the mock desktop takes pastes as the real one does", async () => {
  const { world, galleries } = createGalleryDemo({ latencyMs: 0 }), d = world.desktop(IDS.studio), g = galleries.get(IDS.studio)!, pastes = createPastes({ link: world.link }), pictures = createPictures({ link: world.link });
  assert.deepEqual(await pastes.mode(IDS.studio), { mode: "attachment" });
  g.mode = "inline";
  assert.deepEqual(await pastes.mode(IDS.studio), { mode: "inline" });
  const p = pasted(samplePng(20, 10)), one = await pastes.inline(at, p), again = await pastes.inline(at, p);
  assert.deepEqual(one, again);
  pictures.allow(at, ALL);
  assert.equal(await get(pictures, textPictures(one.ok ? one.markdown : "", "x", "x")[0]!), "ok", "and gives it back at admin");
  d.setLevel("run");
  assert.deepEqual(await pastes.mode(IDS.studio), { mode: null, why: "level" });
  assert.deepEqual(await pastes.inline(at, p), { at, ok: false, why: "level" });
  d["chats"].get(IDS.shortChat)!.chat.origin = `node:${d.device!.id}`;
  assert.equal((await pastes.inline(at, p)).ok, true);
  d.experimental = false;
  assert.deepEqual(await pastes.inline(at, p), { at, ok: false, why: "experimental" });
});

test("what a tool brought back since the chat was opened is new until it is looked at", async () => {
  const { world, studio, all } = demo(), pictures = createPictures({ link: world.link }), chat = world.desktop(IDS.studio)["chats"].get(IDS.shortChat)!;
  assert.equal(pictures.nextNew(at, all, 0), -1);
  pictures.opened(at, Math.max(...chat.events.map((e) => e.at)));
  studio.another(IDS.shortChat); studio.another(IDS.shortChat);
  const now = chat.turns.flatMap((t) => picturesOf(t, chat.events.filter((e) => e.turn_id === t.id))), n = now.length;
  pictures.opened(at, 9e9); // a later read doesn't move the line
  assert.equal(pictures.nextNew(at, now, 0), n - 2);
  const gate = pictures.gate();
  pictures.seen(at, now[n - 2]!);
  assert.equal(pictures.gate(), gate, "looking at one doesn't fetch the others anew");
  assert.equal(pictures.nextNew(at, now, n - 2), n - 1);
  assert.equal(pictures.isNew(at, all[0]!), false, "what you sent isn't news");
  pictures.forget(IDS.studio);
  assert.equal(pictures.nextNew(at, now, 0), -1);
});

test("two fingers hold the point between them, one drags, a swipe turns the page", () => {
  const g: Stage = { w: 400, h: 600, iw: 400, ih: 300 };
  assert.equal(fitScale(400, 600, 200, 100), 1, "never blown up by itself");
  let t = touch(FIT, [{ x: 0, y: 0 }]);
  t = moveTouch(t, [{ x: 0, y: 0 }, { x: 100, y: 0 }], g);
  t = moveTouch(t, [{ x: -50, y: 0 }, { x: 150, y: 0 }], g);
  assert.deepEqual(t.view, { s: 2, x: -50, y: 0 });
  assert.equal((50 - t.view.x) / t.view.s, 50, "the middle of the pinch stayed put");
  t = moveTouch(t, [{ x: 150, y: 0 }], g);
  assert.deepEqual(t.view, { s: 2, x: -50, y: 0 }, "a lifted finger doesn't make it jump");
  t = moveTouch(t, [{ x: -900, y: -900 }], g);
  assert.deepEqual(t.view, { s: 2, x: -200, y: 0 }, "and it can't be dragged out of sight");
  assert.equal(endTouch(t, g, -3), null);
  const swipe = (dx: number, speed = 0) => endTouch(moveTouch(touch(FIT, [{ x: 0, y: 0 }]), [{ x: dx, y: 4 }], g), g, speed);
  assert.deepEqual([swipe(-150), swipe(150), swipe(-60), swipe(-60, -1), swipe(-60, 1), swipe(3)], [1, -1, null, 1, null, "tap"]);
  assert.deepEqual(toggleAt(toggleAt(FIT, { x: 100, y: 0 }, g), { x: 0, y: 0 }, g), FIT);
  assert.deepEqual(nudge({ s: 1.2, x: 9, y: 0 }, { zoom: 0.1 }, g), FIT);
  assert.equal(nudge(FIT, { zoom: 99 }, g).s, 8);
  assert.deepEqual(clampPan({ s: 1, x: 40, y: 40 }, g), FIT);
});

test("words name the desktop and hold no path", () => {
  for (const w of ["kind", "too_big", "gone", "level", "experimental", "refused", "removed", "declined", "offline", "unsure", "forgotten", "wrong_machine", "not_paired", "address"] as const) assert.ok(sayPaste(w, "Studio").text.length > 10, w);
  for (const w of ["unread", "level", "other_machine", "experimental", "app", "web", "elsewhere", "clip", "kind", "ask", "tap", "too_big", "damaged", "gone", "removed", "offline", "wrong_machine", "not_paired", "address", "refused", "desktop"] as const) {
    const { text } = sayWhy(w, "Studio", upload("/home/you/secret.png"));
    assert.ok(text.length > 10 && !text.includes("/home"), w);
  }
});
