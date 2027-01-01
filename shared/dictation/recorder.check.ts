// Run: node --test shared/dictation/recorder.check.ts
//
// One recording end to end with a made-up microphone, bridge and socket: nothing is lost while it
// connects, every way of ending keeps or drops the right words, the microphone is always let go,
// and only a recording you finished yourself may be sent.
import assert from "node:assert";
import { test } from "node:test";
import { permissionAnswer } from "./answers.ts";
import { Mic as Button } from "./mic.ts";
import { RATE, Recorder, TAIL_MS, downsampler, leftOpen, mayAutoSend, micWords, type Deps, type End, type StartAnswer } from "./recorder.ts";

const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const sound = (s: number) => new Int16Array(RATE * s).fill(7);

function rig(over: Partial<StartAnswer> & { refuse?: { message: string; data?: object }; denied?: string; clean?: boolean; edit?: boolean } = {}) {
  const w = {
    hear: (_: Int16Array, _l: number) => {}, gone: () => {}, micOpen: 0, started: 0, finished: [] as [string, number][], finishFails: false,
    out: [] as { audio_base_64: string; commit: boolean }[], closed: false, notes: {} as Record<string, number>,
    timers: new Map<number, [number, () => void]>(), n: 0, partial: [] as string[], settled: [] as string[], ends: [] as End[],
    batches: [] as number[], asked: [] as boolean[], edits: [] as boolean[], batch: async (): Promise<{ text: string; edited?: string | null }> => ({ text: "Whole thing." }),
    ids: [] as string[], whole: [] as (number | undefined)[],
    /** What the bridge says to the next starts, in place of the usual. */
    let: null as null | (() => Promise<StartAnswer>),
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
      w.started++; w.asked.push(of.clean); w.edits.push(of.edit); w.whole.push(of.seconds);
      if (w.let) return w.let();
      if (over.refuse) throw Object.assign(new Error(over.refuse.message), { data: over.refuse.data });
      return { id: "r1", mode: "live", max_seconds: 60, bound_by: "recording", url: "ws://x", ...over };
    },
    async finish(id, s) { if (w.finishFails) throw new Error("Failed to fetch"); w.finished.push([id, s]); },
    async transcribe(id, pcm, clean) { w.ids.push(id); w.asked.push(clean); w.batches.push(pcm.length / RATE); return w.batch(); },
    socket() {
      const ws = { send(s: string) { w.out.push(JSON.parse(s)); }, close() { w.closed = true; }, onmessage: null, onclose: null, onerror: null };
      w.ws = ws;
      return ws;
    },
    note(id, s) { if (s === null) delete w.notes[id]; else w.notes[id] = s; },
    after(ms, fn) { const k = w.n++; w.timers.set(k, [ms, fn]); return () => { w.timers.delete(k); }; },
  };
  const rec = new Recorder(deps, { partial: (t) => w.partial.push(t), settled: (t) => w.settled.push(t), ended: (e) => w.ends.push(e), changed() {} }, { clean: !!over.clean, edit: !!over.edit, session: "s1" });
  return { w, rec, deps };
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
  assert.ok(!w.out[0]!.commit);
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
  assert.equal(w.ends[0]!.why, "lost");
  assert.equal(w.ends[0]!.text, "half a", "words on show stay");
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
  assert.equal(w.ends[0]!.why, "finished");
  assert.equal(w.ends[0]!.text, "Yes.");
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
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text, w.micOpen], ["lost", "One. two", 0]);
  late({ data: JSON.stringify({ message_type: "committed_transcript", text: "Ghost." }) });
  assert.deepEqual(w.settled, ["One.", "two"]);
  assert.equal(w.ends.length, 1);
});

test("credit gone mid-way says so", async () => {
  const { w } = await speaking();
  w.say("quota_exceeded", { error: "secret details" });
  assert.equal(w.ends[0]!.code, "no_credit");
  assert.ok(!w.ends[0]!.message!.includes("secret"));
});

