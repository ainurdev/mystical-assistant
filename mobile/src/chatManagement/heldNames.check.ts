/* npm run check, in mobile/. A chat that is called by a message Mystical wrote: archived, looked at, renamed, copied
   and on a board. Its rows and pages are the real desktop's (contract/butlerRows/real.json). Nothing runs. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOARD_CHATS, BOARDS, createBoardsDemo } from "../../../contract/designBoards/mock.ts";
import { addSendTargets } from "../../../contract/projects/sendMock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import * as chats from "../../../shared/chatManagement/index.ts";
import { copyTitle } from "../../../shared/chatCopyMove/index.ts";
import * as copies from "../../../shared/chatCopyMove/index.ts";
import { createBoards, feedbackGate, outcomeLine } from "../../../shared/designBoards/index.ts";
import { createDesktopClient, createMystical, withholdReceived, type LinkResponse } from "../../../shared/node/index.ts";
import { createManagement } from "./manage.ts";

type Row = Record<string, unknown> & { id: string; title: string };
type Id = "moved" | "copy" | "report" | "there" | "went" | "quoted" | "given" | "alike" | "logged" | "mirrored";
const real = JSON.parse(readFileSync(new URL("../../../contract/butlerRows/real.json", import.meta.url), "utf8")) as { ids: Record<Id, string>; steps: Record<string, Record<string, LinkResponse>> };
const ID = real.ids, { studio: S, laptop: L } = IDS, YES = { confirmed: true } as const, OWN = "Laptop's own chat";
const HELD = ["moved", "copy", "report", "went"] as const, KEPT = ["quoted", "given", "logged"] as const;
const RAW = /HIDDEN-|yours moved:|#1 “|sent finished on|also ran on another|This runs on/;
const hid = (id: string) => `Chat, name not shown (id …${id.slice(-6)})`;
const rawOf = (id: string) => (real.steps.archived![`sessions/${id}`]!.body as { session: Row }).session.title;
const val = <T>(r: { ok: true; value: T } | { ok: false; problem: unknown }): T => { assert.ok(r.ok, r.ok ? "" : JSON.stringify(r.problem)); return r.value; };

/** Studio answers as recorded. Laptop has a chat of its own under each of the same ids. */
async function phone() {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 }), plain = world.link.request.bind(world.link), names = new Map<string, string>(), posts: [string, string, unknown][] = [];
  world.pairNow(S, DEMO_PAIRING.studio.grant); world.pairNow(L, DEMO_PAIRING.laptop.grant);
  for (const id of [S, L]) world.desktop(id).setLevel("admin");
  world.link.request = async (r) => {
    const got = await plain(r), path = r.path.replace("/node/api/", ""), step = real.steps.archived!;      // that desktop's own door, first
    if (got.status === 401 || got.status === 403) return got;
    const post = /^sessions\/([^/]+)\/(retitle|lifecycle)$/.exec(path);
    if (r.method === "POST" && post) {
      const [, id = "", what = ""] = post, { session } = structuredClone(step[`sessions/${id}`]!.body) as { session: Row };
      posts.push([r.nodeId, `${what} ${id}`, r.body]);
      if (what === "lifecycle") return { status: 200, body: { ok: true, lifecycle: (r.body as { lifecycle: unknown }).lifecycle } };
      names.set(`${r.nodeId}/${id}`, (r.body as { title: string }).title);
      return { status: 200, body: { ok: true, session: { ...session, title: names.get(`${r.nodeId}/${id}`) } } };
    }
    const said = step[path] ?? step[path.replace(/\?.*$/, "")] ?? (path === "projects" ? real.steps.asks!.projects : undefined);
    if (r.method !== "GET" || !said) return got;
    const out = structuredClone(said), b = out.body as { session?: Row; sessions?: Row[] };
    for (const c of [...(b.session ? [b.session] : []), ...(b.sessions ?? [])]) {
      if (r.nodeId === L) Object.assign(c, { title: OWN, origin: "dashboard" });
      c.title = names.get(`${r.nodeId}/${c.id}`) ?? c.title;
    }
    return out;
  };
  const link = withholdReceived(world.link), app = createMystical({ link, pairing: world.pairing }), kept = new Map<string, string>();
  const storage = { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v), removeItem: async (k: string) => void kept.delete(k), getAllKeys: async () => [...kept.keys()] };
  const manage = createManagement({ app, link, storage, sessions: {} as never, files: () => ({ busy: null, doubt: null, files: [] }), blocked: () => null, rowOf: (n, c) => link.row(n, c) as never });
  for (const id of [S, L]) val(await manage.at(id).hidden());                         // the archived list is on screen first, and tells whose chats those are
  return { world, manage, posts, kept, at: manage.at(S), look: async (id: string, on = S) => val(await manage.at(on).look(id)).chat };
}

