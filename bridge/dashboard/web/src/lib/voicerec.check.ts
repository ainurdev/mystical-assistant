// Run: node --experimental-strip-types src/lib/voicerec.check.ts  (from web/)
//
// One recording end to end with a made-up microphone, bridge and socket: nothing is lost while it
// connects, every way of ending keeps or drops the right words, the microphone is always let go,
// and only a recording you finished yourself may be sent.
import assert from "node:assert";
import { test } from "node:test";
import { permissionAnswer } from "./voiceanswer.ts";
import { RATE, Recorder, TAIL_MS, downsampler, leftOpen, mayAutoSend, micWords, type Deps, type End, type StartAnswer } from "./voicerec.ts";

const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const sound = (s: number) => new Int16Array(RATE * s).fill(7);

function rig(over: Partial<StartAnswer> & { refuse?: { message: string; data?: object }; denied?: string; clean?: boolean } = {}) {
  const w = {
    hear: (_: Int16Array, _l: number) => {}, gone: () => {}, micOpen: 0, started: 0, finished: [] as [string, number][],
    out: [] as { audio_base_64: string; commit: boolean }[], closed: false, notes: {} as Record<string, number>,
    timers: new Map<number, [number, () => void]>(), n: 0, partial: [] as string[], settled: [] as string[], ends: [] as End[],
    batches: [] as number[], asked: [] as boolean[], batch: async (): Promise<{ text: string }> => ({ text: "Whole thing." }),
    ws: null as null | { onmessage: ((e: { data: unknown }) => void) | null; onclose: ((e?: unknown) => void) | null },
    say(kind: string, more: object = {}) { this.ws!.onmessage?.({ data: JSON.stringify({ message_type: kind, ...more }) }); },
    pass(ms: number) { for (const [k, [t, fn]] of [...w.timers]) if (t <= ms) { w.timers.delete(k); fn(); } },
  };
  const deps: Deps = {
    async mic(hear, gone) {
      if (over.denied) throw Object.assign(new Error("x"), { name: over.denied });
      w.hear = hear; w.gone = gone; w.micOpen++;
      return { close() { w.micOpen--; } };
    },
    async start(of) {
      w.started++; w.asked.push(of.clean);
      if (over.refuse) throw Object.assign(new Error(over.refuse.message), { data: over.refuse.data });
      return { id: "r1", mode: "live", max_seconds: 60, bound_by: "recording", url: "ws://x", ...over };
    },
    async finish(id, s) { w.finished.push([id, s]); },
    async transcribe(_id, pcm, clean) { w.asked.push(clean); w.batches.push(pcm.length / RATE); return w.batch(); },
    socket() {
      const ws = { send(s: string) { w.out.push(JSON.parse(s)); }, close() { w.closed = true; }, onmessage: null, onclose: null, onerror: null };
      w.ws = ws;
      return ws;
    },
    note(id, s) { if (s === null) delete w.notes[id]; else w.notes[id] = s; },
    after(ms, fn) { const k = w.n++; w.timers.set(k, [ms, fn]); return () => { w.timers.delete(k); }; },
  };
  const rec = new Recorder(deps, { partial: (t) => w.partial.push(t), settled: (t) => w.settled.push(t), ended: (e) => w.ends.push(e), changed() {} }, { clean: !!over.clean, session: "s1" });
  return { w, rec };
}
/** Let go, and the last syllable's moment with it. */
const letGo = (r: { rec: Recorder; w: { pass(ms: number): void } }) => { r.rec.finish(); r.w.pass(TAIL_MS); };
async function speaking(over = {}) {
  const r = rig(over);
  await r.rec.arm();
  void r.rec.begin();
  await tick();
  if (r.w.ws) r.w.say("session_started");
  return r;
}

test("sound from before the socket opened is sent, in order, a second at most at a time", async () => {
  const { w, rec } = rig();
  await rec.arm();
  w.hear(sound(1.5), 0.2);
  assert.equal(w.started, 0, "nothing asked of the bridge before the hold is a real one");
  void rec.begin();
  await tick();
  w.hear(sound(0.5), 0.2);
  assert.equal(w.out.length, 0);
  w.say("session_started");
  assert.equal(w.out.length, 2);
  assert.ok(!w.out[0].commit);
});