test("the length runs out: it stops a little early and is no finish of yours", async () => {
  const { w } = await speaking({ max_seconds: 10 });
  for (let i = 0; i < 8; i++) w.hear(sound(1), 0.2);
  assert.equal(w.micOpen, 0);
  w.say("committed_transcript", { text: "Long." });
  w.pass(250);
  assert.equal(w.ends[0]!.why, "limit");
  assert.ok(w.finished[0]![1] <= 10);
});

test("cancel gives its words back to nobody", async () => {
  const { w, rec } = await speaking();
  w.hear(sound(1), 0.2);
  w.say("committed_transcript", { text: "Never mind." });
  rec.cancel();
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text, w.micOpen, w.closed], ["cancelled", "", 0, true]);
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
  assert.deepEqual([no.w.ends[0]!.why, no.w.ends[0]!.code], ["failed", "denied"]);
  const { w } = await speaking();
  w.hear(sound(1), 0.2);
  w.gone();
  w.say("committed_transcript", { text: "Kept." });
  w.pass(250);
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text], ["lost", "Kept."]);
});

test("refused by the bridge: its words, its code, no microphone", async () => {
  const { w } = await speaking({ refuse: { message: "You've used your 30 minutes", data: { code: "limit" } } });
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.message, w.micOpen], ["limit", "You've used your 30 minutes", 0]);
});

test("batch: written out after the end, all of it", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined });
  w.hear(sound(1), 0.2); w.hear(sound(2), 0.2);
  letGo({ rec, w });
  assert.equal(rec.phase, "writing");
  await tick();
  assert.deepEqual(w.batches, [3]);
  assert.deepEqual(w.asked, [false, false]);
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text], ["finished", "Whole thing."]);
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
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text], ["interrupted", "Got it."]);
});

const no = (message: string, code?: string) => async () => { throw Object.assign(new Error(message), { data: code ? { code } : undefined }); };
const whole = (id: string, max_seconds = 60) => async (): Promise<StartAnswer> => ({ id, mode: "batch", max_seconds, bound_by: "recording" });

test("batch: written out, but the words are gone at the bridge too: Try again lets the same sound in anew, once and only then", async () => {
  for (const code of ["done", "gone"]) {
    const { w, rec } = await speaking({ mode: "batch", url: undefined, edit: true });
    w.hear(sound(2), 0.2);
    w.batch = no("Couldn't reach Mystical on this computer.");
    letGo({ rec, w });
    await tick();
    assert.deepEqual([rec.phase, w.started], ["stuck", 1], "never by itself");
    w.let = whole("r2");
    w.batch = async () => { if (w.ids.at(-1) === "r1") return no("That recording was already written out.", code)(); return { text: "Got it." }; };
    rec.retry();
    await tick();
    assert.deepEqual([w.ids, w.whole, w.batches], [["r1", "r1", "r2"], [undefined, 2], [2, 2, 2]], code);
    assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text, w.notes], ["interrupted", "Got it.", {}]);
  }
});

test("the start fails: what was said stays, and Try again has it written out whole", async () => {
  for (const early of [true, false]) {                       // let go before the answer, or still talking
    const { w, rec } = rig({ clean: true, edit: true });
    await rec.arm();
    w.hear(sound(1), 0.2);
    let fail = (_: Error) => {};
    w.let = () => new Promise((_, r) => { fail = r; });
    void rec.begin();
    w.hear(sound(1.5), 0.2);
    if (early) letGo({ rec, w });
    fail(new Error("Failed to fetch"));
    await tick();
    assert.deepEqual([rec.phase, rec.message, w.ends.length, w.micOpen, w.notes], ["stuck", "Failed to fetch", 0, 0, {}]);
    w.let = no("Still away.");
    rec.retry();
    await tick();
    assert.deepEqual([rec.phase, rec.message, w.batches], ["stuck", "Still away.", []]);
    w.let = whole("r2");
    rec.retry();
    await tick();
    assert.deepEqual([w.whole, w.ids, w.batches], [[undefined, 2, 2], ["r2"], [2.5]]);
    assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text], ["interrupted", "Whole thing."]);
    assert.ok(!mayAutoSend(w.ends[0]!, true, { asked: false, sameChat: true }));
  }
});

