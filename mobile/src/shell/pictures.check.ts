/* node --import ./shared/themes/extless.mjs --test mobile/src/shell/pictures.check.ts
   Pictures over the app's own link, in its order: what is read by itself and what waits for a press, a pasted one in
   either mode, and what is left once a desktop turned the phone away. Invented bytes, and no clipboard but a pretend one. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addGallery } from "../../../contract/gallery/mock.ts";
import { heads, samplePng } from "../../../contract/gallery/samples.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import { addProjects, demoProjects } from "../../../contract/projects/mock.ts";
import { draw, feedbackGate } from "../../../shared/designBoards/index.ts";
import { accessOf, createPictures, headOf, stagedPictures, textPictures, type Picture } from "../../../shared/gallery/index.ts";
import { createMystical, withholdReceived } from "../../../shared/node/index.ts";
import { createAppearanceBook } from "../../../shared/projectAppearance/index.ts";
import { pinWorktrees } from "../../../shared/projects/index.ts";
import { createSessions, spansOf, type ChatSession } from "../../../shared/sessions/index.ts";
import { createPictureClipboard } from "../../modules/picture-paste/src/adapter.ts";
import { createPhoneControls } from "../controls/phone.ts";
import { createDesktops } from "../data/desktops.ts";
import { createOwnClipboard } from "../dev/ownClipboard.ts";
import { quietLink, ruleless } from "../data/quiet.ts";
import { picturesByRow } from "../sessions/pictureRows.ts";
import { createPasteDesk, holdsSend, putAt } from "./paste.ts";

const S = IDS.studio, L = IDS.laptop, C = IDS.shortChat, HERE = { nodeId: S, chatId: C }, PNG = samplePng(40, 30);
const memory = () => { const had = new Map<string, string>(); return { async getItem(k: string) { return had.get(k) ?? null; }, async setItem(k: string, v: string) { had.set(k, v); }, async removeItem(k: string) { had.delete(k); }, async getAllKeys() { return [...had.keys()]; } }; };
const until = async (f: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => { setTimeout(r, 1); }); } assert.fail(what); };

function setup() {
  const specs = demoDesktops(), laptop = specs.find((d) => d.id === L)!;
  // One chat id on two desktops, as after a copied state folder.
  laptop.chats.push({ ...laptop.chats[0]!, chat: { ...laptop.chats[0]!.chat, id: C, title: "Laptop's own" } });
  const world = createMockWorld(specs, { latencyMs: 0 });
  for (const name of ["studio", "laptop"] as const) { const { grant, code } = DEMO_PAIRING[name]; world.desktop(IDS[name]).openCode(grant, code, true); world.pairNow(IDS[name], grant); }
  world.desktop(L).setLevel("admin");
  for (const id of [S, L]) world.desktop(id).experimental = true;
  addProjects(world, demoProjects());
  const galleries = addGallery(world), studio = galleries.get(S)!, storage = memory();
  const placed = withholdReceived(feedbackGate(quietLink(world.link)).link), pins = pinWorktrees(placed, storage), link = ruleless(createAppearanceBook(pins.link).link);
  const controls = createPhoneControls({ app: createMystical({ link, pairing: world.pairing }), queueTarget: () => ({ state: "exact" }), lists: placed.rows }), { app, trays } = controls, sessions = createSessions({ app, storage });
  const clip = { now: PNG as string | null, reads: 0, hold: null as Promise<void> | null };
  const desk = createPasteDesk({ link, trays, clipboard: { async picture() { clip.reads++; await clip.hold; const b = clip.now; return b === null ? null : { name: "pasted.png", mime: "image/png", read: () => b }; } } });
  const pictures = createPictures({ link });
  const open = async (nodeId = S, chatId: string = C) => { const s = await sessions.session(nodeId, chatId); await until(() => s.getSnapshot().link === "online", "opens"); return s; };
  const ups = () => world.traffic.filter((r) => r.path.endsWith("chat-images/upload")).map((r) => r.nodeId), sent = () => world.traffic.filter((r) => /api\/(run|send)$|\/steer$|enqueue$/.test(r.path)).length;
  const step = (at = HERE) => desk.of(at.nodeId, at.chatId).get()?.step ?? null;
  return { world, studio, app, link, trays, sessions, clip, desk, pictures, open, ups, sent, step, storage };
}
const project = (s: ChatSession) => s.getSnapshot().project!;

test("every picture of an open chat stands under a row, and none that a text names is asked for by itself", async () => {
  const k = setup(), s = await k.open(), { rows, pictures, access, desktop } = s.getSnapshot(), by = picturesByRow(rows, pictures);
  assert.ok(pictures.length > 12);
  assert.equal([...by.values()].flat().length, pictures.length, "none is left out");
  const kind = (name: string) => rows.find((r) => by.get(r.key)?.some((p) => p.name === name))?.k;
  assert.deepEqual(["sketch.png", "list-wide.png", "After", "badge.png"].map(kind), ["prompt", "work", "event", "text"]);
  const figure = rows.find((r) => r.k === "event" && r.row.kind === "figure")!;
  assert.deepEqual(by.get(figure.key)!.map((p) => p.name), ["Before", "After"]);
  // Drawn, scrolled to, opened and paged to with Next: each is `load` without a press.
  k.pictures.allow(HERE, accessOf({ may: access as "drive", level: desktop!.rights.level }));
  const load = async (p: Picture, asked?: boolean) => { const g = await k.pictures.load(HERE, p, "full", asked).done; return g.ok ? "ok" : g.why; };
  const named = pictures.filter((p) => p.source.from === "text"), before = k.studio.asked.length;
  assert.deepEqual(await Promise.all(named.map((p) => load(p))), named.map((p) => (p.name === "badge.png" ? "web" : "ask")));
  assert.equal(k.studio.asked.length, before);
  assert.equal(await load(named[0]!, true), "ok");
  assert.equal(k.studio.asked.length, before + 1, "one press, one read");
  assert.ok(!k.world.traffic.some((r) => /example\.com/.test(r.path)));
  // The same objects while nothing changed, so that no row is drawn again for it.
  assert.equal(picturesByRow(rows, pictures, by).get(figure.key), by.get(figure.key));
  k.studio.another(C);
  await s.open();
  const later = s.getSnapshot(), again = picturesByRow(later.rows, later.pictures, by);
  assert.equal(again.get(figure.key), by.get(figure.key));
  assert.ok(later.pictures.length > pictures.length);
  await s.close();
});

test("a message of files only has a row, and a linked badge is no link to its picture", async () => {
  const k = setup();
  k.studio.turn(C, "", () => [{ type: "result", result: "Got it.", cost: 0, elapsed: 1 }], (f) => [k.studio.png(`${f}/1-only.png`, 30, 20, 3)]);
  const s = await k.open(), { rows, pictures } = s.getSnapshot(), row = rows.findLast((r) => r.k === "prompt")!;
  assert.ok(row.k === "prompt" && row.text === "" && row.files === 1);
  assert.deepEqual(picturesByRow(rows, pictures).get(row.key)!.map((p) => p.name), ["only.png"]);
  assert.ok(spansOf("[![ci](https://a.example/b.png)](https://a.example/) ![x](https://a.example/c.png) [doc](https://a.example/d)").every((x) => x.t === "text" || (x.t === "link" && x.url === "https://a.example/d")));
  await s.close();
});

test("in the text: the picture goes to its own chat's message at the caret, and Send waits until it is there", async () => {
  const k = setup(), s = await k.open(), other = await k.open(L);
  k.studio.mode = "inline";
  s.setDraft("Look here and there");
  await k.desk.start(HERE, project(s), "Studio");
  assert.equal(k.step(), "landed");
  assert.ok(k.desk.waits(S, C).get() && !k.desk.waits(L, C).get());
  // The same id on the other desktop, open by now, gets nothing.
  assert.equal(k.desk.land(other, null), null);
  assert.equal(other.getSnapshot().draft.text, "");
  const to = k.desk.land(s, { start: 9, end: 9 }), { text } = s.getSnapshot().draft;
  assert.match(text, /^Look here !\[image\]\(\.mystical\/images\/phone-[0-9a-f]{16}\.png\) and there$/);
  assert.equal(text.slice(to!), " and there");
  assert.deepEqual([k.step(), k.desk.waits(S, C).get(), k.ups(), k.sent(), k.clip.reads], [null, false, [S], 0, 1]);
  // This phone's own copy opens without asking; the other desktop's chat of that id has none.
  const drafted = textPictures(text, "draft", "");
  const [own] = k.desk.local(HERE, drafted), asked = k.studio.asked.length;
  k.pictures.allow(HERE, { uploads: true, text: "level" });
  assert.equal((await k.pictures.load(HERE, own!, "full").done).ok, true);
  assert.equal(k.studio.asked.length, asked);
  assert.equal(k.desk.local({ nodeId: L, chatId: C }, drafted), drafted);
  await s.close(); await other.close();
});

test("a picture that lands late keeps every word typed or selected meanwhile, and stays out of the chat that is open by then", async () => {
  const k = setup(), s = await k.open(), other = await k.open(S, IDS.longChat);
  k.studio.mode = "inline";
  let free!: () => void;
  const wait = new Promise<void>((r) => { free = r; }), real = k.world.link.request.bind(k.world.link);
  const desk = createPasteDesk({ trays: k.trays, link: { request: async (r) => { const got = await real(r); if (r.path.endsWith("chat-images/upload")) await wait; return got; } }, clipboard: { async picture() { return { name: "a.png", mime: "image/png", read: () => PNG }; } } });
  s.setDraft("Old words"); other.setDraft("Another chat");
  const going = desk.start(HERE, project(s), "Studio");
  await until(() => desk.of(S, C).get()?.step === "saving", "saves");
  s.setDraft("New words, keep these please");
  free(); await going;
  assert.equal(desk.land(other, { start: 0, end: 7 }), null);
  assert.equal(other.getSnapshot().draft.text, "Another chat");
  // "keep these" is selected, and dragged from its end to its start.
  const to = desk.land(s, { start: 21, end: 11 }), { text } = s.getSnapshot().draft;
  assert.match(text, /^New words, keep these !\[image\]\([^)]+\) please$/);
  assert.equal(text.slice(to!), " please");
  assert.equal(desk.land(s, { start: 0, end: 0 }), null, "once");
  await s.close(); await other.close();
});

test("attached: the picture is staged with the same bytes, a busy tray loses nothing, and no draft changes", async () => {
  const k = setup(), s = await k.open();
  s.setDraft("My words");
  await k.desk.start(HERE, project(s), "Studio");
  const files = () => k.trays.of(S, C).get().files;
  assert.deepEqual([k.step(), files().map((f) => [f.name, f.base64 === PNG]), s.getSnapshot().draft.text, k.ups()], [null, [["pasted.png", true]], "My words", []]);
  const [staged] = stagedPictures(files().map((f) => ({ ...f, read: () => k.trays.of(S, C).get().files.find((x) => x.id === f.id)?.base64 ?? null })));
  assert.equal((await k.pictures.load(HERE, staged!, "full").done).ok, true);
  let done!: () => void;
  const reading = k.trays.add(S, C, [{ name: "slow.txt", mime: "text/plain", size: 2, read: () => new Promise((r) => { done = () => r("aGk="); }) }]);
  await k.desk.start(HERE, project(s), "Studio");
  assert.deepEqual([k.step(), k.desk.of(S, C).get()?.attach, k.desk.waits(S, C).get()], ["failed", true, false]);
  done(); await reading;
  await k.desk.attach(HERE);
  assert.deepEqual([k.step(), files().length], [null, 3]);
  k.trays.remove(S, C, files()[0]!.id);
  assert.deepEqual(await k.pictures.load(HERE, staged!, "full").done, { ok: false, why: "gone" });
  await s.close();
});

test("a mode the desktop doesn't tell is the person's to decide, before anything is staged", async () => {
  const k = setup();
  k.world.desktop(S)["chats"].get(C)!.chat.origin = `node:${k.world.desktop(S).device!.id}`;
  k.world.desktop(S).setLevel("work");
  const s = await k.open(), staged = () => k.trays.of(S, C).get().files.length;
  await k.desk.start(HERE, project(s), "Studio");
  assert.deepEqual([k.step(), k.desk.of(S, C).get()?.attach, staged(), k.ups()], ["choose", true, 0, []]);
  k.desk.leave(HERE);
  await k.desk.attach(HERE);
  assert.deepEqual([k.step(), staged()], [null, 0], "left out is left out");
  await k.desk.start(HERE, project(s), "Studio");
  await Promise.all([k.desk.attach(HERE), k.desk.attach(HERE)]);
  assert.deepEqual([k.step(), staged()], [null, 1]);
  k.clip.now = null;
  await k.desk.start(HERE, project(s), "Studio");
  assert.match(k.desk.of(S, C).get()!.say, /no picture/);
  await s.close();
});

test("a lost reply is tried again on a press only, and words in doubt, a sent message or a moved chat take nothing in", async () => {
  const k = setup(), s = await k.open();
  k.studio.mode = "inline";
  k.world.lose("reply", (r) => r.path.endsWith("chat-images/upload"));
  await k.desk.start(HERE, project(s), "Studio");
  assert.deepEqual([k.step(), k.ups().length], ["failed", 1]);
  k.desk.again(HERE);
  await until(() => k.step() === "landed", "again");
  assert.equal(k.ups().length, 2);
  const now = s.getSnapshot(), as = (part: object) => ({ nodeId: S, chatId: C, setDraft: () => assert.fail("put in"), getSnapshot: () => ({ ...now, ...part }) as typeof now });
  for (const part of [{ busy: "send" }, { access: "read" }, { received: "team" }, { held: { reason: "", suggestedTitle: "" } }, { draft: { ...now.draft, unsure: { at: 1, known: [] } } }]) assert.equal(k.desk.land(as(part), null), null, JSON.stringify(part));
  assert.equal(k.step(), "landed", "it waits");
  assert.equal(k.desk.land(as({ project: "/other" }), null), null);
  assert.equal(k.step(), "failed");
  assert.equal(s.getSnapshot().draft.text, "");
  await s.close();
});

test("an ended pairing or access drops what is on its way: the clipboard's answer, the mode's and the upload's", async () => {
  for (const at of ["clipboard", "chat-images", "chat-images/upload"]) {
    const k = setup(), s = await k.open();
    k.studio.mode = "inline";
    let free!: () => void;
    const wait = new Promise<void>((r) => { free = r; });
    if (at === "clipboard") k.clip.hold = wait;
    const real = k.world.link.request.bind(k.world.link), slow = createPasteDesk({ trays: k.trays, link: { request: async (r) => { const got = await real(r); if (r.path.endsWith(at)) await wait; return got; } }, clipboard: { async picture() { await k.clip.hold; return { name: "a.png", mime: "image/png", read: () => PNG }; } } });
    const going = slow.start(HERE, project(s), "Studio");
    await new Promise((r) => { setTimeout(r, 10); });
    const { picture } = slow.of(S, C).get()!;
    slow.forget(S);
    assert.equal(slow.of(S, C).get(), null);
    free(); await going;
    assert.deepEqual([slow.of(S, C).get(), k.trays.of(S, C).get().files.length, s.getSnapshot().draft.text, picture?.read() ?? null], [null, 0, "", null], at);
    assert.equal(slow.land(s, null), null);
    await s.close();
  }
});

test("after a refusal or another machine at its address, silence gives nothing back; the desktop's own answer does", async () => {
  for (const how of ["impostor", "removed"] as const) {
    const k = setup(), d = createDesktops(k.app, k.storage, { link: k.link });
    await d.refresh();
    assert.equal(d.contact(S).problem, null);
    if (how === "impostor") k.world.impostors.add(S); else k.world.desktop(S).removeDevice();
    await d.refresh();
    const was = d.contact(S).problem?.kind;
    assert.equal(was, how === "impostor" ? "wrong_machine" : "refused");
    k.world.down.add("lan");
    await d.refresh();
    assert.equal(d.contact(S).problem?.kind, was, "silence is no yes");
    assert.equal(d.contact(L).problem, null, "the other desktop's stands");
    k.world.down.delete("lan");
    if (how === "impostor") { k.world.impostors.delete(S); await d.refresh(); assert.equal(d.contact(S).problem, null); }
  }
  // Silence alone was never a refusal.
  const k = setup(), d = createDesktops(k.app, k.storage, { link: k.link });
  await d.refresh(); k.world.down.add("lan"); await d.refresh();
  assert.equal(d.contact(S).problem?.kind, "unreachable");
});

test("a picture inside a board's page is drawn from its own bytes, still, and within one share for the page", () => {
  const screen = { width: 390, height: 800, dark: true }, img = (b64: string, mime = "png") => `<img src="data:image/${mime};base64,${b64}" alt="a">`;
  const kinds = (html: string) => { const got: string[] = [], walk = (x: ReturnType<typeof draw>["kids"]) => { for (const d of x) { if (d.k === "box") walk(d.kids); else got.push(d.k); } }; walk(draw(`<body>${html}</body>`, screen, { head: headOf }).kids); return got; };
  assert.deepEqual(kinds(img(PNG)), ["picture"]);
  assert.deepEqual(kinds(`<img src="https://a.example/b.png" alt="a"><img src="shots/a.png" alt="a">`), ["gap", "gap"]);
  assert.deepEqual(kinds(img(heads.png(30000, 30000))), ["gap"]);
  assert.deepEqual(kinds(img(heads.gif(10, 10, [[0, 0, 10, 10], [0, 0, 10, 10]]), "gif")), ["gap"], "one that moves");
  assert.deepEqual(kinds(img(heads.png(4000, 3000)).repeat(4)), ["picture", "picture", "gap", "gap"]);
});

test("the caret: words stay apart, a selection is replaced, and an emoji isn't cut", () => {
  assert.deepEqual(putAt("", null, "P"), { text: "P", caret: 1 });
  assert.deepEqual(putAt("ab cd", { start: 3, end: 5 }, "P"), { text: "ab P", caret: 4 });
  assert.deepEqual(putAt("a\u{1f600}b", { start: 2, end: 2 }, "P").text, "a P \u{1f600}b");
  assert.deepEqual(putAt("ab", { start: 90, end: 99 }, "P").text, "ab P");
  assert.deepEqual([holdsSend(null), holdsSend({ id: "", picture: null, step: "failed", say: "" }), holdsSend({ id: "", picture: null, step: "choose", say: "" })], [false, false, true]);
});

test("the app drops pictures and pastes with each pairing and each refusal, and hands no address in a text to a drawing", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8"), app = read("./App.tsx");
  assert.match(app, /boards\.saw\(id, null\); pictures\.forget\(id\); pasting\.forget\(id\);/);
  assert.match(app, /const fresh = [\s\S]{0,140}pictures\.forget\(id\);\s+pasting\.forget\(id\);/);
  assert.match(app, /<WithPictures pictures=\{pictures\} desktops=\{desktops\} at=\{at\} desktop=\{[^}]*\} lets=\{lets\(at\.ref\.machine\)\}>/);
  assert.match(app, /createPictures\(\{ link \}\), pasting = createPasteDesk\(\{ link,/);
  for (const f of ["../gallery/Pictures.tsx", "../gallery/Viewer.tsx", "./Pictures.tsx", "../sessions/rows.tsx", "../sessions/Markdown.tsx"]) assert.doesNotMatch(read(f), /source\.address|<Image[^>]*address/, f);
  // Both ways to paste go through one function, and a release has the phone's own clipboard.
  assert.equal(app.match(/pasting\.start\(/g)?.length, 1);
  assert.match(app, /onPaste: \(now\) => paste\(now\)/);
  assert.match(app, /onPicture=\{\(from\) => paste\(now, from\)\}/);
  assert.match(read("../parts.ts"), /export const production: Parts = \{[^}]*clipboard: pictureClipboard/);
});

test("a Paste in the message box: that one picture is taken once, the clipboard isn't read, and both modes go the same way", async () => {
  for (const mode of ["inline", "attachment"] as const) {
    const k = setup(), s = await k.open();
    k.studio.mode = mode;
    s.setDraft("Look here");
    let takes = 0;
    const from = createPictureClipboard({ mark: () => 5, read: () => assert.fail("read"), async take(id) { takes++; assert.equal(id, 7); return PNG; } }).pasted(7);
    // The same Paste told twice, as by a menu and a keyboard at once.
    await Promise.all([k.desk.start(HERE, project(s), "Studio", from), k.desk.start(HERE, project(s), "Studio", from)]);
    assert.deepEqual([takes, k.clip.reads, k.sent()], [1, 0, 0]);
    if (mode === "inline") {
      assert.notEqual(k.desk.land(s, { start: 0, end: 4 }), null);
      assert.match(s.getSnapshot().draft.text, /^Look !\[image\]\([^)]+\) here$/);
    }
    assert.deepEqual([k.step(), k.trays.of(S, C).get().files.map((f) => f.name), k.ups().length], [null, mode === "inline" ? [] : ["pasted.png"], mode === "inline" ? 1 : 0]);
    await s.close();
  }
});

test("a clipboard that can't be used says why in the app's own words, asks no desktop and stages nothing", async () => {
  const k = setup(), s = await k.open(), asked = k.world.traffic.length;
  const say = async (e: unknown) => { await k.desk.start(HERE, project(s), "Studio", { picture: () => Promise.reject(e) }); return k.desk.of(S, C).get()!.say; };
  assert.match(await say({ code: "too_big" }), /over 10 MB/);
  assert.match(await say({ code: "kind" }), /Only PNG/);
  assert.match(await say({ code: "denied" }), /didn't let/);
  assert.match(await say({ code: "changed" }), /Paste it again/);
  for (const e of [Object.assign(new Error("/data/user/0/secret.png"), { code: "ERR" }), null]) assert.equal(await say(e), "This phone couldn't read its clipboard.");
  assert.deepEqual([k.world.traffic.length, k.trays.of(S, C).get().files.length, holdsSend(k.desk.of(S, C).get())], [asked, 0, false]);
  await s.close();
});

test("the mock with its switch off never asks the phone's clipboard, and drops a real answer that lands after it", async () => {
  const of = (name: string) => ({ name, mime: "image/png", read: () => PNG });
  let asked = 0, free!: () => void;
  const real = { async picture() { asked++; await new Promise<void>((r) => { free = r; }); return of("real"); } }, clip = createOwnClipboard({ picture: async () => of("invented") }, real);
  assert.equal((await clip.picture())!.name, "invented");
  assert.equal(await clip.only(real).picture(), null);
  assert.equal(asked, 0);
  for (const [n, read] of [clip.picture, clip.only(real).picture].entries()) {
    for (const stays of [true, false]) {
      clip.on.set(true);
      const late = read();
      clip.on.set(stays);
      free();
      assert.equal((await late)?.name, stays ? "real" : undefined);
    }
    assert.equal(asked, 2 * (n + 1));
  }
  assert.match(readFileSync(new URL("../dev/mock.tsx", import.meta.url), "utf8"), /return useStore\(own\.on\) && NativeBox \? <NativeBox [^\n]* : <View style=\{style\}>\{children\}<\/View>;/);
});

test("another picture copied while the clipboard is read is neither staged nor uploaded, and one more press takes it", async () => {
  for (const mode of ["inline", "attachment"] as const) for (const way of ["sheet", "box"] as const) {
    const k = setup(), s = await k.open();
    k.studio.mode = mode;
    s.setDraft("My words");
    let mark = 5, copied = true;
    const read = async () => { await null; if (copied) mark++; return PNG; }, clip = createPictureClipboard({ mark: () => mark, read, take: read });
    const paste = () => k.desk.start(HERE, project(s), "Studio", way === "sheet" ? clip : clip.pasted(1, mark)), asked = k.world.traffic.length;
    await paste();
    assert.deepEqual([k.step(), k.desk.of(S, C).get()!.picture, k.world.traffic.length, k.trays.of(S, C).get().files.length, s.getSnapshot().draft.text], ["failed", null, asked, 0, "My words"], `${mode} ${way}`);
    copied = false;
    await paste();
    assert.deepEqual([k.ups().length, k.trays.of(S, C).get().files.length, k.sent()], mode === "inline" ? [1, 0, 0] : [0, 1, 0]);
    await s.close();
  }
});

test("a phone that never says when something was copied pastes the picture of the press, in both modes", async () => {
  for (const mode of ["inline", "attachment"] as const) {
    const k = setup(), s = await k.open(), NEW = samplePng(9, 9);
    k.studio.mode = mode;
    let now = PNG, held = "";
    const clip = createPictureClipboard({ mark: () => 0, hold: () => { held = now; return { id: 1, mark: 0 }; }, async take() { await null; return held; } });
    const going = k.desk.start(HERE, project(s), "Studio", clip);
    now = NEW;
    await going;
    const picture = mode === "inline" ? k.desk.of(S, C).get()!.picture!.read() : k.trays.of(S, C).get().files[0]!.base64;
    assert.deepEqual([picture, k.ups().length], [PNG, mode === "inline" ? 1 : 0]);
    await s.close();
  }
});
