// Run: node --experimental-strip-types src/lib/mic.check.ts  (from web/)
//
// The button and the recording together, going to another window and back: it records on there,
// ends by its limit at the latest, and what it may send afterwards.
import assert from "node:assert";
import { test } from "node:test";
import type { End } from "../../../../../shared/dictation/recorder.ts";

Object.assign(globalThis, { window: globalThis, location: { search: "", hash: "" } });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia() {} }, userAgent: "" } });
const store: Record<string, string> = { "hud-mic-ok": "1" };
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } } });
const { Mic } = await import("./mic.ts");
const { HOLD_MS } = await import("./holdgesture.ts");
const { RATE, TAIL_MS, mayAutoSend } = await import("../../../../../shared/dictation/recorder.ts");

const real = (ms: number) => new Promise((r) => setTimeout(r, ms));
function rig(max = 60) {
  const w = { hear: (_: Int16Array, _l: number) => {}, open: 0, ends: [] as End[], words: [] as string[],
    ws: null as null | { onmessage: ((e: { data: unknown }) => void) | null },
    say(kind: string, text = "") { this.ws!.onmessage?.({ data: JSON.stringify({ message_type: kind, text }) }); },
    talk(s: number) { for (let i = 0; i < s; i++) this.hear(new Int16Array(RATE), 0.3); } };
  const mic = new Mic({ began() {}, partial() {}, settled: (t) => w.words.push(t), ended: (e) => w.ends.push(e) }, {
    async mic(hear) { w.hear = hear; w.open++; return { close() { w.open--; } }; },
    async start() { return { id: "r", mode: "live", max_seconds: max, bound_by: "recording", url: "ws://x" }; },
    async finish() {}, async transcribe() { return { text: "" }; }, note() {},
    socket() { const s = { send() {}, close() {}, onmessage: null, onclose: null, onerror: null }; w.ws = s; return s; },
    after(ms, fn) { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
  });
  return { w, mic };
}
async function holding(by: "pointer" | "key", max?: number) {
  const r = rig(max);
  r.mic.do({ t: "press", by, x: 0, y: 0 });
  await real(HOLD_MS + 20);
  r.w.say("session_started");
  r.w.talk(2);
  return r;
}
async function done(w: { say(k: string, t?: string): void }, text: string) { await real(TAIL_MS + 30); w.say("committed_transcript", text); await real(280); }

for (const by of ["pointer", "key"] as const) test(`the window loses the focus while held by ${by}: it records on, and finishing on return is a normal finish`, async () => {
  const { w, mic } = await holding(by);
  mic.lost();                       // blur
  mic.lost();                       // and hidden, and the pointer let go of
  assert.equal(mic.hold.at, "locked");
  assert.equal(w.ends.length, 0);
  w.talk(5);
  assert.deepEqual([w.open, Math.round(mic.rec!.seconds)], [1, 7], "still listening");
  mic.do({ t: "release" });         // seen late, on return: it means nothing now
  assert.equal(mic.hold.at, "locked");
  mic.finish();
  await done(w, "Said elsewhere.");
  assert.deepEqual([w.ends[0].why, w.ends[0].text, w.open], ["finished", "Said elsewhere.", 0]);
  const here = { asked: false, sameChat: true };
  assert.ok(mayAutoSend(w.ends[0], true, here), "auto-send on: it goes");
  assert.ok(!mayAutoSend(w.ends[0], false, here), "off: it waits in the box");
});

test("the limit is reached while you're away: it ends, keeps the words and sends nothing", async () => {
  const { w, mic } = await holding("pointer", 10);
  mic.lost();
  w.talk(9);
  assert.equal(w.open, 0, "the microphone is let go");
  w.say("committed_transcript", "Forgotten.");
  await real(280);
  assert.deepEqual([w.ends[0].why, w.words], ["limit", ["Forgotten."]]);
  assert.ok(!mayAutoSend(w.ends[0], true, { asked: false, sameChat: true }));
  assert.equal(mic.hold.at, "idle");
  assert.match(mic.note!.text, /limit/);
});

test("a card's microphone stops when you leave, held or locked, and is no finish", async () => {
  const { w, mic } = await holding("pointer");
  mic.stopsAway = true;
  mic.lost();
  w.say("committed_transcript", "Allow.");
  await real(280);
  assert.equal(w.ends[0].why, "interrupted");
});

test("another microphone starts: the first keeps its words and sends nothing", async () => {
  const a = await holding("pointer");
  const b = await holding("pointer");
  a.w.say("committed_transcript", "First.");
  await real(280);
  assert.equal(a.w.ends[0].why, "interrupted");
  assert.equal(b.w.open, 1);
  b.mic.cancel();
});
