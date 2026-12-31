// Run: node --experimental-strip-types src/lib/voice.check.ts  (from web/)
//
// The Mini App's microphone with a made-up phone and bridge: what it heard is kept until its words
// are in, the words go to the chat they were spoken in, and every way out frees the time it held.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { behind } from "./spokenspace.ts";
import { QUIET_MS, RATE, TAIL_MS, Voice, downsampler, leftOpen, unlanded, type Deps, type LetIn, type VoiceState } from "./voice.ts";

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const sound = (s: number) => new Int16Array(Math.round(RATE * s)).fill(7);
const refusal = (message: string, status: number, code?: string) => Object.assign(new Error(message), { status, data: code ? { code } : { error: message } });
const OK: VoiceState = { key_set: true, settings: { enabled: true }, usage: { today: { seconds: 0, cap_seconds: 1800, warn: false }, month: { seconds: 0, cap_seconds: 7200, warn: false } } };

function rig(over: { denied?: string; start?: () => Promise<LetIn>; noMic?: boolean } = {}) {
  const w = {
    hear: (_: Int16Array, _l: number) => {}, gone: () => {}, micOpen: 0, opened: 0, started: [] as string[], finished: [] as string[],
    sent: [] as [string, number][], notes: {} as Record<string, number>, landed: [] as [string, string][], n: 0,
    timers: new Map<number, [number, () => void]>(),
    answer: async (): Promise<{ text: string; edited?: string | null }> => ({ text: "Fix the page." }),
    finishFails: false,
    pass(ms: number) { for (const [k, [t, fn]] of [...w.timers]) if (t <= ms) { w.timers.delete(k); fn(); } },
  };
  let ids = 0;
  const deps: Deps = {
    canRecord: () => !over.noMic,
    async mic(hear, gone) {
      w.opened++;
      if (over.denied) throw Object.assign(new Error("x"), { name: over.denied });
      w.hear = hear; w.gone = gone; w.micOpen++;
      return { close() { w.micOpen--; } };
    },
    newId: () => `id${++ids}`,
    async start(id) { w.started.push(id); return over.start ? over.start() : { id, max_seconds: 60, bound_by: "recording" }; },
    async finish(id) { if (w.finishFails) throw refusal("Network error", 0); w.finished.push(id); },
    async transcribe(id, pcm) { w.sent.push([id, pcm.length / RATE]); return w.answer(); },
    note(id, on) { if (on) w.notes[id] = 1; else delete w.notes[id]; },
    land: (session, text) => { w.landed.push([session, text]); },
    after(ms, fn) { const k = w.n++; w.timers.set(k, [ms, fn]); return () => { w.timers.delete(k); }; },
  };
  const v = new Voice(deps);
  v.moved("A");
  return { w, v };
}
async function speaking(over = {}, secs = 2) {
  const r = rig(over);
  r.v.press(OK);
  await tick();
  r.w.hear(sound(secs), 0.5);
  return r;
}
const letGo = async (r: ReturnType<typeof rig>) => { r.v.press(OK); r.w.pass(TAIL_MS); await tick(); };

test("press, talk, press: the words land once in the chat, and nothing is left held or open", async () => {
  const r = await speaking(), { w, v } = r;
  assert.equal(v.phase, "recording");
  assert.equal(v.seconds, 2);
  assert.deepEqual(w.notes, { id1: 1 });
  await letGo(r);
  assert.deepEqual(w.sent, [["id1", 2]]);
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.equal(v.phase, "off");
  assert.equal(w.micOpen, 0);
  assert.deepEqual(w.finished, ["id1"]);
  assert.deepEqual(w.notes, {});
  assert.equal(w.timers.size, 0);
});

test("the last syllable is heard after the second press, and the microphone then goes at once", async () => {
  const { w, v } = await speaking();
  v.press(OK);
  w.hear(sound(0.2), 0.5);
  assert.equal(w.micOpen, 1);
  w.pass(TAIL_MS);
  assert.equal(w.micOpen, 0);
  await tick();
  assert.equal(w.sent[0][1], 2.2);
});

test("what is said before the bridge lets it in is kept", async () => {
  let answer = (_: LetIn) => {};
  const r = rig({ start: () => new Promise<LetIn>((ok) => { answer = ok; }) }), { w, v } = r;
  v.press(OK);
  await tick();
  w.hear(sound(1), 0.5);
  await letGo(r);
  assert.equal(v.phase, "writing");
  assert.equal(w.sent.length, 0);
  answer({ id: "id1", max_seconds: 60, bound_by: "recording" });
  await tick();
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
});

test("cancel: nothing is sent, nothing lands, its time is freed", async () => {
  const { w, v } = await speaking();
  v.cancel();
  await tick();
  assert.equal(v.phase, "off");
  assert.equal(w.micOpen, 0);
  assert.deepEqual(w.finished, ["id1"]);
  assert.deepEqual([w.sent, w.landed, w.notes], [[], [], {}]);
});