test("the archived list names such a chat as the sidebar does, on the line that a screen reader gets too", async () => {
  const k = await phone(), { chats: all } = val(await k.at.hidden()), of = (id: string) => all.find((c) => c.chatId === id)!;
  for (const n of HELD) {
    assert.match(rawOf(ID[n]), RAW, "what the desktop sent");
    assert.equal(of(ID[n]).name, hid(ID[n]));
  }
  assert.equal(of(ID.there).name, "Paint it\n\nTwo coats.");
  assert.equal(of(ID.mirrored).name, hid(ID.mirrored), "whose original is known by its brief");
  for (const c of all.map(k.at.named)) assert.doesNotMatch(`${c.name}, ${chats.chatLine(c, all)}`, RAW);
  for (const n of KEPT) assert.equal(of(ID[n]).name, rawOf(ID[n]));
  const there = val(await k.manage.at(L).hidden()).chats;
  assert.ok(there.length === all.length && there.every((c) => c.nodeId === L && c.name === OWN), "one id on two desktops is two chats");
  k.world.desktop(S).setLevel("work");
  const less = await k.at.hidden();
  assert.equal(!less.ok && less.problem.kind, "access");
});

test("looked at and opened from there it keeps that name; a copy stays one to look at only", async () => {
  const k = await phone();
  for (const n of [...HELD, "alike"] as const) assert.equal((await k.look(ID[n])).name, hid(ID[n]));          // App.tsx onOpen hands `name` on, and the header draws it
  for (const n of KEPT) assert.equal((await k.look(ID[n])).name, rawOf(ID[n]));
  const copy = await k.look(ID.mirrored);
  assert.equal(copy.copy, true);
  assert.doesNotMatch(copy.name, RAW);
  const no = await k.at.review(ID.mirrored, { do: "rename", title: "Mine now" });
  assert.equal(!no.ok && no.problem.kind, "blocked");
  assert.equal((await k.look(ID.moved, L)).name, OWN);
  const back = val(await k.at.confirm(val(await k.at.review(ID.report, { do: "restore" })), YES));
  assert.ok(back.state === "done" && back.chat.name === hid(ID.report));
  assert.deepEqual(k.posts, [[S, `lifecycle ${ID.report}`, { lifecycle: null }]]);
});

test("a rename begins with an empty field, says why, and sends only what was typed", async () => {
  const k = await phone();
  for (const n of [...HELD, "there"] as const) {
    const c = await k.look(ID[n]), why = chats.whyNamed(c, "Studio")!;
    assert.deepEqual([chats.fieldStart(c), chats.nameHidden(c)], ["", true]);
    assert.ok(why.includes(c.name));
    assert.doesNotMatch(why, RAW);
  }
  for (const n of KEPT) { const c = await k.look(ID[n]); assert.deepEqual([chats.fieldStart(c), chats.whyNamed(c, "Studio")], [rawOf(ID[n]), null]); }
  const r = val(await k.at.review(ID.moved, { do: "rename", title: "Stock round" }));
  assert.doesNotMatch(JSON.stringify([r.chat.name, r.action, r.scope, r.notes]), RAW);
  assert.deepEqual([k.posts, k.kept.size], [[], 0], "looked at and left: nothing is sent, and nothing kept");
  assert.equal((await k.look(ID.moved)).title, rawOf(ID.moved), "it is still called what it was there");
  const done = val(await k.at.confirm(r, YES));
  assert.ok(done.state === "done");
  assert.deepEqual([done.chat.name, chats.fieldStart(done.chat), chats.whyNamed(done.chat, "Studio")], ["Stock round", "Stock round", null]);
  assert.deepEqual(k.posts, [[S, `retitle ${ID.moved}`, { title: "Stock round" }]]);
  assert.equal((await k.look(ID.moved, L)).name, OWN);
});

