/* The microphone in the message box: one recording at a time, from the press to its words.

   Batch only (the bridge asks for it whatever the live setting is): the sound stays in this page's
   memory until you stop, goes to the bridge once, and is let go when its words are back, when you
   cancel, or with the page. A failure keeps it for Try again. bridge/dictation.py lets it in and
   holds the limits. The dashboard's lib/voicerec and lib/mic are where the wording comes from;
   this is their batch half with a press instead of a hold, since holding a finger down in a web
   view brings up the phone's own menus.

   A recording belongs to the chat that was open at the press. Its words are handed over with that
   chat's id (`land`), and lib/chat adds them to the box only while that chat is the open one.

   Each recording is named here, not by the bridge, and noted before it is asked for: if the answer
   gets lost its time may be held already, and only its name can free it (sweep in voicedeps).

   Everything it touches comes in as `deps`, so voice.check.ts runs it without a phone. */

import { behind } from "./spokenspace.ts";

export const RATE = 16000;
/** People stop on their last syllable: it listens this much longer. */
export const TAIL_MS = 200;
/** A microphone that opened and gave nothing for this long gives nothing. */
const SILENT_MS = 5000;
/** How long nobody has to touch a recording's note before another page may end it. */
export const QUIET_MS = 60_000;
const ALIVE_MS = 15_000;

/** opening: the phone may be asking you. writing: its words are coming. stuck: it waits for Try again. */
export type Phase = "off" | "opening" | "recording" | "writing" | "stuck";
export interface Spent { seconds: number; cap_seconds: number | null; warn: boolean }
/** What of GET /api/dictation is used here (dictation.state without the key's hint). */
export interface VoiceState { key_set: boolean; settings: { enabled: boolean }; usage: { today: Spent; month: Spent } }
export interface LetIn { id: string; max_seconds: number; bound_by: string }
/** `edited`: null when the clean-up failed, absent when none was asked for. */
export interface Written { text: string; edited?: string | null }
export interface Note { text: string; tone: "info" | "err" }
export interface Deps {
  canRecord(): boolean;
  mic(hear: (pcm: Int16Array, level: number) => void, gone: () => void): Promise<{ close(): void }>;
  newId(): string;
  start(id: string): Promise<LetIn>;
  finish(id: string): Promise<unknown>;
  transcribe(id: string, pcm: Int16Array<ArrayBuffer>, signal: AbortSignal): Promise<Written>;
  /** Keep or drop the note that this recording is open. */
  note(id: string, open: boolean): void;
  land(session: string, text: string): void;
  after(ms: number, fn: () => void): () => void;
}

const INSTEAD = "Send the bot a voice note instead.";
const WORDS = {
  unsupported: `Telegram doesn't let this app use the microphone here. ${INSTEAD}`,
  denied: `The microphone is blocked. Allow it for Telegram in your phone's settings, or send the bot a voice note instead.`,
  missing: `No microphone was found. ${INSTEAD}`,
  broken: `The microphone couldn't be opened. Another app may be using it. You can also send the bot a voice note.`,
  silent: `No sound comes from the microphone. ${INSTEAD}`,
  unplugged: "The microphone went away. The words so far are in the box.",
  limit: "This recording reached its limit. Its words are in the box.",
  app: "Recording stopped, because you left the app. Its words are in the box.",
  page: "Recording stopped, because you left the chat. Its words are in the box.",
  moved: "The words from the other chat are waiting in its message box.",
  old: "The bridge on your computer is older than this button. Restart the bridge, then try again.",
  no_key: "Voice input needs your own ElevenLabs API key. Add it in the dashboard's Settings ▸ Voice.",
  off: "Voice input is off. Turn it on in the dashboard's Settings ▸ Voice.",
};
type Why = "finished" | "limit" | "unplugged" | "app" | "page" | "moved";

export function micWords(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? "";
  return /NotAllowed|Security|Permission/.test(name) ? WORDS.denied : /NotFound|Overconstrained/.test(name) ? WORDS.missing
    : /NotSupported|TypeError/.test(name) ? WORDS.unsupported : WORDS.broken;
}

const codeOf = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code;
/** A refusal in words for a phone: the bridge's own name the settings, which are on the dashboard. */
export function refusalWords(e: unknown): string {
  const { status = 0, message = "" } = e as { status?: number; message?: string };
  if (codeOf(e)) return message.replace(/\bin Settings ▸ Voice/, "in the dashboard's Settings ▸ Voice");
  if (status === 404) return WORDS.old;
  if (status === 401 || status === 403) return "Telegram's sign-in for this app ran out. Close the app and open it again.";
  return "The connection to your computer was lost.";
}

function join(chunks: Int16Array[], most: number): Int16Array<ArrayBuffer> {
  const out = new Int16Array(Math.min(most, chunks.reduce((n, c) => n + c.length, 0)));
  let at = 0;
  for (const c of chunks) { out.set(c.subarray(0, out.length - at), at); at += Math.min(c.length, out.length - at); }
  return out;
}