test("cancel while it is being written out: late words land nowhere", async () => {
  let answer = (_: { text: string }) => {};
  const r = await speaking(), { w, v } = r;
  w.answer = () => new Promise((ok) => { answer = ok; });
  await letGo(r);
  assert.equal(v.phase, "writing");
  v.cancel();
  answer({ text: "Too late." });
  await tick();
  assert.deepEqual([w.landed, w.finished], [[], ["id1"]]);
});

test("cancel before the microphone is open: it is let go when it comes, and nothing is asked", async () => {
  const { w, v } = rig();
  v.press(OK);
  v.cancel();
  await tick();
  assert.deepEqual([w.micOpen, w.started, v.phase], [0, [], "off"]);
});

test("at the limit it stops by itself, keeps what it has and sends no more than it may", async () => {
  const { w, v } = await speaking({}, 59.95);
  w.hear(sound(0.1), 0.5);
  assert.equal(w.micOpen, 0);
  await tick();
  assert.equal(w.sent[0][1], 60);
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.match(v.note!.text, /reached its limit/);
});

test("after a failure Try again sends the same recording under the same id", async () => {
  const r = await speaking(), { w, v } = r;
  const good = w.answer;
  w.answer = async () => { throw refusal("Couldn't reach ElevenLabs.", 502, "network"); };
  await letGo(r);
  assert.equal(v.phase, "stuck");
  assert.match(v.message, /ElevenLabs/);
  assert.deepEqual([w.finished, w.landed], [[], []], "its time stays its own for the second try");
  v.press(OK);
  assert.equal(v.phase, "stuck", "the microphone can't be started over a recording that waits");
  w.answer = good;
  v.retry();
  await tick();
  assert.deepEqual(w.sent, [["id1", 2], ["id1", 2]]);
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.deepEqual(w.finished, ["id1"]);
});

test("written out, but the answer got lost: Try again lets the same sound in anew", async () => {
  const r = await speaking(), { w, v } = r;
  w.answer = async () => { throw refusal("Network error", 0); };
  await letGo(r);
  assert.match(v.message, /connection/i);
  w.answer = async () => { if (w.sent.at(-1)![0] === "id1") throw refusal("That recording was already written out.", 409, "done"); return { text: "Here." }; };
  v.retry();
  await tick();
  assert.deepEqual(w.sent.map((s) => s[0]), ["id1", "id1", "id2"]);
  assert.deepEqual(w.landed, [["A", "Here."]]);
  assert.deepEqual(w.notes, {});
});

test("discarding one that failed frees its time", async () => {
  const r = await speaking(), { w, v } = r;
  w.answer = async () => { throw refusal("x", 502, "network"); };
  await letGo(r);
  v.cancel();
  await tick();
  assert.deepEqual([w.finished, v.phase], [["id1"], "off"]);
});

test("a refused, a missing and an unsupported microphone each say so and point to a voice note", async () => {
  for (const [over, says] of [[{ denied: "NotAllowedError" }, /blocked/], [{ denied: "NotFoundError" }, /No microphone/],
    [{ denied: "NotReadableError" }, /couldn't be opened/], [{ noMic: true }, /doesn't let this app use the microphone/]] as const) {
    const { w, v } = rig(over);
    v.press(OK);
    await tick();
    assert.equal(v.phase, "off");
    assert.match(v.note!.text, says);
    assert.match(v.note!.text, /voice note/);
    assert.equal(v.note!.tone, "err");
    assert.deepEqual([w.started, w.notes], [[], {}], "nothing was asked, so nothing is held");
  }
});

test("a microphone that opens and gives no sound is said to, not left at 0:00", async () => {
  const { w, v } = rig();
  v.press(OK);
  await tick();
  w.pass(5000);
  await tick();
  assert.equal(v.phase, "off");
  assert.match(v.note!.text, /No sound .* voice note/);
  assert.deepEqual([w.micOpen, w.finished], [0, ["id1"]]);
});

test("no key, voice off and an older bridge are said before the microphone is asked for", () => {
  for (const [state, says] of [[{ ...OK, key_set: false }, /ElevenLabs API key.*dashboard/], [{ ...OK, settings: { enabled: false } }, /off.*dashboard/],
    ["old", /restart the bridge/i]] as const) {
    const { w, v } = rig();
    v.press(state);
    assert.match(v.note!.text, says);
    assert.equal(w.opened, 0);
  }
});