test("the start is refused by a setting: a word or two isn't kept, more is", async () => {
  for (const [s, phase] of [[0.5, "off"], [4, "stuck"]] as const) {
    const { w, rec } = rig({ edit: true });
    await rec.arm();
    w.hear(sound(s), 0.2);
    w.let = no("You've used your 30 minutes", "limit");
    void rec.begin();
    await tick();
    assert.deepEqual([rec.phase, w.ends.map((e) => e.why), w.micOpen], [phase, phase === "off" ? ["limit"] : [], 0], `${s} s`);
  }
});

test("a start that failed: thrown away or cancelled in the middle of Try again, nothing is owed", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(2), 0.2);
  w.let = no("Failed to fetch");
  void rec.begin();
  await tick();
  let answer = (_: StartAnswer) => {};
  w.let = () => new Promise((r) => { answer = r; });
  rec.retry();
  await tick();
  rec.cancel();
  answer(await whole("r2")());
  await tick();
  assert.deepEqual([w.ends.map((e) => e.why), w.finished, w.batches, w.notes], [["cancelled"], [["r2", 0]], [], {}]);
});

test("a card's recording is over when its start fails: tried again it could answer nothing", async () => {
  const { w, rec } = rig();
  await rec.arm();
  w.hear(sound(4), 0.2);
  w.let = no("Failed to fetch");
  void rec.begin();
  await tick();
  assert.deepEqual([rec.phase, w.ends[0]!.why, w.micOpen], ["off", "failed", 0]);
});

test("longer than it may be before the bridge answered: nothing is cut, its hold is freed, and Try again asks anew", async () => {
  for (const mode of ["batch", "live"] as const) {
    const { w, rec } = rig({ edit: true });
    await rec.arm();
    w.hear(sound(25), 0.2);
    w.let = async () => {
      w.let = no("This recording is 0:25 long, and only 0:20 of today's voice input is left.", "limit");
      return { id: "r1", mode, max_seconds: 20, bound_by: "daily", ...(mode === "live" && { url: "ws://x" }) };
    };
    void rec.begin();
    await tick();
    assert.deepEqual([rec.phase, rec.message.slice(0, 27), w.finished, w.micOpen, w.batches, w.ws], ["stuck", "This recording is 0:25 long", [["r1", 0]], 0, [], null], mode);
    w.let = whole("r2", 26);
    rec.retry();
    await tick();
    assert.deepEqual([w.whole, w.ids, w.batches, w.ends[0]!.text], [[undefined, 25, 25], ["r2"], [25], "Whole thing."], mode);
  }
});

for (const how of ["let in for too little", "refused", "with a line that never opened"] as const) test(`another chat opens while one waits that was ${how}: it stays, and its words go to the chat it was made in`, async () => {
  const { w, deps } = rig({ edit: true }), box = { settled: [] as string[], ends: 0 }, late: string[] = [];
  const mic = new Button({ began() {}, partial() {}, settled: (t) => box.settled.push(t), ended() { box.ends++; } }, deps, { lacks: () => null, allowed: () => true, ask: async () => {}, refused() {}, asking: "" });
  mic.edit = true;
  w.let = how === "refused" ? no("Failed to fetch") : async () => { w.let = no("Only 0:20 is left.", "limit"); return { id: "r1", mode: "live", max_seconds: how === "let in for too little" ? 20 : 60, bound_by: "daily", url: "ws://x" }; };
  mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
  await tick();
  w.hear(sound(25), 0.2);
  mic.do({ t: "held" });
  await tick();
  w.ws?.onclose!();
  assert.deepEqual([mic.stage(), mic.hold.at], ["stuck", "idle"], "no button still says Finish");
  assert.ok(mic.leave((t) => late.push(t)));
  assert.equal(mic.stage(), "stuck", "leaving throws nothing away");
  w.let = whole("r2", 26);
  mic.retry();
  await tick();
  assert.deepEqual([late, box, mic.stage()], [["Whole thing."], { settled: [], ends: 0 }, "off"]);
});

