/** The microphone of the message box over the mock desktops: from the press to the draft. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as rest } from "node:timers/promises";
import { addDictation, MockMic, MockSocket, stateOf } from "../../../contract/dictation/mock.ts";
import { createMockWorld, DEMO_PAIRING, demoDesktops, IDS } from "../../../contract/mock/index.ts";
import type { DictationSettings } from "../../../shared/dictation/index.ts";
import type { ChatSession, KeyValue } from "../../../shared/sessions/index.ts";
import { voiceLink } from "../data/voice.ts";
import { createVoiceDesk, OPEN_KEY } from "./desk.ts";
import { stripOf } from "./words.ts";

const S = IDS.studio;
/** Only what the box uses of a chat's session. */
function chat(text = "") {
  const subs = new Set<() => void>(), now = { draft: { text }, busy: null as string | null };
  const tell = () => { for (const f of [...subs]) f(); };
  return {
    now, tell,
    getSnapshot: () => now,
    setDraft(t: string) { if (now.busy || t === now.draft.text) return; now.draft = { text: t }; tell(); },
    subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
async function setup(set: Partial<DictationSettings> = {}, draft = "", more: Parameters<typeof stateOf>[1] = {}) {
  const world = createMockWorld(demoDesktops(), { latencyMs: 0 });
  world.pairNow(S, DEMO_PAIRING.studio.grant);
  world.desktop(S).setLevel("admin");
  const voices = addDictation(world), kept = new Map<string, string>(), at = { may: true, front: true, asked: false, ready: true, sent: [] as string[], settings: 0, later: 0 };
  const storage: KeyValue = { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => { kept.set(k, v); }, removeItem: async (k) => { kept.delete(k); }, getAllKeys: async () => [...kept.keys()] };
  const mic = new MockMic(), c = chat(draft), session = c as unknown as ChatSession;
  voices.get(S)!.state = stateOf(set, more);
  const desk = createVoiceDesk({
    mic, socket: (url) => new MockSocket(url), link: world.link, storage, computers: () => [{ id: S, name: "Studio" }], may: () => at.may, front: () => at.front, openSettings: () => { at.settings++; }, now: () => Date.now() + at.later,
    sessions: { session: async () => session, release: () => {} },
  });
  const box = desk.box(S, "chat", session), close = box.open(session);
  box.place = { asked: () => at.asked, ready: () => at.ready, send: () => { at.sent.push(c.now.draft.text); } };
  await desk.look(S);
  const hold = async (ms = 1500) => { box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 }); await rest(280); await rest(20); mic.talk(ms); await rest(10); };
  const let_go = async () => { box.mic.do({ t: "release" }); await rest(520); };
  return { world, voice: voices.get(S)!, kept, at, mic, c, desk, box, close, hold, let_go };
}

test("held and let go: the words grow behind what was typed, and nothing is sent", async () => {
  const t = await setup({}, "Please:");
  await t.hold(900);
  assert.equal(t.c.now.draft.text, "Please: Look at the");
  assert.equal(stripOf(t.box.mic)!.k, "on");
  assert.equal(t.mic.kept, 1, "it may go on in another app");
  await t.let_go();
  assert.deepEqual([t.c.now.draft.text, t.box.mic.stage(), t.at.sent, t.voice.finished.length], ["Please: Look at the", "off", [], 1]);
  assert.equal(t.voice.starts[0]!.session, "chat");
  assert.deepEqual(JSON.parse(t.kept.get(OPEN_KEY)!), {}, "nothing left to report");
});

test("a tap only says how, with a way to record without holding", async () => {
  const t = await setup();
  t.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 }); t.box.mic.do({ t: "release" });
  const s = stripOf(t.box.mic)!;
  assert.deepEqual([s.k, s.acts.map((a) => a.label), t.voice.starts.length], ["note", ["Record without holding"], 0]);
  t.box.mic.note!.act!.run();
  await rest(20);
  assert.deepEqual([stripOf(t.box.mic)!.text, stripOf(t.box.mic)!.acts.map((a) => a.label)], ["Recording until you finish", ["Cancel"]]);
  t.box.mic.cancel();
});

test("up locks it, and Cancel takes out only this recording's words", async () => {
  const t = await setup();
  await t.hold(600); await t.let_go();
  await t.hold(900);
  t.box.mic.do({ t: "move", x: 0, y: -80 });
  assert.equal(t.box.mic.hold.at, "locked");
  assert.equal(t.c.now.draft.text, "Look at Look at the");
  t.box.mic.cancel();
  assert.equal(t.c.now.draft.text, "Look at");
});