test("refused when it asks to be let in: the reason names the dashboard, and the microphone goes", async () => {
  for (const [e, says] of [
    [refusal("You've used your 30 minutes of voice input for today. Raise the limit in Settings ▸ Voice.", 429, "limit"), /30 minutes.*dashboard's Settings ▸ Voice/],
    [refusal("Not Found", 404), /restart the bridge/i], [refusal("unauthorized", 401), /open it again/]] as const) {
    const { w, v } = await speaking({ start: async () => { throw e; } });
    await tick();
    assert.match(v.note!.text, says);
    assert.deepEqual([v.phase, w.micOpen, w.notes], ["off", 0, {}]);
  }
});

test("the start's answer got lost: its time may be held, so it stays noted for the next page", async () => {
  const { w, v } = await speaking({ start: async () => { throw refusal("Network error", 0); } });
  assert.equal(v.phase, "off");
  assert.deepEqual(w.notes, { id1: 1 });
  assert.deepEqual(w.finished, []);
});

test("an end that couldn't be reported stays noted", async () => {
  const { w, v } = await speaking();
  w.finishFails = true;
  v.cancel();
  await tick();
  assert.deepEqual(w.notes, { id1: 1 });
});

test("another chat opens while recording: it stops, and its words go to the chat it was made in", async () => {
  const { w, v } = await speaking();
  v.moved("B");
  assert.equal(w.micOpen, 0);
  assert.equal(v.away, true);
  await tick();
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.match(v.note!.text, /waiting in/);
  v.moved("A");
  assert.equal(v.note, null, "back in that chat they are in the box");
});

test("another chat opens while it is written out, by way of a new chat with no id yet", async () => {
  let answer = (_: { text: string }) => {};
  const r = await speaking(), { w, v } = r;
  w.answer = () => new Promise((ok) => { answer = ok; });
  await letGo(r);
  v.moved(null);
  v.moved("B");
  v.press(OK);
  assert.match(v.note!.text, /Still writing/);
  answer({ text: "For A." });
  await tick();
  assert.deepEqual(w.landed, [["A", "For A."]]);
});

test("words that landed for a chat are added to that chat's draft only, behind what is typed", () => {
  const all = [{ session: "A", text: "Then test it." }, { session: "B", text: "Other." }, { session: "A", text: "And ship." }];
  assert.deepEqual(unlanded(all, "B", "typed"), { draft: "typed Other.", rest: [all[0], all[2]] });
  assert.deepEqual(unlanded(all, "A", "Fix it."), { draft: "Fix it. Then test it. And ship.", rest: [all[1]] });
  assert.equal(unlanded(all, "C", "x"), null);
  assert.equal(unlanded(all, null, "x"), null);
});

test("leaving the app or the chat page stops it and keeps what it has", async () => {
  for (const why of ["app", "page"] as const) {
    const { w, v } = await speaking();
    v.gone(why);
    assert.equal(w.micOpen, 0);
    await tick();
    assert.deepEqual(w.landed, [["A", "Fix the page."]]);
    assert.match(v.note!.text, /stopped/);
  }
  const { w, v } = rig();       // the phone's own question may hide the page: that is no leaving
  v.press(OK);
  v.gone("app");
  await tick();
  assert.equal(v.phase, "recording");
  assert.equal(w.micOpen, 1);
});

test("the page closes: the microphone goes and its end is reported", async () => {
  const { w, v } = await speaking();
  v.close();
  await tick();
  assert.deepEqual([w.micOpen, w.finished, w.sent], [0, ["id1"], []]);
});

test("a microphone pulled out keeps the words so far", async () => {
  const { w, v } = await speaking();
  w.gone();
  await tick();
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.match(v.note!.text, /microphone went away/);
});

test("no words: nothing lands and it says so", async () => {
  const r = await speaking();
  r.w.answer = async () => ({ text: " " });
  await letGo(r);
  assert.deepEqual(r.w.landed, []);
  assert.match(r.v.note!.text, /No words/);
  const short = await speaking({}, 0.1);
  await letGo(short);
  assert.deepEqual([short.w.sent, short.w.finished], [[], ["id1"]], "too short to send");
});

test("cleaned-up words are used when they came, else the words as said", async () => {
  for (const [edited, lands, note] of [["Clean.", "Clean.", null], [null, "Uh, clean.", /as you said them/]] as const) {
    const r = await speaking();
    r.w.answer = async () => ({ text: "Uh, clean.", edited });
    await letGo(r);
    assert.deepEqual(r.w.landed, [["A", lands]]);
    if (note) assert.match(r.v.note!.text, note); else assert.equal(r.v.note, null);
  }
});

test("a crashed page's recordings are the ones nobody has touched for a while", () => {
  assert.deepEqual(leftOpen({ old: 1000, now: QUIET_MS }, QUIET_MS + 2000), ["old"]);
});

test("sound at another rate becomes 16 kHz without losing any", () => {
  const down = downsampler(48000);
  let n = 0;
  for (let i = 0; i < 10; i++) n += down(new Float32Array(4800).fill(0.5)).length;
  assert.equal(n, RATE);
  assert.equal(downsampler(RATE)(new Float32Array([0, 1, -1])).join(), "0,32767,-32767");
});

test("the space before spoken words is the dashboard's", () => {
  assert.equal(behind("Fix it", "now."), "Fix it now.");
  assert.equal(behind("", " Hello. "), "Hello.");
  const code = (p: string) => { const s = readFileSync(new URL(p, import.meta.url), "utf8"); return s.slice(s.indexOf("// Scripts")); };
  assert.equal(code("./spokenspace.ts"), code("../../../../dashboard/web/src/lib/spokenspace.ts"));
});