test("another chat opens while the live line is still opening: it is written out whole, for the chat it was made in", async () => {
  for (const letgo of [false, true]) {
    const { w, rec } = rig({ edit: true });
    await rec.arm();
    void rec.begin();
    await tick();
    w.hear(sound(5), 0.2);
    if (letgo) letGo({ rec, w });
    w.let = whole("r2");
    rec.away();
    await tick();
    assert.deepEqual([w.closed, w.micOpen, w.finished[0], w.whole, w.batches], [true, 0, ["r1", 0], [undefined, 5], [5]]);
    assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text, w.notes], ["moved", "Whole thing.", {}]);
  }
  const { w, rec } = await speaking({ edit: true });         // once it is open its words are on show, and stay there
  w.hear(sound(5), 0.2);
  rec.away();
  assert.deepEqual([w.ends[0]!.why, w.started], ["moved", 1]);
});

test("thrown away in the middle of Try again, and that start's answer is lost too: its time is given back", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(3), 0.2);
  w.let = no("Failed to fetch");
  void rec.begin();
  await tick();
  let lose = (_: Error) => {};
  w.let = () => new Promise((_, r) => { lose = r; });
  rec.retry();
  await tick();
  rec.cancel();
  lose(Object.assign(new Error("Away."), { data: { maybe: "lost2" } }));
  await tick();
  assert.deepEqual(w.finished, [["lost2", 0]]);
});

test("a lost start's time is given back when the recording is thrown away, and when there was hardly any", async () => {
  for (const s of [3, 0.1]) {
    const { w, rec } = rig({ edit: true });
    await rec.arm();
    w.hear(sound(s), 0.2);
    w.finishFails = s === 3;
    w.let = async () => { throw Object.assign(new Error("Away."), { data: { maybe: "lost1" } }); };
    void rec.begin();
    await tick();
    w.finishFails = false;
    rec.cancel();
    await tick();
    assert.deepEqual([...new Set(w.finished.map(String))], ["lost1,0"], `${s} s`);
  }
});

test("an answer to the start that got lost may hold the time: that goes first, and its note stays for later", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(3), 0.2);
  w.let = async () => { w.notes.lost1 = 0; throw Object.assign(new Error("Studio can't be reached."), { data: { code: "away", maybe: "lost1" } }); };
  void rec.begin();
  await tick();
  w.let = async () => { assert.deepEqual(w.finished, [["lost1", 0]], "before it asks again"); return whole("r2")(); };
  rec.retry();
  await tick();
  assert.deepEqual([w.ends[0]!.text, w.finished.map(([id]) => id)], ["Whole thing.", ["lost1", "r2"]]);
  assert.deepEqual(w.notes, { lost1: 0 }, "it may still get there, after its end");
});

test("a card's recording that reaches its limit doesn't say its words are in a box", async () => {
  for (const edit of [false, true]) {
    const { w } = await speaking({ mode: "batch", url: undefined, edit, max_seconds: 10 });
    w.hear(sound(10), 0.2);
    await tick();
    assert.deepEqual([w.ends[0]!.why, !!w.ends[0]!.message], ["limit", edit]);
  }
});

test("a card's Try again never pays a second time: it could answer nothing", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined });
  w.hear(sound(2), 0.2);
  w.batch = no("That recording was already written out.", "done");
  letGo({ rec, w });
  await tick();
  rec.retry();
  await tick();
  assert.deepEqual([rec.phase, w.started, w.ids], ["stuck", 1, ["r1", "r1"]]);
});

test("at the very edge of what it was let in for, not a piece more is heard and all of it is written out", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(20.95), 0.2);
  w.let = async () => { w.let = whole("r2", 20); return { id: "r1", mode: "batch", max_seconds: 20, bound_by: "daily" }; };
  void rec.begin();
  await tick();
  w.hear(sound(0.1), 0.2);
  assert.deepEqual([w.whole, w.ids, w.batches, w.ends[0]!.text], [[undefined, 20], ["r2"], [20.95], "Whole thing."]);
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.message], ["limit", "This recording reached its limit. Its words are in the box."], "it says why it stopped");
});