test("another app: a held one records on, its connection is kept until it is over, and nothing sends itself unseen", async () => {
  const t = await setup({ auto_send: true });
  let hungUp = 0;
  await t.hold(600);
  t.at.front = false; t.box.away();
  t.desk.whenIdle(() => { hungUp++; });
  assert.deepEqual([t.box.mic.hold.at, hungUp], ["locked", 0]);
  t.mic.talk(600);
  t.mic.onFinish!();
  await rest(1700);
  assert.deepEqual([t.c.now.draft.text, t.at.sent, hungUp], ["Look at the login", [], 1]);
});

test("auto-send waits a moment, can be stopped, and gives way to a card or typing", async () => {
  const t = await setup({ auto_send: true });
  await t.hold(600); await t.let_go();
  assert.equal(stripOf(t.box.mic, { sending: t.box.sending })!.k, "sending");
  await rest(1100);
  assert.deepEqual(t.at.sent, ["Look at"]);
  for (const stop of [() => t.box.dontSend(), () => { t.at.asked = true; }, () => t.c.setDraft("I typed"), () => t.box.away()]) {
    await t.hold(600); await t.let_go();
    assert.ok(t.box.sending);
    stop();
    await rest(1100);
    t.at.asked = false;
  }
  assert.equal(t.at.sent.length, 1);
});

test("a call or a broken line keeps the words, says so and sends nothing", async () => {
  for (const end of ["call", "line"] as const) {
    const t = await setup({ auto_send: true });
    await t.hold(900);
    if (end === "call") t.mic.take(); else MockSocket.last!.drop();
    await rest(400);
    assert.deepEqual([t.c.now.draft.text, t.box.sending, t.at.sent.length], ["Look at the", null, 0], end);
    assert.match(stripOf(t.box.mic)!.text, end === "call" ? /A call or another app took the microphone\. The words so far are kept\./ : /connection was lost\. The words so far are kept\./);
  }
});

test("batch: a desktop that is away leaves the recording here to try again, also after you left the chat", async () => {
  const t = await setup({ live: false });
  await t.hold(900);
  t.voice.down = true;
  t.box.mic.do({ t: "release" });
  await rest(300);
  assert.deepEqual([t.c.now.draft.text, stripOf(t.box.mic)!.acts.map((a) => a.label)], ["", ["Try again", "Discard"]]);
  assert.equal(t.desk.busy(), false, "it waits for you, not for the connection");
  t.close();
  const again = t.desk.box(S, "chat", t.c as unknown as ChatSession);
  assert.equal(again, t.box, "still there when you come back");
  again.open(t.c as unknown as ChatSession);
  t.voice.down = false;
  again.mic.retry();
  await rest(30);
  assert.equal(t.c.now.draft.text, t.voice.says);
});