test("partials are passed on, settled words pile up, finish settles the last ones", async () => {
  const { w, rec } = await speaking();
  w.hear(sound(3), 0.2);
  w.say("partial_transcript", { text: "fix the" });
  w.say("partial_transcript", { text: "" });
  w.say("committed_transcript", { text: "Fix the page." });
  w.say("partial_transcript", { text: "then run" });
  letGo({ rec, w });
  assert.equal(w.micOpen, 0, "the microphone is let go at once");
  assert.ok(w.out.at(-1)!.commit);
  assert.equal(w.ends.length, 0, "it waits for the last words");
  w.say("committed_transcript", { text: "Then run the tests." });
  w.pass(250);
  assert.deepEqual(w.partial, ["fix the", "then run"]);
  assert.deepEqual(w.ends[0], { why: "finished", text: "Fix the page. Then run the tests.", mode: "live", code: undefined, message: undefined });
  assert.deepEqual(w.finished, [["r1", 3]]);
  await tick();
  assert.deepEqual(w.notes, {});
});

test("no answer to the last commit: it gets quiet to settle on, then gives up without sending", async () => {
  const { w, rec } = await speaking();
  w.hear(sound(3), 0.2);
  w.say("partial_transcript", { text: "half a" });
  letGo({ rec, w });
  const before = w.out.length;
  w.pass(1200);
  assert.equal(w.out.length - before, 4);
  w.pass(5000);
  assert.equal(w.ends[0].why, "lost");
  assert.equal(w.ends[0].text, "half a", "words on show stay");
});

test("let go while still connecting: the words still come", async () => {
  const { w, rec } = rig();
  await rec.arm();
  w.hear(sound(1), 0.2);
  void rec.begin();
  letGo({ rec, w });
  await tick();
  w.say("session_started");
  assert.equal(w.out.length, 2);
  w.say("committed_transcript", { text: "Yes." });
  w.pass(250);
  assert.equal(w.ends[0].why, "finished");
  assert.equal(w.ends[0].text, "Yes.");
});

test("the last syllable is heard after you let go, and no longer than that", async () => {
  const { w, rec } = await speaking();
  w.hear(sound(1), 0.2);
  rec.finish();
  assert.equal(w.micOpen, 1);
  w.hear(sound(0.2), 0.2);
  rec.finish();
  w.pass(TAIL_MS);
  assert.equal(w.micOpen, 0);
  w.hear(sound(0.2), 0.2);
  w.say("committed_transcript", { text: "Done." });
  w.pass(250);
  assert.deepEqual(w.finished, [["r1", 1.2]]);
});

test("a lost line keeps the words, and a late one is not heard", async () => {
  const { w } = await speaking();
  w.hear(sound(2), 0.2);
  w.say("committed_transcript", { text: "One." });
  w.say("partial_transcript", { text: "two" });
  const late = w.ws!.onmessage!;
  w.ws!.onclose!();
  assert.deepEqual([w.ends[0].why, w.ends[0].text, w.micOpen], ["lost", "One. two", 0]);
  late({ data: JSON.stringify({ message_type: "committed_transcript", text: "Ghost." }) });
  assert.deepEqual(w.settled, ["One.", "two"]);
  assert.equal(w.ends.length, 1);
});

test("credit gone mid-way says so", async () => {
  const { w } = await speaking();
  w.say("quota_exceeded", { error: "secret details" });
  assert.equal(w.ends[0].code, "no_credit");
  assert.ok(!w.ends[0].message!.includes("secret"));
});

test("the length runs out: it stops a little early and is no finish of yours", async () => {
  const { w } = await speaking({ max_seconds: 10 });
  for (let i = 0; i < 8; i++) w.hear(sound(1), 0.2);
  assert.equal(w.micOpen, 0);
  w.say("committed_transcript", { text: "Long." });
  w.pass(250);
  assert.equal(w.ends[0].why, "limit");
  assert.ok(w.finished[0][1] <= 10);
});

