/* The browser and the bridge under a microphone (lib/mic): the sound itself, the socket, the calls,
   and the note of which recordings are open, for a page that never came back. */

import { api } from "../api";
import { setAllowed } from "./mic";
import { RATE, downsampler, leftOpen, type Deps, type SocketLike } from "../../../../../shared/dictation/recorder.ts";

const OPEN_KEY = "hud-voice-open";
function notes(): Record<string, { s: number; at: number }> {
  try { return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}") as Record<string, { s: number; at: number }>; } catch { return {}; }
}
function keep(n: Record<string, { s: number; at: number }>) {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* then the bridge keeps its time held */ }
}
const note: Deps["note"] = (id, seconds) => {
  const n = notes();
  if (seconds === null) delete n[id]; else n[id] = { s: seconds, at: Date.now() };
  keep(n);
};
/** Report the recordings a crashed or closed page never did, so their time stops being held. */
export async function sweep(): Promise<void> {
  for (const { id, seconds } of leftOpen(notes(), Date.now())) {
    try { await api.dictationFinish(id, seconds, true); note(id, null); } catch { /* the next page says it: one machine away doesn't hold up the rest */ }
  }
}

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
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let ctx: AudioContext | null = null;
  const close = () => { stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); if (ctx) { ctx.onstatechange = null; if (ctx.state !== "closed") void ctx.close(); } };
  try {
    setAllowed(true);
    let src: MediaStreamAudioSourceNode;
    // The browser's own resampler is the better one; Firefox won't join a microphone to a context of another rate.
    try { ctx = new AudioContext({ sampleRate: RATE }); src = ctx.createMediaStreamSource(stream); }
    catch { void ctx?.close(); ctx = new AudioContext(); src = ctx.createMediaStreamSource(stream); }
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    const node = new AudioWorkletNode(ctx, "hear", { numberOfOutputs: 0 });
    const down = downsampler(ctx.sampleRate);
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      let sum = 0;
      for (const v of e.data) sum += v * v;
      hear(down(e.data), Math.min(1, Math.sqrt(sum / e.data.length) * 6));
    };
    stream.getAudioTracks()[0].onended = () => gone();
    src.connect(node);
    if (ctx.state === "suspended") await ctx.resume();
    // In the background a browser may pause the sound; a recording that goes on there asks for it back.
    const on = ctx;
    on.onstatechange = () => { if (on.state !== "running" && on.state !== "closed") void on.resume().catch(() => {}); };
    return { close: () => { node.port.onmessage = null; close(); } };
  } catch (e) {
    close();
    throw e;
  }
};

export const browserDeps: Deps = {
  mic, note,
  start: (of) => api.dictationStart(of).catch((e: Error & { data?: { maybe?: string } }) => {
    if (e.data?.maybe) note(e.data.maybe, 0);      // if nobody tries again, the next page ends it
    throw e;
  }),
  finish: (id, s) => api.dictationFinish(id, s),
  transcribe: (id, pcm, clean, signal) => api.dictationTranscribe(id, pcm, clean, signal),
  socket: (url) => new WebSocket(url) as SocketLike,
  after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
};