/** Float sound at the microphone's own rate to PCM16 at 16 kHz, in pieces: each sample is the mean
 *  of the ones it stands for, and what a piece leaves over starts the next one. */
export function downsampler(from: number): (f: Float32Array) => Int16Array {
  const ratio = from / RATE;
  let left = new Float32Array(0), skip = 0;
  return (f) => {
    const all = new Float32Array(left.length + f.length);
    all.set(left); all.set(f, left.length);
    const n = Math.max(0, Math.floor((all.length - skip) / ratio));
    const out = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(skip + i * ratio), b = Math.max(a + 1, Math.floor(skip + (i + 1) * ratio));
      let sum = 0;
      for (let j = a; j < b && j < all.length; j++) sum += all[j];
      out[i] = Math.max(-1, Math.min(1, sum / (Math.min(b, all.length) - a))) * 32767;
    }
    const end = skip + n * ratio, whole = Math.floor(end);
    left = all.slice(whole); skip = end - whole;
    return out;
  };
}

/** One press, and all that belongs to it. */
interface Take {
  session: string; chunks: Int16Array[]; seconds: number;
  id: string | null; let: LetIn | null; mic: { close(): void } | null;
  why: Why | null; tail: boolean; abort: AbortController | null; timers: Set<() => void>;
}

export class Voice {
  phase: Phase = "off";
  level = 0;
  /** Why it is stuck. */
  message = "";
  note: Note | null = null;
  private open: string | null = null;
  private take: Take | null = null;
  private unnote: (() => void) | null = null;
  private subs = new Set<() => void>();
  private n = 0;
  private deps: Deps;
  constructor(deps: Deps) { this.deps = deps; }

  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  version = () => this.n;
  private changed() { this.n++; for (const fn of [...this.subs]) fn(); }

  get seconds() { return this.take?.seconds ?? 0; }
  /** Seconds it may still listen; null until the bridge let it in. */
  get remaining(): number | null { return this.take?.let ? this.take.let.max_seconds - this.take.seconds : null; }
  get boundBy() { return this.take?.let?.bound_by ?? ""; }
  /** It was made in another chat than the one open now. */
  get away() { return !!this.take && this.take.session !== this.open; }

  /** Good news goes by itself; what you have to do something about stays till it is read. */
  say(text: string, tone: Note["tone"] = "info", stays = tone === "err") {
    this.unnote?.();
    this.unnote = null;
    this.note = text ? { text, tone } : null;
    if (text && !stays) this.unnote = this.deps.after(6000, () => this.say(""));
    this.changed();
  }

  /** The button. `state`: the voice settings as last read, "old" for a bridge without them, null while unknown. */
  press(state: VoiceState | "old" | null) {
    if (this.phase === "recording") { this.finish(); return; }
    if (this.phase === "writing") { this.say("Still writing out the last recording."); return; }
    if (this.phase !== "off" || !this.open) return;
    const why = state === "old" ? WORDS.old : state && !state.settings.enabled ? WORDS.off : state && !state.key_set ? WORDS.no_key : "";
    if (why) { this.say(why, "info", true); return; }
    if (!this.deps.canRecord()) { this.say(WORDS.unsupported, "err"); return; }
    this.say("");
    void this.listen({ session: this.open, chunks: [], seconds: 0, id: null, let: null, mic: null, why: null, tail: false, abort: null, timers: new Set() });
  }

  private async listen(t: Take) {
    this.take = t;
    this.phase = "opening";
    this.changed();
    try {
      const mic = await this.deps.mic((pcm, level) => this.heard(t, pcm, level), () => this.stop(t, "unplugged"));
      if (this.take !== t) { mic.close(); return; }
      t.mic = mic;
    } catch (e) {
      if (this.take === t) this.end(t, micWords(e), "err");
      return;
    }
    this.phase = "recording";
    this.wait(t, SILENT_MS, () => { if (!t.seconds && this.phase === "recording") this.end(t, WORDS.silent, "err"); });
    this.changed();
    try {
      await this.letIn(t);
    } catch (e) {
      if (this.take !== t) return;
      // No answer: it may hold its time all the same, so its note stays for sweep. Refused, it holds nothing.
      if (t.id && (e as { status?: number }).status) this.deps.note(t.id, false);
      t.id = null;
      this.end(t, refusalWords(e), "err");
      return;
    }
    if (this.take === t && t.why) void this.write(t);
  }

  private async letIn(t: Take) {
    const id = t.id = this.deps.newId();
    this.deps.note(id, true);
    const alive = () => this.wait(t, ALIVE_MS, () => { if (t.id === id) { this.deps.note(id, true); alive(); } });
    alive();
    const got = await this.deps.start(id);
    if (this.take !== t) { this.free(id); return; }      // cancelled meanwhile, and end() may have come too early for it
    t.let = got;
    this.changed();
  }