test("cancel gives its words back to nobody", async () => {
  const { w, rec } = await speaking();
  w.hear(sound(1), 0.2);
  w.say("committed_transcript", { text: "Never mind." });
  rec.cancel();
  assert.deepEqual([w.ends[0].why, w.ends[0].text, w.micOpen, w.closed], ["cancelled", "", 0, true]);
  assert.equal(w.finished.length, 1);
});

test("a tap asks the bridge for nothing; one let go before the bridge answered holds nothing", async () => {
  const a = rig();
  await a.rec.arm();
  a.rec.drop();
  assert.deepEqual([a.w.started, a.w.micOpen], [0, 0]);
  const b = rig();
  await b.rec.arm();
  void b.rec.begin();
  b.rec.cancel();
  await tick();
  assert.deepEqual(b.w.finished, [["r1", 0]]);
  assert.equal(b.w.ws, null);
});

test("a microphone that opens after the end is let go", async () => {
  const { w, rec } = rig();
  const opening = rec.arm();
  rec.drop();
  await opening;
  assert.equal(w.micOpen, 0);
});

test("blocked, missing, busy and unplugged microphones", async () => {
  assert.equal(micWords({ name: "NotAllowedError" }).code, "denied");
  assert.equal(micWords({ name: "NotFoundError" }).code, "missing");
  assert.equal(micWords({ name: "NotReadableError" }).code, "broken");
  const no = rig({ denied: "NotAllowedError" });
  await no.rec.arm();
  assert.deepEqual([no.w.ends[0].why, no.w.ends[0].code], ["failed", "denied"]);
  const { w } = await speaking();
  w.hear(sound(1), 0.2);
  w.gone();
  w.say("committed_transcript", { text: "Kept." });
  w.pass(250);
  assert.deepEqual([w.ends[0].why, w.ends[0].text], ["lost", "Kept."]);
});

test("refused by the bridge: its words, its code, no microphone", async () => {
  const { w } = await speaking({ refuse: { message: "You've used your 30 minutes", data: { code: "limit" } } });
  assert.deepEqual([w.ends[0].why, w.ends[0].message, w.micOpen], ["limit", "You've used your 30 minutes", 0]);
});

test("batch: written out after the end, all of it", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined });
  w.hear(sound(1), 0.2); w.hear(sound(2), 0.2);
  letGo({ rec, w });
  assert.equal(rec.phase, "writing");
  await tick();
  assert.deepEqual(w.batches, [3]);
  assert.deepEqual(w.asked, [false, false]);
  assert.deepEqual([w.ends[0].why, w.ends[0].text], ["finished", "Whole thing."]);
});

test("batch: a failure keeps the recording; tried again it is no longer one that sends itself", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined });
  w.hear(sound(2), 0.2);
  w.batch = async () => { throw new Error("Couldn't reach ElevenLabs."); };
  letGo({ rec, w });
  await tick();
  assert.deepEqual([rec.phase, rec.message, w.ends.length], ["stuck", "Couldn't reach ElevenLabs.", 0]);
  w.batch = async () => ({ text: "Got it." });
  rec.retry();
  await tick();
  assert.deepEqual(w.batches, [2, 2]);
  assert.deepEqual([w.ends[0].why, w.ends[0].text], ["interrupted", "Got it."]);
});

test("batch: cancelled while it is written out, its late words are dropped", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined });
  w.hear(sound(2), 0.2);
  let answer = (_: { text: string }) => {};
  w.batch = () => new Promise((r) => { answer = r; });
  letGo({ rec, w });
  rec.cancel();
  answer({ text: "Late." });
  await tick();
  assert.deepEqual(w.settled, []);
  assert.equal(w.ends.length, 1);
});