test("let go of within its last moment: its note is kept fresh while it waits, so no other page ends it", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(20.95), 0.2);
  let answer = (_: StartAnswer) => {};
  w.let = () => new Promise((r) => { answer = r; });
  void rec.begin();
  rec.finish();                                              // its last syllable is still being heard
  w.let = whole("r2", 20);
  w.batch = no("Couldn't reach Mystical on this computer.");
  answer({ id: "r1", mode: "batch", max_seconds: 20, bound_by: "daily" });
  await tick();
  assert.equal(rec.phase, "stuck");
  delete w.notes.r2;
  w.pass(20_000);
  assert.ok("r2" in w.notes);
});

test("refused as too long: Try again asks to be let in anew, so a raised limit counts", async () => {
  const { w, rec } = await speaking({ mode: "batch", url: undefined, edit: true });
  w.hear(sound(3), 0.2);
  w.batch = async () => (w.ids.at(-1) === "r1" ? no("That recording is longer than it was allowed to be.", "too_long")() : { text: "Got it." });
  letGo({ rec, w });
  await tick();
  assert.deepEqual([rec.phase, w.started], ["stuck", 1]);
  w.let = whole("r2");
  rec.retry();
  await tick();
  assert.deepEqual([w.ids, w.ends[0]!.text], [["r1", "r1", "r2"], "Got it."]);
});

test("a desktop from before this lets it in live all the same: it is said, freed, and the recording stays", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(3), 0.2);
  w.let = no("Failed to fetch");
  void rec.begin();
  await tick();
  w.let = null;                                              // the rig's own answer is a live one
  rec.retry();
  await tick();
  assert.deepEqual([rec.phase, /older Mystical/.test(rec.message), w.ws, w.batches], ["stuck", true, null, []]);
  rec.cancel();
  await tick();
  assert.deepEqual([w.finished, w.notes], [[["r1", 0]], {}]);
});

test("too long, and its hold can't be freed now: it is asked for all the same, and freed the next time", async () => {
  const { w, rec } = rig({ edit: true });
  await rec.arm();
  w.hear(sound(25), 0.2);
  w.let = async () => { w.let = no("Only 0:05 is left.", "limit"); return { id: "r1", mode: "batch", max_seconds: 20, bound_by: "daily" }; };
  w.finishFails = true;
  void rec.begin();
  await tick();
  assert.deepEqual([rec.phase, rec.message, w.started, w.notes], ["stuck", "Only 0:05 is left.", 2, { r1: 0 }]);
  w.finishFails = false;
  w.let = whole("r2", 26);
  rec.retry();
  await tick();
  assert.deepEqual([w.finished[0], w.ids, w.notes], [["r1", 0], ["r2"], {}]);
});

test("the live line never opens: no sound had left, so it stays and is written out whole", async () => {
  for (const how of ["closed", "silent", "refused"] as const) {
    const { w, rec } = rig({ edit: true });
    await rec.arm();
    void rec.begin();
    await tick();
    w.hear(sound(8), 0.2);
    if (how === "closed") w.ws!.onclose!(); else if (how === "silent") w.pass(10_000); else w.say("rate_limited", { error: "x" });
    assert.deepEqual([rec.phase, rec.message, w.ends.length, w.micOpen, w.closed], ["stuck", how === "refused" ? "ElevenLabs is busy." : "The connection was lost.", 0, 0, true], how);
    await tick();
    assert.deepEqual([w.finished, w.notes], [[["r1", 0]], {}], "nothing was sent, so its time is given back at once");
    w.let = whole("r2");
    rec.retry();
    await tick();
    assert.deepEqual([w.finished[0], w.whole, w.batches, w.ends[0]!.text, w.notes], [["r1", 0], [undefined, 8], [8], "Whole thing.", {}], how);
  }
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
  assert.equal(w.ends[0]!.text, "Please implement for Telegram voice message. Fast.");
});