  private heard(t: Take, pcm: Int16Array, level: number) {
    if (this.take !== t || t.why) return;
    t.chunks.push(pcm);
    t.seconds += pcm.length / RATE;
    this.level = level;
    if (this.remaining !== null && this.remaining <= 0) this.stop(t, "limit");
    this.changed();
  }

  private wait(t: Take, ms: number, fn: () => void) {
    const off = this.deps.after(ms, () => { t.timers.delete(off); if (this.take === t) fn(); });
    t.timers.add(off);
  }

  finish() {
    const t = this.take;
    if (this.phase !== "recording" || !t || t.tail) return;
    t.tail = true;
    this.wait(t, TAIL_MS, () => this.stop(t, "finished"));
  }

  /** Stop listening, and get the words of what there is. */
  private stop(t: Take, why: Why) {
    if (this.take !== t || t.why || this.phase === "off") return;
    if (this.phase === "opening") { this.end(t, why === "unplugged" ? WORDS.broken : "", "err"); return; }
    t.why = why;
    t.mic?.close();
    t.mic = null;
    this.level = 0;
    this.phase = "writing";
    this.changed();
    if (t.let) void this.write(t);        // else once it is let in
  }

  private async write(t: Take, again = false): Promise<void> {
    const pcm = join(t.chunks, t.let!.max_seconds * RATE);
    if (pcm.length < RATE * 0.3) { this.end(t, "No words were heard."); return; }
    this.phase = "writing";
    this.message = "";
    t.abort = new AbortController();
    this.changed();
    try {
      let r: Written;
      try {
        r = await this.deps.transcribe(t.id!, pcm, t.abort.signal);
      } catch (e) {
        // Its words were made and the answer got lost on the way: nobody has them any more, so
        // your Try again pays for the same sound once more. Never by itself.
        if (this.take !== t || !again || !["done", "gone"].includes(codeOf(e) ?? "")) throw e;
        this.deps.note(t.id!, false);
        await this.letIn(t);
        if (this.take !== t) return;
        r = await this.deps.transcribe(t.id!, pcm, t.abort.signal);
      }
      if (this.take !== t) return;
      const text = (r.edited || r.text).trim(), why = t.why!;
      if (!text) { this.end(t, "No words were heard."); return; }
      this.deps.land(t.session, text);
      this.end(t, this.away ? WORDS.moved : why !== "finished" && why !== "moved" ? WORDS[why]
        : r.edited === null ? "The clean-up didn't work this time, so the words are as you said them." : "", "info", this.away || why === "limit");
    } catch (e) {
      if (this.take !== t) return;
      this.phase = "stuck";
      this.message = refusalWords(e);
      this.changed();
    }
  }

  retry = () => { if (this.phase === "stuck" && this.take) void this.write(this.take, true); };

  /** Throw it away, wherever it is. */
  cancel = () => { if (this.take) this.end(this.take, "Recording thrown away."); };

  /** Which chat is open now. A recording of another one stops, and its words follow that chat. */
  moved(session: string | null) {
    if (session === this.open) return;
    this.open = session;
    this.say("");                 // it was about the chat you left
    if (this.take && this.away) {
      if (this.phase === "opening") this.end(this.take); else this.stop(this.take, "moved");
    }
    this.changed();
  }

  /** You went out of sight of it, so it stops: nothing may record where you can't see that it does.
   *  Not while the phone asks about the microphone, which can hide the page too. */
  gone(why: "app" | "page") { if (this.take && this.phase === "recording") this.stop(this.take, why); }

  /** The page goes: let go of everything. */
  close = () => { if (this.take) this.end(this.take); };

  private free(id: string) {
    void this.deps.finish(id).then(() => this.deps.note(id, false), (e: unknown) => { if (codeOf(e) === "gone") this.deps.note(id, false); });
  }

  private end(t: Take, says = "", tone: Note["tone"] = "info", stays?: boolean) {
    this.take = null;
    this.phase = "off";
    this.level = 0;
    this.message = "";
    t.mic?.close();
    t.abort?.abort();
    for (const off of t.timers) off();
    t.timers.clear();
    t.chunks = [];
    if (t.id) {
      if (t.let) this.free(t.id);
      // Not let in yet: letIn frees it when the answer comes, and its note stands if none does.
    }
    if (says) this.say(says, tone, stays); else this.changed();
  }
}

// ---- around it -------------------------------------------------------------------------------

export interface Spoken { session: string; text: string }
/** The open chat's draft with the words that were waiting for it, and what still waits for others. */
export function unlanded(all: Spoken[], open: string | null, draft: string): { draft: string; rest: Spoken[] } | null {
  const mine = all.filter((s) => s.session === open);
  return mine.length ? { draft: mine.reduce((d, s) => behind(d, s.text), draft), rest: all.filter((s) => s.session !== open) } : null;
}

/** Recordings another page left open, by when each was last touched. */
export const leftOpen = (notes: Record<string, number>, now: number): string[] =>
  Object.keys(notes).filter((id) => now - notes[id] > QUIET_MS);