test("live: hesitation sounds are left out of partials and settled words, on this recording's own text", async () => {
  const { w, rec } = await speaking({ clean: true, leave_out: "auto" });
  assert.deepEqual(w.asked, [true]);
  w.hear(sound(3), 0.2);
  w.say("partial_transcript", { text: "Please implement for, uh" });
  w.say("committed_transcript", { text: "Please implement for, uh, Telegram voice message." });
  w.say("partial_transcript", { text: "Um, fast" });          // no English word in it: the last stretch had some
  letGo({ rec, w });
  w.say("committed_transcript", { text: "Um, fast." });
  w.pass(250);
  assert.deepEqual(w.partial, ["Please implement for", "Fast"]);
  assert.deepEqual(w.settled, ["Please implement for Telegram voice message.", "Fast."]);
  assert.equal(w.ends[0].text, "Please implement for Telegram voice message. Fast.");
});

test("live: words that never settled are tidied too, and another language keeps its own", async () => {
  const { w } = await speaking({ clean: true, leave_out: "de" });
  w.say("partial_transcript", { text: "er kommt, uh, um vier" });
  w.ws!.onclose!();
  assert.deepEqual([w.ends[0].why, w.ends[0].text], ["lost", "er kommt, um vier"]);
});

test("a recording of nothing but sounds adds nothing and never sends itself", async () => {
  const { w, rec } = await speaking({ clean: true, leave_out: "auto" });
  w.hear(sound(2), 0.2);
  w.say("partial_transcript", { text: "Um" });
  letGo({ rec, w });
  w.say("committed_transcript", { text: "Um, uh... hmm." });
  w.pass(250);
  assert.deepEqual([w.settled, w.ends[0].why, w.ends[0].text], [[""], "finished", ""]);
  assert.ok(!mayAutoSend(w.ends[0], true, { asked: false, sameChat: true }));
});

test("every word stays when the setting is off, and when the place didn't ask, whatever the bridge says", async () => {
  for (const over of [{ clean: true }, { leave_out: "en" }]) {
    const { w, rec } = await speaking(over);
    w.say("partial_transcript", { text: "uh, allow" });
    w.say("committed_transcript", { text: "Uh, allow." });
    letGo({ rec, w });
    w.pass(250);
    assert.deepEqual([w.partial, w.ends[0].text], [["uh, allow"], "Uh, allow."]);
    assert.equal(permissionAnswer(w.ends[0].text), null, "an unclear phrase isn't tidied into an allowed one");
  }
});

test("only a recording you finished, whole, here, with nothing asked, sends itself", () => {
  const e: End = { why: "finished", text: "Go.", mode: "live" }, here = { asked: false, sameChat: true };
  assert.ok(mayAutoSend(e, true, here));
  assert.ok(!mayAutoSend(e, false, here), "off");
  assert.ok(!mayAutoSend({ ...e, text: "  " }, true, here), "nothing heard");
  assert.ok(!mayAutoSend(e, true, { ...here, asked: true }), "a card waits");
  assert.ok(!mayAutoSend(e, true, { ...here, sameChat: false }), "another chat");
  for (const why of ["cancelled", "interrupted", "limit", "lost", "failed", "moved"] as const) assert.ok(!mayAutoSend({ ...e, why }, true, here), why);
});

test("a recording another page left is reported once it has been silent a while", () => {
  const notes = { old: { s: 40, at: 0 }, now: { s: 5, at: 990_000 } };
  assert.deepEqual(leftOpen(notes, 1_000_000), [{ id: "old", seconds: 55 }]);
});

test("48 kHz becomes 16 kHz the same whatever the pieces", () => {
  const f = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 30));
  const whole = downsampler(48000)(f), d = downsampler(48000);
  const parts = [...d(f.subarray(0, 1000)), ...d(f.subarray(1000, 1001)), ...d(f.subarray(1001))];
  assert.equal(whole.length, 1600);
  assert.deepEqual(parts, [...whole]);
  assert.equal(downsampler(44100)(new Float32Array(44100)).length, 16000);
});

test("it says which chat it is for, and whose key and time it runs on", async () => {
  const usage = { today: {}, month: {} } as never;
  const { rec } = await speaking({ where: { id: "n1", name: "Arda" }, usage });
  assert.deepEqual([rec.where, rec.usage, rec.note], ["Arda", usage, ""]);
  assert.equal((await speaking({ note: "Arda doesn't answer." })).rec.note, "Arda doesn't answer.");
});