test("the desktop's answer to the start is lost: what was said is still here, and Try again writes all of it out", async () => {
  const t = await setup({ auto_send: true }, "Draft.");
  t.world.lose("reply", (r) => r.path.endsWith("/start"));
  t.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  await rest(20);
  t.mic.talk(1500);                    // said while the desktop is still asked
  await rest(300);
  assert.match(stripOf(t.box.mic)!.text, /^Studio can't be reached\. The recording is still here\.$/);
  assert.deepEqual([stripOf(t.box.mic)!.acts.map((a) => a.label), t.mic.isOpen], [["Try again", "Discard"], false]);
  t.box.mic.do({ t: "release" });
  t.box.mic.retry();
  await rest(30);
  assert.deepEqual([t.c.now.draft.text, t.voice.starts.at(-1)!.seconds, t.box.sending, t.at.sent], [`Draft. ${t.voice.says}`, 1, null, []]);
});

test("a limit in the way of what was already said: it waits, with the way to the setting beside Try again", async () => {
  const t = await setup();
  t.voice.refuse = { code: "limit", limit: "daily" };
  t.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  await rest(20);
  t.mic.talk(3000);
  await rest(300);
  assert.deepEqual([stripOf(t.box.mic)!.k, stripOf(t.box.mic)!.acts.map((a) => a.do)], ["stuck", ["retry", "cancel", "settings"]]);
  t.box.mic.cancel();
});

test("a phone that slept with a recording waiting doesn't report it as left: its words may be kept for it there", async () => {
  const t = await setup({ live: false });
  await t.hold(900);
  t.world.lose("reply", (r) => r.path.includes("/transcribe"));
  t.box.mic.do({ t: "release" });
  await rest(300);
  assert.equal(t.box.mic.stage(), "stuck");
  t.at.later = 4 * 60_000;
  await t.desk.sweep();
  assert.deepEqual(t.voice.finished, []);
  t.box.mic.retry();
  await rest(30);
  assert.deepEqual([t.c.now.draft.text, t.voice.starts.length, t.voice.finished.length], [t.voice.says, 1, 1]);
});

test("leaving the chat: what was on show stays, and a batch one's words come after it", async () => {
  const live = await setup();
  await live.hold(900); live.close();
  await rest(30);
  assert.deepEqual([live.c.now.draft.text, live.mic.isOpen], ["Look at the", false]);
  const t = await setup({ live: false }, "Draft.");
  await t.hold(900); t.close();
  await rest(50);
  assert.equal(t.c.now.draft.text, `Draft. ${t.voice.says}`);
});

test("cleaned up: only this recording's words change, your edit stays, and the original comes back", async () => {
  MockSocket.says = "one two, the button three";
  try {
    const t = await setup({ clean_up: true, auto_send: true }, "Typed.");
    await t.hold(1500);
    t.box.mic.do({ t: "release" }); await rest(600);
    assert.deepEqual([stripOf(t.box.mic)!.text, t.box.sending], ["Cleaning up what you said…", null], "auto-send waits for it");
    await rest(900);
    assert.equal(t.c.now.draft.text, "Typed. one two. The button three");
    assert.ok(t.box.sending);
    t.box.dontSend();
    const s = stripOf(t.box.mic)!;
    assert.deepEqual(s.acts.map((a) => a.label), ["Use my original words"]);
    t.box.mic.note!.act!.run();
    assert.equal(t.c.now.draft.text, "Typed. one two, the button three");
  } finally { MockSocket.says = "Look at the login page, the button does nothing on a phone."; }
});

test("no key, no permission, less access and a draft that is leaving are each said, and nothing records", async () => {
  const none = await setup({}, "", { key_set: false });
  none.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  assert.match(stripOf(none.box.mic)!.text, /own ElevenLabs key\. Add it on Studio/);
  const t = await setup();
  t.mic.answer = "asks"; t.mic.yes = false;
  t.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  assert.match(stripOf(t.box.mic)!.text, /needs this phone’s microphone/);
  assert.deepEqual([stripOf(t.box.mic)!.acts.map((a) => a.label), t.mic.answer], [["Continue"], "asks"], "the reason is read first");
  t.box.mic.note!.act!.run();
  await rest(5);
  assert.deepEqual([stripOf(t.box.mic)!.tone, stripOf(t.box.mic)!.acts.map((a) => a.label)], ["bad", ["Open phone settings"]]);
  t.box.mic.note!.act!.run();
  assert.equal(t.at.settings, 1);
  t.mic.answer = "allowed"; t.c.now.busy = "send";
  t.box.mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  assert.match(stripOf(t.box.mic)!.text, /on its way/);
  assert.equal(t.mic.opened, 0);
  t.c.now.busy = null;
  await t.hold(600);
  t.at.may = false; t.desk.shut(S);
  assert.deepEqual([t.mic.isOpen, t.desk.settings(S)], [false, null], "access that ends ends the recording");
});

test("a recording that a killed app left open is reported later, with the time it was noted", async () => {
  const t = await setup();
  t.kept.set(OPEN_KEY, JSON.stringify({ [`${S}|gone`]: { s: 7, at: 0 } }));
  const next = createVoiceDesk({
    mic: t.mic, socket: (url) => new MockSocket(url), link: t.world.link, computers: () => [], may: () => true, front: () => true, openSettings() {}, sessions: { session: async () => t.c as unknown as ChatSession, release() {} },
    storage: { getItem: async (k) => t.kept.get(k) ?? null, setItem: async (k, v) => { t.kept.set(k, v); }, removeItem: async () => {}, getAllKeys: async () => [] },
  });
  await next.sweep();
  assert.deepEqual([t.voice.finished, t.kept.get(OPEN_KEY)], [[{ id: "gone", seconds: 22 }], "{}"]);
});

test("voice input's own way to a desktop takes its own requests and nothing else", async () => {
  const seen: string[] = [], take = async (r: { path: string }) => { seen.push(r.path); return { status: 200, body: {} }; }, l = voiceLink({ request: take, upload: take });
  for (const path of ["/node/api/dictation", "/node/api/dictation/start", "/node/api/dictation/finish"]) await l.request({ nodeId: S, method: "GET", path });
  await l.upload!({ nodeId: S, path: "/node/api/dictation/transcribe?id=a", bytes: new Uint8Array(2) });
  assert.equal(seen.length, 4);
  for (const path of ["/node/api/sessions", "/node/api/dictation/../sessions", "/node/api/dictationary", "/node/api/dictation/a/b", "/node/api/send"]) {
    await assert.rejects(l.request({ nodeId: S, method: "POST", path }), { code: "not_sent" });
    await assert.rejects(l.upload!({ nodeId: S, path, bytes: new Uint8Array(2) }), { code: "not_sent" });
  }
  assert.equal(seen.length, 4);
  assert.equal(voiceLink({ request: take }).upload, undefined, "a build that can't send a whole recording still says so");
});
