/* What an open chat shows once the app's lists hear that this phone may not read it any more. The chat's own clock stands
   still in here, so nothing goes because of its own next look. All of it is invented. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDS } from "../../../contract/mock/index.ts";
import type { MockChat } from "../../../contract/mock/desktop.ts";
import { createProjectsDemo } from "../../../contract/projects/mock.ts";
import { createMystical, type LinkResponse } from "../../../shared/node/index.ts";
import { emptyWords, type ChatSession } from "../../../shared/sessions/index.ts";
import { createDesktops } from "./desktops";

const S = IDS.studio, L = IDS.laptop, C = IDS.longChat;
const breathe = () => new Promise<void>((ok) => { setTimeout(ok, 40); });
async function setup() {
  const { world } = createProjectsDemo({ paired: ["studio", "laptop"], latencyMs: 0 }), kept = new Map<string, string>(), chats = (id: string) => world.desktop(id)["chats"] as Map<string, MockChat>;
  chats(L).set(C, structuredClone(chats(S).get(C)!));              // the same id on another desktop
  const real = world.link.request.bind(world.link), held: (() => void)[] = []; let hold = false;
  const also: { answer: ((got: LinkResponse) => LinkResponse) | null } = { answer: null };
  world.link.request = async (r) => { const got = await real(r); if (also.answer && /before=/.test(r.path)) return also.answer(got); if (hold && /before=/.test(r.path)) await new Promise<void>((ok) => { held.push(ok); }); return got; };
  const desktops = createDesktops(createMystical(world), { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] },
    { link: world.link, clock: { now: () => Date.now(), sleep: () => new Promise<void>(() => {}) } });
  await desktops.refresh();
  const open = async (id: string, chat: string = C) => { const s = await desktops.sessions.session(id, chat); await breathe(); return s; };
  const asked = (chat: string = C) => world.traffic.filter((r) => r.nodeId === S && r.path.includes(`sessions/${chat}`)).length;
  return { world, desktops, open, asked, held, also, hold: () => { hold = true; }, chats, runs: () => world.traffic.filter((r) => /\/api\/(run|send)$/.test(r.path)).length };
}
/** All a screen could draw, read out or go to. */
const holds = (s: ChatSession) => { const { rows, pictures, runs, cards, older } = s.getSnapshot(), r = s.record(); return [rows.length, pictures.length, runs, cards.length, older, r.rows.length, r.turns.length, r.stored.length]; };
const NONE = [0, 0, null, 0, "none", 0, 0, 0];

for (const how of ["run", "removed"] as const) for (const link of ["online", "offline"] as const) {
  test(`${how === "run" ? "lowered to Run" : "removed"} while the chat is ${link}: the lists' look clears it and asks the chat nothing, and its draft and its twin stay`, async () => {
    const k = await setup(), s = await k.open(S), twin = await k.open(L), drawn = twin.getSnapshot().rows, { older } = s.getSnapshot();
    s.setDraft("my own words"); assert.ok(s.getSnapshot().rows.length && drawn.length && older === "more");
    k.hold(); const page = s.loadOlder(); await breathe(); assert.equal(k.held.length, 1);
    if (link === "offline") { k.world.down.add("lan"); k.world.down.add("tailscale"); void s.open(); await breathe(); }
    k.world.down.add("lan"); k.world.down.add("tailscale"); await k.desktops.refresh(); assert.ok(s.getSnapshot().rows.length, "no connection proves nothing"); k.world.down.clear();
    if (how === "run") k.world.desktop(S).setLevel("run"); else k.world.desktop(S).removeDevice();
    const n = k.asked(); await k.desktops.refresh();
    assert.deepEqual([holds(s), s.getSnapshot().access, k.asked() - n], [NONE, "none", 0]);
    k.held[0]!(); await page; await breathe(); await k.desktops.refresh(); await s.loadOlder();
    assert.deepEqual([holds(s), s.getSnapshot().draft.text, await s.send(), k.asked() - n, k.runs()], [NONE, "my own words", false, 0, 0], "a page from before");
    assert.equal(twin.getSnapshot().rows, drawn); assert.equal(twin.getSnapshot().chat?.id, C);
    await k.desktops.sessions.suspend();
  });
}

test("a chat this phone made keeps its newest turn and its draft at Run, and loses the turn when the phone is removed", async () => {
  const k = await setup(), at = await k.desktops.start({ machine: S, workspace: "default", project: "/shop", worktree: false, text: "Say hello" }, async () => "send"), s = await k.open(S, at.id);
  s.setDraft("and then"); k.world.desktop(S).setLevel("run"); await k.desktops.refresh(); await breathe();
  const now = s.getSnapshot(); assert.deepEqual([now.access, now.draft.text, now.link, now.rows.some((r) => r.k === "prompt" && r.text === "Say hello")], ["drive", "and then", "online", true]);
  const rows = now.rows; await k.desktops.refresh(); await breathe(); assert.equal(s.getSnapshot().rows, rows, "told once, not at every look");
  k.world.desktop(S).removeDevice(); await k.desktops.refresh();
  assert.deepEqual([holds(s), s.getSnapshot().draft.text], [NONE, "and then"]); await k.desktops.sessions.suspend();
});

