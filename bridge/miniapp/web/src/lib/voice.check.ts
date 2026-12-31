// Run: node --experimental-strip-types src/lib/voice.check.ts  (from web/)
//
// The Mini App's microphone with a made-up phone and bridge: what it heard is kept until its words
// are in, the words go to the chat they were spoken in, and every way out frees the time it held.
import assert from "node:assert";
import { test } from "node:test";
import { RATE } from "../../../../../shared/dictation/recorder.ts";
import { QUIET_MS, TAIL_MS, Voice, Waiting, AWAY_MS, afterSend, leftOpen, notesIn, type Deps, type LetIn, type VoiceState } from "./voice.ts";

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const sound = (s: number) => new Int16Array(Math.round(RATE * s)).fill(7);
const refusal = (message: string, status: number, code?: string) => Object.assign(new Error(message), { status, data: code ? { code } : { error: message } });
const OK: VoiceState = { key_set: true, settings: { enabled: true }, usage: { today: { seconds: 0, cap_seconds: 1800, warn: false }, month: { seconds: 0, cap_seconds: 7200, warn: false } } };

function rig(over: { denied?: string; start?: (id: string) => Promise<LetIn>; noMic?: boolean } = {}) {
  const w = {
    hear: (_: Int16Array, _l: number) => {}, gone: () => {}, micOpen: 0, opened: 0, started: [] as string[], finished: [] as string[],
    sent: [] as [string, number][], notes: {} as Record<string, number>, landed: [] as [string, string][], n: 0,
    timers: new Map<number, [number, () => void]>(),
    answer: async (): Promise<{ text: string; edited?: string | null }> => ({ text: "Fix the page." }),
    finishFails: false as boolean | string, hidden: false, inactive: false,
    pass(ms: number) { for (const [k, [t, fn]] of [...w.timers]) if (t <= ms) { w.timers.delete(k); fn(); } },
  };
  let ids = 0;
  const deps: Deps = {
    canRecord: () => !over.noMic,
    hidden: () => w.hidden,
    inactive: () => w.inactive,
    async mic(hear, gone) {
      w.opened++;
      if (over.denied) throw Object.assign(new Error("x"), { name: over.denied });
      w.hear = hear; w.gone = gone; w.micOpen++;
      return { close() { w.micOpen--; } };
    },
    newId: () => `id${++ids}`,
    async start(id) { w.started.push(id); return over.start ? over.start(id) : { id, max_seconds: 60, bound_by: "recording" }; },
    async finish(id) { if (w.finishFails) throw typeof w.finishFails === "string" ? refusal("No such recording", 404, w.finishFails) : refusal("Network error", 0); w.finished.push(id); },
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

test("at the limit it stops by itself, keeps all it has", async () => {
  const { w, v } = await speaking({}, 59.95);
  w.hear(sound(0.1), 0.5);
  assert.equal(w.micOpen, 0);
  await tick();
  assert.equal(w.sent[0][1], 60.05, "the bridge takes a last chunk that runs over");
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

const lost = [refusal("Network error", 0), refusal("Bad Gateway", 502), refusal("HTTP 524", 524), refusal("KeyError: 'x'", 500)];

test("the start's answer got lost: the sound is kept, and Try again asks to be let in first", async () => {
  for (const e of lost) {
    const none = rig({ start: async () => { throw e; } });
    none.v.press(OK); await tick();
    assert.equal(none.v.phase, "off", "with nothing said yet there is nothing to keep");
    assert.match(none.v.note!.text, /connection/);
    let fails = true, fail = (_: unknown) => {};
    const r = rig({ start: (id) => fails ? new Promise((_ok, no) => { fail = no; }) : Promise.resolve({ id, max_seconds: 60, bound_by: "recording" }) });
    r.v.press(OK); await tick();
    r.w.hear(sound(2), 0.5);
    fail(e); await tick();
    assert.equal(r.v.phase, "stuck");
    assert.match(r.v.message, /connection/);
    assert.equal(r.w.micOpen, 0);
    assert.deepEqual(r.w.finished, ["id1"], "it may have been let in all the same, so its end is reported");
    fails = false;
    r.v.retry(); await tick();
    assert.deepEqual(r.w.started, ["id1", "id2"]);
    assert.deepEqual(r.w.sent, [["id2", 2]]);
    assert.deepEqual(r.w.landed, [["A", "Fix the page."]]);
  }
});

test("a lost start that the bridge doesn't know yet stays noted: it may still get there", async () => {
  for (const [finishFails, status, stays] of [["gone", 524, true], [true, 0, true], [false, 502, false]] as const) {
    const r = rig({ start: async () => { throw refusal("x", status); } });
    r.w.finishFails = finishFails;
    r.v.press(OK); await tick();
    assert.equal("id1" in r.w.notes, stays);
  }
});

test("only the bridge's own refusal drops the note", async () => {
  for (const [status, code] of [[429, "limit"], [500, "address"], [400, undefined], [401, undefined], [403, undefined], [404, undefined]] as const) {
    const r = rig({ start: async () => { throw refusal("x", status, code); } });
    r.v.press(OK); await tick();
    assert.deepEqual([r.w.notes, r.w.finished, r.v.phase], [{}, [], "off"]);
  }
});

test("let in anew for less than it is long: nothing is cut, that time is freed, and the limit is named", async () => {
  for (const [bound_by, says] of [["daily", /0:20.*today's limit leaves 0:10.*dashboard's Settings/], ["monthly", /this month's limit/], ["recording", /one recording/]] as const) {
    let max = 60;
    const r = await speaking({ start: async (id: string) => ({ id, max_seconds: max, bound_by }) }, 20), { w, v } = r;
    w.answer = async () => { throw refusal("Network error", 0); };
    await letGo(r);
    w.answer = async () => { if (w.sent.at(-1)![0] === "id1") throw refusal("done", 409, "done"); return { text: "All of it." }; };
    max = 10;
    for (const id of ["id2", "id3"]) {
      v.retry(); await tick();
      assert.equal(v.phase, "stuck");
      assert.match(v.message, says);
      assert.equal(w.finished.at(-1), id);
      assert.deepEqual(w.notes, {});
    }
    assert.ok(w.sent.every((s) => s[1] === 20));
    max = 30;
    v.retry(); await tick();
    assert.deepEqual(w.sent.at(-1), ["id4", 20], "raised meanwhile, all of it goes");
    assert.deepEqual(w.landed, [["A", "All of it."]]);
  }
});

test("a first grant shorter than what was already said cuts nothing either", async () => {
  let ok = (_: LetIn) => {};
  const r = rig({ start: () => new Promise((y) => { ok = y; }) });
  r.v.press(OK); await tick();
  r.w.hear(sound(20), 0.5);
  ok({ id: "id1", max_seconds: 10, bound_by: "daily" }); await tick();
  r.w.hear(sound(0.1), 0.5); await tick();
  assert.equal(r.v.phase, "stuck");
  assert.deepEqual([r.w.sent, r.w.finished], [[], ["id1"]]);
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

function shelf(broken = false) {
  const kept: Record<string, string> = {};
  const no = () => { throw new Error("denied"); };
  return { kept, getItem: (k: string) => broken ? no() : kept[k] ?? null, setItem: (k: string, v: string) => { if (broken) no(); kept[k] = v; } };
}

test("words wait for their own chat, outlive the page, and are handed over once", () => {
  for (const broken of [false, true]) {
    const s = shelf(broken), a = new Waiting(() => s);
    a.add("A", "Then test it."); a.add("B", "Other."); a.add("A", "And ship.");
    assert.equal(a.take("C", "x"), null);
    assert.equal(a.take(null, "x"), null);
    const next = broken ? a : new Waiting(() => s);       // the app was closed and opened again
    assert.equal(next.take("A", "Fix it."), "Fix it. Then test it. And ship.");
    assert.equal(next.take("A", "Fix it."), null);
    assert.equal(a.take("A", ""), null, "nor in another window");
    assert.equal(next.take("B", ""), "Other.");
  }
  const s = shelf();
  for (const junk of ["{", "{}", "[1,null]", '[{"session":"A"}]']) assert.equal(new Waiting(() => ({ ...s, getItem: () => junk })).take("A", ""), null);
  const w = new Waiting(() => { throw new Error("no localStorage at all"); });
  w.add("A", "Kept.");
  assert.equal(w.take("A", ""), "Kept.");
});

test("sending takes out what was sent and leaves what came meanwhile", () => {
  assert.equal(afterSend("fix it", "fix it"), "");
  assert.equal(afterSend(" fix it \n", "fix it"), "");
  assert.equal(afterSend("fix it Then test it.", "fix it"), "Then test it.");
  assert.equal(afterSend("fix its tests", "fix it"), "fix its tests", "changed: all of it stays");
  assert.equal(afterSend("something else", "fix it"), "something else");
});

test("words that landed without a space stay, and what was sent before them goes", () => {
  const put = (before: string, text: string) => {
    const at = shelf();
    const w = new Waiting(() => at);
    w.add("A", text);
    return { before, after: w.take("A", before)! };
  };
  const zh = put("修复登录页面", "然后运行测试");
  assert.equal(zh.after, "修复登录页面然后运行测试", "no space between them");
  assert.equal(afterSend(zh.after, "修复登录页面", [zh]), "然后运行测试");
  const at = put("look at @", "the login page");
  assert.equal(afterSend(at.after, "look at @", [at]), "the login page");
  assert.equal(afterSend(at.after + " now", "look at @", [at]), "the login page now", "and what you typed behind them");
  const two = put(zh.after, "再提交");
  assert.equal(afterSend(two.after, "修复登录页面", [zh, two]), "然后运行测试再提交");
  assert.equal(afterSend("look at @them", "look at @", [at]), "look at @them", "your own edit is no landing");
  assert.equal(afterSend("修复登录页面吧", "修复登录页面", [zh]), "修复登录页面吧");
});

test("rubbish in the open-recordings note reads as none", () => {
  for (const raw of [null, "", "{", "null", "7", '"x"', "true", "[1,2]", '{"a":null}', '{"a":"1"}', '{"a":{}}'])
    assert.deepEqual(notesIn(raw), {}, String(raw));
  assert.deepEqual(notesIn('{"a":5,"b":"x","c":7}'), { a: 5, c: 7 }, "one bad entry doesn't lose the others");
  const n = notesIn("null");
  n.x = 1;
  assert.deepEqual(n, { x: 1 }, "and a new one can be noted");
});

test("rubbish where the waiting words are kept doesn't stop new ones", () => {
  for (const raw of ["{", "null", "7", '"x"', "{}", "[1,null,[],\"x\"]", '[{"session":"A"},{"session":1,"text":"x"},{"session":"A","text":{}}]']) {
    const at = shelf();
    at.setItem("miniapp:voice-waiting:v1", raw);
    const w = new Waiting(() => at);
    assert.equal(w.take("A", "draft"), null, raw);
    w.add("A", "words");
    assert.equal(w.take("A", "draft"), "draft words", raw);
  }
});

test("a covered message box stops it, and says so until read", async () => {
  const { w, v } = await speaking();
  v.gone("covered");
  assert.equal(w.micOpen, 0);
  await tick();
  assert.deepEqual(w.landed, [["A", "Fix the page."]]);
  assert.match(v.note!.text, /covered/);
  w.pass(6000);
  assert.ok(v.note, "you may still be under what covers it");
});

test("Telegram put away while the microphone opened: it looks again a moment later", async () => {
  for (const back of [false, true]) {
    const { w, v } = rig();
    v.press(OK);
    w.inactive = true;
    v.gone("app");                // the phone's own question may be what did it
    await tick();
    assert.equal(v.phase, "recording", "not ended while opening");
    w.hear(sound(1), 0.5);
    if (back) w.inactive = false;
    w.pass(AWAY_MS);
    await tick();
    assert.equal(w.micOpen, back ? 1 : 0);
    assert.deepEqual(w.landed, back ? [] : [["A", "Fix the page."]]);
  }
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
  w.hidden = true;
  v.gone("app");
  w.hidden = false;
  await tick();
  assert.equal(v.phase, "recording");
  assert.equal(w.micOpen, 1);
});

test("left while the microphone is still opening: it never records out of sight", async () => {
  for (const why of ["page", "app"] as const) {
    const { w, v } = rig();
    v.press(OK);
    w.hidden = why === "app";
    v.gone(why);
    await tick();
    assert.deepEqual([v.phase, w.micOpen, w.started], ["off", 0, []]);
    if (why === "app") assert.match(v.note!.text, /out of sight/);
  }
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

test("the one that waits here for Try again isn't one of them, however long the page slept", async () => {
  const r = await speaking(), { w, v } = r;
  w.answer = async () => { throw refusal("Network error", 0); };
  await letGo(r);
  assert.deepEqual([v.phase, v.holds], ["stuck", "id1"]);
  assert.deepEqual(leftOpen({ id1: 0, old: 0 }, QUIET_MS * 5, v.holds), ["old"]);
  v.cancel();
  assert.equal(v.holds, null);
});