test("a copy's name is said without the words, and is sent by nobody", () => {
  const raw = rawOf(ID.moved), chat = { nodeId: S, chatId: ID.moved, title: raw, ...chats.screenName({ id: ID.moved, title: raw, origin: "dashboard", project: "/shop" } as never), project: "/shop", projectName: "shop", folder: "/x" };
  const review = { desktop: "Studio", chat, action: { do: "copy" as const }, title: copyTitle(raw), to: chat, notes: [] };
  assert.doesNotMatch(`${copies.newName(review, "Studio")} ${copies.sameName(review)}`, RAW);
  const own = { ...review, chat: { ...chat, title: "Mine", ...chats.screenName({ id: "c", title: "Mine", origin: "dashboard", project: "/shop" } as never), held: undefined }, title: "Mine (copy)" };
  assert.deepEqual([copies.newName(own, "Studio"), copies.sameName(own)], ["Mine (copy)", "called “Mine (copy)”"]);
});

test("a title that the desktop withheld is no name to begin a rename with, and a copy's isn't said", () => {
  const c = { id: ID.moved, title: "untitled", title_visible: false, origin: "dashboard", project: "/shop" }, chat = { nodeId: S, chatId: c.id, title: c.title, ...chats.screenName(c as never), project: "/shop", projectName: "shop", folder: "/x" };
  assert.deepEqual([chat.name, chats.fieldStart(chat)], [hid(ID.moved), ""]);
  assert.match(copies.newName({ chat, title: copyTitle(c.title) }, "Studio"), /isn't shown here/);
});

test("a branch not to be drawn in lists is whole in a board's review, and another one since stops the yes", async () => {
  const { world } = createBoardsDemo({ latencyMs: 0 }), gate = feedbackGate(world.link), chat = world.desktop(S)["chats"].get(BOARD_CHATS.other)!.chat as object as Record<string, unknown>, slug = "feat/mystical-a-task-of-yours-moved-1-count";
  Object.assign(chat, { title: "Counting Stock", title_visible: true, branch: slug, branch_visible: false });
  const there = addSendTargets(world).get(S)!; there.at.set(BOARD_CHATS.other, { branch: slug });      // the desktop's word on where it runs
  const book = createBoards({ link: gate.link, gate, guard: { blocked: () => null, tray: () => ({ files: [], busy: null, doubt: null }) }, desktop: (n) => createDesktopClient(gate.link, n), newId: () => "phone-key-1", keep: { getItem: async () => null, setItem: async () => {} } });
  const desk = book.open(S, BOARD_CHATS.other, BOARDS.shop);
  await desk.refresh();
  const r = val(await desk.review([], "Two things"));
  assert.deepEqual([r.target.title, r.target.branch], ["Counting Stock", slug]);
  chat.branch = "feat/another"; there.at.set(BOARD_CHATS.other, { branch: "feat/another" });
  const sent = () => world.traffic.filter((x) => x.method === "POST" && /\/(run|send|steer|respond)$/.test(x.path)).length, before = sent();
  assert.equal((await desk.confirm(r)).ok, false);
  assert.equal(sent(), before);
});

test("a board's review, critique and outcome call it so too, and the note on this phone holds no name", async () => {
  for (const [raw, name] of [[rawOf(ID.moved), hid(BOARD_CHATS.other)], [rawOf(ID.report), hid(BOARD_CHATS.other)], [rawOf(ID.quoted), rawOf(ID.quoted)]] as const) {
    const { world } = createBoardsDemo({ latencyMs: 0 }), gate = feedbackGate(world.link), d = world.desktop(S), kept: string[] = [];
    d["chats"].get(BOARD_CHATS.other)!.chat.title = raw;
    d.sendThere(BOARD_CHATS.other, "Go on");                       // so that feedback goes into the running turn
    const book = createBoards({ link: gate.link, gate, guard: { blocked: () => null, tray: () => ({ files: [], busy: null, doubt: null }) }, desktop: (n) => createDesktopClient(gate.link, n), newId: () => "phone-key-1",
      keep: { getItem: async () => kept.at(-1) ?? null, setItem: async (_k, v) => void kept.push(v) } });
    const desk = book.open(S, BOARD_CHATS.other, BOARDS.shop);
    await desk.refresh();
    assert.equal(val(await desk.reviewCritique()).chat, name);
    const r = val(await desk.review([], "Two things"));
    assert.deepEqual([r.way.k, r.target.title, r.target.chatId], ["steer", name, BOARD_CHATS.other]);
    assert.ok((await desk.confirm(r)).ok);
    const out = outcomeLine(desk.get().outcome!, "Studio");
    assert.ok(out.includes(`“${name}”`), out);
    if (name !== raw) assert.doesNotMatch(out + kept.join(), RAW);
    assert.equal(d["chats"].get(BOARD_CHATS.other)!.chat.title, raw, "its name there is left alone");
  }
});