test("at Work it is still read, and a chat the list calls a teammate's closes at once", async () => {
  const k = await setup(), s = await k.open(S), { rows } = s.getSnapshot();
  k.world.desktop(S).setLevel("work"); await k.desktops.refresh(); assert.equal(s.getSnapshot().rows, rows);
  k.chats(S).get(C)!.chat.origin = "device-run:sample"; await k.desktops.refresh();
  assert.deepEqual([holds(s), s.getSnapshot().received], [NONE, "device_run"]); await k.desktops.sessions.suspend();
});

test("an older read that is itself refused clears the chat then, and an answer about another chat adds nothing", async () => {
  for (const how of ["run", "removed"] as const) {
    const k = await setup(), s = await k.open(S); s.setDraft("my own words");
    if (how === "run") k.world.desktop(S).setLevel("run"); else k.world.desktop(S).removeDevice();
    await s.loadOlder(); await breathe(); assert.deepEqual([holds(s), s.getSnapshot().access, s.getSnapshot().draft.text], [NONE, "none", "my own words"], how);
    await k.desktops.sessions.suspend();
  }
  const k = await setup(), s = await k.open(S), was = holds(s), { rows } = s.getSnapshot();
  k.also.answer = (got) => { const body = structuredClone(got.body) as { session: { id: string } }; body.session.id = IDS.shortChat; return { ...got, body }; };
  await s.loadOlder(); assert.deepEqual([holds(s), s.getSnapshot().rows === rows], [was, true]); assert.match(s.getSnapshot().notice!.text, /answered with another chat/);
  k.also.answer = null; await s.loadOlder(); assert.ok(s.getSnapshot().rows.length > rows.length, "its own page, asked for again"); await k.desktops.sessions.suspend();
});

test("paired anew: what is left of the chat from before asks and sends nothing, and the chat opened again is read", async () => {
  const k = await setup(), desk = k.world.desktop(S), { level, network } = desk.device!, was = await k.open(S); was.setDraft("my own words");
  desk.removeDevice(); await k.desktops.refresh(); assert.equal(k.desktops.sessions.barred(S, C), true); assert.equal(k.desktops.sessions.barred(L, C), false);
  k.world.pairNow(S, { level, network } as Parameters<typeof k.world.pairNow>[1]); await k.desktops.clear(S); await k.desktops.refresh();
  const n = k.asked(), all = k.world.traffic.length;
  await was.open(); await was.loadOlder(); await was.recheck(); await was.stop(); assert.equal(await was.send(), false); await breathe();
  assert.deepEqual([holds(was), k.asked() - n, k.world.traffic.length - all, k.desktops.sessions.barred(S, C)], [NONE, 0, 0, false]);
  const s = await k.open(S); assert.deepEqual([s === was, s.getSnapshot().access, s.getSnapshot().rows.length > 0], [false, "drive", true]); await k.desktops.sessions.suspend();
});

test("a chat this phone made keeps its name at Run and not once the phone is removed, and only a chat that was read is called empty", async () => {
  const k = await setup(), at = await k.desktops.start({ machine: S, workspace: "default", project: "/shop", worktree: false, text: "Count the quinces" }, async () => "send"), s = await k.open(S, at.id), { title } = s.getSnapshot();
  k.world.desktop(S).setLevel("run"); await k.desktops.refresh(); await breathe(); assert.deepEqual([s.getSnapshot().title, k.desktops.sessions.barred(S, at.id)], [title, false]);
  k.world.desktop(S).removeDevice(); await k.desktops.refresh(); assert.deepEqual([s.getSnapshot().title, k.desktops.sessions.barred(S, at.id)], ["New chat", true]);
  const say = (link: string, access: string, history = "full") => emptyWords({ link, access, older: "none", history } as Parameters<typeof emptyWords>[0], "Studio");
  assert.equal(say("online", "drive"), "Nothing said here yet.");
  for (const x of [say("online", "none"), say("offline", "none"), say("retrying", "none"), say("online", "drive", "last_turn"), say("offline", "drive"), say("opening", "unknown")]) assert.doesNotMatch(x, /said here yet/);
  await k.desktops.sessions.suspend();
});

test("the chat's own read, answered with another chat, puts nothing of that one on the screen", async () => {
  const k = await setup(), s = await k.open(S), { rows, title } = s.getSnapshot(), real = k.world.link.request.bind(k.world.link); let swapped = 0;
  k.world.link.request = async (r) => { const got = await real(r); if (!r.path.includes(`sessions/${C}?`)) return got; swapped++; const body = structuredClone(got.body) as { session: { id: string; title: string } }; Object.assign(body.session, { id: IDS.shortChat, title: "Somebody else's plums" }); return { ...got, body }; };
  void s.open(); await breathe(); const now = s.getSnapshot();
  assert.ok(swapped > 0); assert.deepEqual([now.rows === rows, now.title, now.chat?.id, now.link], [true, title, C, "retrying"]); assert.match(now.problem!.message, /answered with another chat/); await k.desktops.sessions.suspend();
});
