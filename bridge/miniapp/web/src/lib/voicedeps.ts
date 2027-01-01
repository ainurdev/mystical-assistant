/* The phone and the bridge under the microphone (lib/voice): the sound itself, the calls, and the
   note of which recordings are open, for a page that never came back. */

import { api } from "./api";
import { telegramInactive } from "./telegram";
import { RATE, downsampler } from "../../../../../shared/dictation/recorder.ts";
import { QUIET_MS, leftOpen, notesIn, type Deps } from "./voice";

const OPEN_KEY = "miniapp:voice-open:v1";
function notes(): Record<string, number> {
  try { return notesIn(localStorage.getItem(OPEN_KEY)); } catch { return {}; }
}
const note: Deps["note"] = (id, open) => {
  const n = notes();
  if (open) n[id] = Date.now(); else delete n[id];
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* then the bridge keeps its time held */ }
};

let again: ReturnType<typeof setTimeout> | undefined;
/** End the recordings a crashed or closed page never did, so their time stops being held. One that
 *  was touched a moment ago may still be another window's: looked at again once it can't be. `here`:
 *  the one this page still has. A page that slept only stopped noting it, and its end would have the
 *  bridge forget words that are paid for. */
export async function sweep(here: () => string | null): Promise<void> {
  clearTimeout(again);
  for (const id of leftOpen(notes(), Date.now(), here())) {
    try { await api.dictationFinish(id, true); note(id, false); }
    catch (e) { if ((e as { data?: { code?: string } }).data?.code === "gone") note(id, false); }   // else said again next time
  }
  clearTimeout(again);
  if (Object.keys(notes()).length) again = setTimeout(() => void sweep(here), QUIET_MS + 1000);
}

// The dashboard's own (its lib/micdeps): a tenth of a second at a time, off the page's thread.
const WORKLET = `registerProcessor("hear", class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(Math.round(sampleRate / 10)); this.n = 0; }
  process(inputs) {
    const c = inputs[0][0];
    if (c) for (let i = 0; i < c.length; i++) {
      this.b[this.n++] = c[i];
      if (this.n === this.b.length) { this.port.postMessage(this.b.slice()); this.n = 0; }
    }
    return true;
  }
});`;

const mic: Deps["mic"] = async (hear, gone) => {
  // Made before the first await, while this is still your press: a phone may keep a later one silent.
  let ctx: AudioContext | null = null;
  try { ctx = new AudioContext({ sampleRate: RATE }); } catch { /* made below, at its own rate */ }
  void ctx?.resume().catch(() => {});
  let stream: MediaStream | null = null;
  const close = () => {
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    if (ctx) { ctx.onstatechange = null; if (ctx.state !== "closed") void ctx.close(); }
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    let src: MediaStreamAudioSourceNode;
    // The browser's own resampler is the better one; some won't join a microphone to a context of another rate.
    try { if (!ctx) throw new Error(); src = ctx.createMediaStreamSource(stream); }
    catch { void ctx?.close(); ctx = new AudioContext(); src = ctx.createMediaStreamSource(stream); }
    const on = ctx, url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try { await on.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    const node = new AudioWorkletNode(on, "hear", { numberOfOutputs: 0 });
    const down = downsampler(on.sampleRate);
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      let sum = 0;
      for (const v of e.data) sum += v * v;
      hear(down(e.data), Math.min(1, Math.sqrt(sum / e.data.length) * 6));
    };
    stream.getAudioTracks()[0].onended = gone;
    src.connect(node);
    // Not waited for: a phone that never lets it run is told by the silence (lib/voice SILENT_MS).
    const run = () => { if (on.state !== "running" && on.state !== "closed") void on.resume().catch(() => {}); };
    on.onstatechange = run;
    run();
    return { close: () => { node.port.onmessage = null; close(); } };
  } catch (e) {
    close();
    throw e;
  }
};

export const phoneDeps: Omit<Deps, "land"> = {
  mic, note,
  canRecord: () => !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== "undefined",
  hidden: () => document.hidden,
  inactive: telegramInactive,
  newId: () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(""),
  start: (id) => api.dictationStart(id),
  finish: (id) => api.dictationFinish(id),
  transcribe: (id, pcm, signal) => api.dictationTranscribe(id, pcm, signal),
  after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
};