test("live: words that never settled are tidied too, and another language keeps its own", async () => {
  const { w } = await speaking({ clean: true, leave_out: "de" });
  w.say("partial_transcript", { text: "er kommt, uh, um vier" });
  w.ws!.onclose!();
  assert.deepEqual([w.ends[0]!.why, w.ends[0]!.text], ["lost", "er kommt, um vier"]);
});

test("a recording of nothing but sounds adds nothing and never sends itself", async () => {
  const { w, rec } = await speaking({ clean: true, leave_out: "auto" });
  w.hear(sound(2), 0.2);
  w.say("partial_transcript", { text: "Um" });
  letGo({ rec, w });
  w.say("committed_transcript", { text: "Um, uh... hmm." });
  w.pass(250);
  assert.deepEqual([w.settled, w.ends[0]!.why, w.ends[0]!.text], [[""], "finished", ""]);
  assert.ok(!mayAutoSend(w.ends[0]!, true, { asked: false, sameChat: true }));
});

test("every word stays when the setting is off, and when the place didn't ask, whatever the bridge says", async () => {
  for (const over of [{ clean: true }, { leave_out: "en" }]) {
    const { w, rec } = await speaking(over);
    w.say("partial_transcript", { text: "uh, allow" });
    w.say("committed_transcript", { text: "Uh, allow." });
    letGo({ rec, w });
    w.pass(250);
    assert.deepEqual([w.partial, w.ends[0]!.text], [["uh, allow"], "Uh, allow."]);
    assert.equal(permissionAnswer(w.ends[0]!.text), null, "an unclear phrase isn't tidied into an allowed one");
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

// ---- clean-up after recording ----

const EDIT = { clean: true, edit: true, leave_out: "en", clean_up: true };
const yes = { asked: false, sameChat: true };
async function said(...lines: string[]) {
  const r = await speaking(EDIT);
  r.w.hear(sound(3), 0.2);
  for (const t of lines) r.w.say("committed_transcript", { text: t });
  letGo(r);
  r.w.say("committed_transcript", { text: "" });
  r.w.pass(250);
  return r;
}

test("clean-up, live: the end waits for every edit, whatever order they come in", async () => {
  const { w, rec } = await said("So, uh, fix the the page.", "Um, I mean, then test it.");
  assert.deepEqual([rec.phase, w.ends.length, w.micOpen, w.closed], ["cleaning", 0, 0, false]);
  w.pass(5000 - 1);                                          // the last words' own fallbacks change nothing
  w.say("edited_transcript", { text: "Um, I mean, then test it.", edited_text: "Then test it." });
  w.say("edited_transcript", { text: "Never said.", edited_text: "Never said." });
  assert.equal(w.ends.length, 0);
  w.say("edited_transcript", { text: "So, uh, fix the the page.", edited_text: "Fix the page, uh." });
  const e = w.ends[0]!;
  assert.deepEqual(w.settled, ["So, fix the the page.", "I mean, then test it.", ""], "the words came first as they were said");
  assert.deepEqual([e.why, e.text, e.cleaned, "uncleaned" in e], ["finished", "So, fix the the page. I mean, then test it.", ["Fix the page.", "Then test it."], false]);
  assert.ok(mayAutoSend(e, true, yes));
});

test("clean-up: an edit that never comes, is empty or is another text keeps the words, and nothing sends itself", async () => {
  const a = await said("Fix the login page.", "Then run the tests.");
  a.w.say("edited_transcript", { text: "Fix the login page.", edited_text: "Fix the login page now." });
  a.w.pass(8000);
  assert.deepEqual([a.w.ends[0]!.cleaned, a.w.ends[0]!.uncleaned], [["Fix the login page now.", null], "failed"]);
  for (const edited_text of ["", "I'm sorry, but I can't help with that request."]) {
    const { w } = await said("Fix the login page.");
    w.say("edited_transcript", { text: "Fix the login page.", edited_text });
    assert.deepEqual([w.ends[0]!.cleaned, w.ends[0]!.uncleaned, w.ends[0]!.text], [[null], "failed", "Fix the login page."]);
    assert.ok(!mayAutoSend(w.ends[0]!, true, yes));
  }
  const lost = await said("Fix the login page.");
  lost.w.ws!.onclose!();
  assert.deepEqual([lost.w.ends[0]!.why, lost.w.ends[0]!.uncleaned, lost.w.ends[0]!.message], ["finished", "failed", undefined]);
  assert.ok(!mayAutoSend(lost.w.ends[0]!, true, yes));
});

test("clean-up: not waited for, the words stay as said and aren't sent; thrown away, nothing stays", async () => {
  const a = await said("Fix it.");
  a.rec.skip();
  assert.deepEqual([a.w.ends[0]!.text, "cleaned" in a.w.ends[0]!, a.w.ends[0]!.uncleaned], ["Fix it.", false, "skipped"]);
  assert.ok(!mayAutoSend(a.w.ends[0]!, true, yes));
  const b = await said("Fix it.");
  b.rec.cancel();
  assert.deepEqual([b.w.ends[0]!.why, b.w.ends[0]!.text, "cleaned" in b.w.ends[0]!], ["cancelled", "", false]);
});

test("clean-up: words that still come while it waits are waited for too", async () => {
  const { w } = await said("One one.");
  w.say("partial_transcript", { text: "two" });
  w.say("edited_transcript", { text: "One one.", edited_text: "One." });
  assert.equal(w.ends.length, 0);
  w.say("committed_transcript", { text: "Two two." });
  w.say("edited_transcript", { text: "Two two.", edited_text: "Two." });
  assert.deepEqual([w.ends[0]!.cleaned, "uncleaned" in w.ends[0]!], [["One.", "Two."], false]);
});

test("clean-up refused before it began: the same sound goes again without it", async () => {
  const { w, rec } = rig(EDIT);
  await rec.arm();
  w.hear(sound(1), 0.2);
  void rec.begin();
  await tick();
  w.say("invalid_request", { error: "transcript_edit" });
  await tick();
  assert.deepEqual([w.edits, w.finished, w.ends.length], [[true, false], [["r1", 0]], 0]);
  w.say("session_started");
  assert.equal(w.out.length, 1);
  letGo({ rec, w });
  w.say("committed_transcript", { text: "Uh, fix it." });
  w.pass(250);
  assert.deepEqual([w.ends[0]!.text, w.ends[0]!.uncleaned, "cleaned" in w.ends[0]!], ["Fix it.", "failed", false]);
  assert.ok(!mayAutoSend(w.ends[0]!, true, yes));
});

test("clean-up of nothing but sounds waits for nothing", async () => {
  const { w } = await said("Um, uh.");
  assert.deepEqual([w.ends[0]!.text, "cleaned" in w.ends[0]!, "uncleaned" in w.ends[0]!], ["", false, false]);
});

test("clean-up, batch: both texts come at once, or the edit failed", async () => {
  for (const [edited, uncleaned] of [["Fix it.", undefined], [null, "failed"]] as const) {
    const { w, rec } = await speaking({ ...EDIT, mode: "batch", url: undefined });
    w.hear(sound(1), 0.2);
    w.batch = async () => ({ text: "So fix fix it.", edited });
    letGo({ rec, w });
    await tick();
    assert.deepEqual([w.ends[0]!.text, w.ends[0]!.cleaned, w.ends[0]!.uncleaned], ["So fix fix it.", [edited], uncleaned]);
  }
});

test("a card's recording has nothing cleaned up, whatever the bridge says", async () => {
  const { w, rec } = await speaking({ clean_up: true });
  w.say("committed_transcript", { text: "Don't, uh, allow it." });
  w.say("edited_transcript", { text: "Don't, uh, allow it.", edited_text: "Allow it." });
  letGo({ rec, w });
  w.pass(250);
  assert.deepEqual([w.edits, w.ends[0]!.text, "cleaned" in w.ends[0]!], [[false], "Don't, uh, allow it.", false]);
});
