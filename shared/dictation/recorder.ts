/* One recording, from the microphone to its words. bridge/dictation.py lets it in and holds the
   limits; this is the half that has the sound.

   live   the bridge answers with a socket address good for one use; the sound goes there as it
          comes and the words come back while you speak: a partial that is replaced as it grows,
          then settled for good after a second and a half of quiet.
   batch  the sound stays in this page's or app's memory until Stop, goes to the bridge once, and is let go
          when its words are back, when you cancel, or with the page. A failure keeps it for Try again.

   A message box's recording that couldn't be let in isn't lost either: the bridge was away, the live line never opened, or it had
   grown longer by then than it may be. It stops, stays, and is asked for whole (`seconds`): at once
   where it was let in for too little, else by Try again. That is always written out afterwards, live
   or not. It is never cut to what is left of a limit:
   half a message is no message, so the bridge's refusal says which limit to raise. The same goes for
   one whose words were made and then forgotten before they got here (`done`): the bridge hands them
   out again for a while (dictation.py `_words`), and after that Try again pays for them once more.
   Never by itself. A card's recording that couldn't be let in just ends: tried again it would answer nothing.

   Cleaned up after recording (its own switch, `edit`): the words come as above, and once the
   recording is over ElevenLabs' edited version of each stretch takes their place, all at once
   (`End.cleaned`). In live mode an edit follows its stretch by a moment, in any order, and nothing
   says which is the last, so the end waits for them, CLEAN_MS at most. A stretch whose edit never
   came, or isn't what was said, keeps its words, and then nothing is sent by itself.

   The microphone opens before anything is asked of anyone (`arm`), and what it hears is kept until
   there is somewhere to send it, so the first words aren't lost to a slow connection.

   `clean` lets hesitation sounds be left out: by the bridge in batch, and here (fillers.ts) in
   live, partials too, so a sound is never on show and a stretch keeps the same words when it
   settles. Without it nothing said is dropped: a voice that gives permission needs that.

   Everything it touches comes in as `deps`, so recorder.check.ts runs it without a browser or a phone. */

import type { DictationState } from "./types.ts";
import { english, follows, leaveOut } from "./fillers.ts";

export const RATE = 16000;

export const TAIL_MS = 200;
export const CLEAN_MS = 8000;
/** Under this there is nothing to write out. */
const LEAST_S = 0.3;
/** Refused for what only a setting can change: this much is said again sooner than it is kept. */
const SHORT_S = 2;
const SETTING = new Set(["limit", "no_key", "bad_key", "no_permission", "no_credit", "terms", "off", "access", "old", "address", "bad"]);

/** Why it ended. Only "finished" may ever be sent by itself (mayAutoSend). */
export type EndWhy = "finished" | "cancelled" | "interrupted" | "limit" | "lost" | "failed" | "moved";
export type Phase = "off" | "armed" | "recording" | "settling" | "writing" | "cleaning" | "stuck";
export interface End {
  why: EndWhy;
  /** Its words as they were said: what an answer is matched on. */
  text: string;
  mode: "live" | "batch" | null; code?: string; message?: string;
  /** The edited version of each stretch that was settled with words, in that order; null keeps its own. */
  cleaned?: (string | null)[];
  /** Clean-up was on and not all of it came, or you didn't wait for it. */
  uncleaned?: "failed" | "skipped";
}
/** A batch recording's words. `edited`: null when the edit failed, absent when none was asked for. */
export interface Written { text: string; edited?: string | null }

export interface StartAnswer { id: string; mode: "live" | "batch"; max_seconds: number; bound_by: string; url?: string;
  /** Live: leave hesitation sounds out, in this language (a setting's value). */ leave_out?: string;
  /** Another machine's key is used, because the chat runs there (bridge/dictation_node.py), and its spent time. */
  where?: { id: string; name: string }; usage?: DictationState["usage"];
  /** Edited versions will follow. */ clean_up?: boolean;
  /** Why it is this machine's key all the same. */ note?: string }
/** What a recording is for: the chat it is made in, and whether its words may be tidied, and edited afterwards (only a message box asks for that).
 *  `seconds`: it is over and that long, so it is let in whole or not at all. */
export interface RecordingFor { clean: boolean; edit: boolean; session: string | null; seconds?: number }
export interface Mic { close(): void }
export interface SocketLike {
  send(s: string): void; close(): void;
  onmessage: ((e: { data: unknown }) => void) | null; onclose: ((e?: unknown) => void) | null; onerror: ((e?: unknown) => void) | null;
}
export interface Deps {
  /** `gone`: it was taken away, by a call for one; `why` in place of the usual words. */
  mic(hear: (pcm: Int16Array, level: number) => void, gone: (why?: string) => void): Promise<Mic>;
  start(of: RecordingFor): Promise<StartAnswer>;
  finish(id: string, seconds: number): Promise<unknown>;
  transcribe(id: string, pcm: Int16Array, clean: boolean, signal: AbortSignal): Promise<Written>;
  socket(url: string): SocketLike;
  /** Which recordings are open and how far they are, for a page that never came back (sweep). */
  note(id: string, seconds: number | null): void;
  after(ms: number, fn: () => void): () => void;
}
export interface Hears {
  partial(text: string): void;
  settled(text: string): void;
  ended(e: End): void;
  changed(): void;
}

const WORDS: Record<string, string> = {
  denied: "The microphone is blocked. Allow it for this page in your browser or system settings.",
  missing: "No microphone was found.",
  broken: "The microphone couldn't be opened. Another app may be using it.",
  older: "The computer runs an older Mystical, which can't take a recording it didn't let in at the start. Update it there, then try again.",
  unplugged: "The microphone went away. The words so far are kept.",
  lost: "The connection was lost. The words so far are kept.",
  no_credit: "There is no ElevenLabs credit left. The words so far are kept.",
  terms: "ElevenLabs asks you to accept its terms first. Sign in there once, then try again.",
  busy: "ElevenLabs is busy. The words so far are kept.",
  limit: "This recording reached its limit. Its words are in the box.",
};
/** Said of words, where there may be none. */
export const KEPT = /\. (The words so far are kept|Its words are in the box)\.$/;
/** What Settings ▸ Voice can do something about. */
export const inSettings = (code?: string): boolean => ["limit", "too_long", "no_key", "bad_key", "no_permission", "off"].includes(code ?? "");
const codeOf = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code;
const OF: Record<string, string> = { quota_exceeded: "no_credit", unaccepted_terms: "terms", rate_limited: "busy", resource_exhausted: "busy", queue_overflow: "busy" };

/** `words`: said by whoever knows it better than this list, as the phone about its own settings. */
export function micWords(e: unknown): { code: string; message: string } {
  const { name = "", words } = (e as { name?: string; words?: string } | null) ?? {};
  const code = /NotAllowed|Security|Permission/.test(name) ? "denied" : /NotFound|Overconstrained/.test(name) ? "missing" : "broken";
  return { code, message: words ?? WORDS[code]! };
}

export function base64(pcm: Int16Array): string {
  const b = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
export function join(chunks: Int16Array[]): Int16Array<ArrayBuffer> {
  const out = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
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
      for (let j = a; j < b && j < all.length; j++) sum += all[j]!;
      out[i] = Math.max(-1, Math.min(1, sum / (Math.min(b, all.length) - a))) * 32767;
    }
    const end = skip + n * ratio, whole = Math.floor(end);
    left = all.slice(whole); skip = end - whole;
    return out;
  };
}

export class Recorder {
  phase: Phase = "off";
  mode: "live" | "batch" | null = null;
  /** Seconds heard since the press, the most it may run, and how loud it is now (0 to 1). */
  seconds = 0;
  max: number | null = null;
  boundBy = "";
  level = 0;
  message = "";
  /** The other machine whose key this runs on, its spent time, or why it isn't that one. */
  where = "";
  usage: DictationState["usage"] | undefined;
  note = "";
  text = "";               // settled words of this recording
  private raw = "";        // the same, as they came
  private partial = "";    // as it came
  private leaveOut: string | undefined;
  cleanUp = false;
  /** Each stretch with words, as it came, and its edit once there is one. */
  private parts: { raw: string; edited?: string | null }[] = [];
  private uncleaned: End["uncleaned"];
  private slow: (() => void) | null = null;
  private chunks: Int16Array[] = [];
  private sent = 0;        // seconds
  private mic: Mic | null = null;
  /** What the bridge knows it by, while it does. */
  id: string | null = null;
  /** Let in once and given up, and not known to be freed yet. False: its answer got lost, so it may never have been. */
  private owed = new Map<string, boolean>();
  private ws: SocketLike | null = null;
  private open = false;
  private begun = false;
  private over = false;
  /** Tried again it is worth something: a message box's. */
  private keeps: boolean;
  /** Let in for less than it is long. */
  private unfit = false;
  /** Its note is kept fresh from here on, also while it waits for Try again. */
  private noting = false;
  private closing: EndWhy | null = null;
  private committed = false;
  private tail = false;
  private timers = new Set<() => void>();
  private abort: AbortController | null = null;
  code: string | undefined;

  private deps: Deps;
  private to: Hears;
  private of: RecordingFor;
  constructor(deps: Deps, to: Hears, of: RecordingFor = { clean: false, edit: false, session: null }) { this.deps = deps; this.to = to; this.of = of; this.keeps = of.edit; }

  /** Open the microphone and keep what it hears. Nothing is asked of the bridge yet. */
  async arm(): Promise<void> {
    this.phase = "armed";
    try {
      const mic = await this.deps.mic((pcm, level) => this.heard(pcm, level), (why) => this.unplugged(why));
      if (this.over || this.closing) { mic.close(); return; }
      this.mic = mic;
      this.to.changed();
    } catch (e) {
      const w = micWords(e);
      this.fail("failed", w.message, w.code);
    }
  }

  /** The hold is a real one: ask to be let in. */
  async begin(): Promise<void> {
    if (this.over) return;
    this.begun = true;
    if (this.phase === "armed") this.phase = "recording";
    this.to.changed();
    await this.ask();
  }

  private async ask(): Promise<void> {
    let r: StartAnswer;
    try {
      r = await this.deps.start(this.of);
    } catch (e) {
      const code = codeOf(e);
      this.owes(e);
      void this.freeOwed();
      if (this.over) return;
      if (this.keeps && this.seconds >= (SETTING.has(code ?? "") ? SHORT_S : LEAST_S)) this.stick(e);
      else this.fail(code === "limit" ? "limit" : "failed", (e as Error).message, code);
      return;
    }
    if (!this.letIn(r)) return;
    if (this.keeps && this.left! <= 0) {
      this.unfit = true;
      this.closing ??= "limit";
      this.deaf();
      void this.write();
    } else if (r.mode === "live") this.connect(r.url!);
    else if (this.closing) void this.write();
    this.to.changed();
  }

  private letIn(r: StartAnswer): boolean {
    if (this.over) { void this.deps.finish(r.id, 0).catch(() => {}); return false; }
    this.id = r.id;
    this.mode = r.mode;
    this.where = r.where?.name ?? "";
    this.usage = r.usage;
    this.note = r.note ?? "";
    this.cleanUp = !!r.clean_up && this.of.edit;
    this.leaveOut = this.of.clean ? r.leave_out : undefined;
    this.max = r.max_seconds;
    this.boundBy = r.bound_by;
    this.deps.note(r.id, 0);
    return true;
  }

  /** Ask for a recording that is over, by its length. What an earlier start still holds goes first,
   *  or it would hold the very time this one needs. */
  private async letInWhole(): Promise<void> {
    this.giveUp();
    await this.freeOwed();
    if (this.over) return;
    this.unfit = false;
    let r: StartAnswer;
    // Whole seconds: the bridge takes one more than it granted, for the rest.
    try { r = await this.deps.start({ ...this.of, seconds: Math.max(1, Math.floor(this.seconds)) }); }
    catch (e) { this.owes(e); if (this.over) void this.freeOwed(); throw e; }
    if (this.letIn(r) && r.mode === "live") { this.mode = "batch"; this.unfit = true; throw new Error(WORDS.older); }      // it doesn't know `seconds`
  }

  private giveUp() {
    if (this.id) this.owed.set(this.id, true);
    this.id = null;
  }
  /** One that can't be reached now is told the next time: the next start may well go to another machine. */
  private async freeOwed(): Promise<void> {
    await Promise.all([...this.owed].map(async ([old, sure]) => {
      try { await this.deps.finish(old, 0); } catch { return; }
      this.owed.delete(old);
      // The lost one may still be on its way there: its note stays, to be reported once more (sweep).
      if (sure) this.deps.note(old, null);
    }));
  }
  private owes(e: unknown) {
    const id = (e as { data?: { maybe?: string } } | null)?.data?.maybe;
    if (id) this.owed.set(id, false);
  }

  /** Seconds it may still listen; null before it was let in. */
  get left(): number | null {
    return this.max === null ? null : (this.mode === "live" ? Math.max(1, this.max - 3) : this.max) - this.seconds;
  }

  private heard(pcm: Int16Array, level: number) {
    if (this.over || this.closing) return;
    this.chunks.push(pcm);
    const before = Math.floor(this.seconds);
    this.seconds += pcm.length / RATE;
    this.level = level;
    this.flush();
    if (this.id && Math.floor(this.seconds) !== before) this.deps.note(this.id, this.mode === "live" ? this.sent : this.seconds);
    // A live one stops a little early: its last words still have to be settled inside the length it was granted.
    if (this.left !== null && this.left <= 0) {
      this.message = WORDS.limit!;
      this.finish("limit");
    }
    this.to.changed();
  }

  private say(pcm: Int16Array, commit = false) {
    this.sent += pcm.length / RATE;
    this.ws?.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: base64(pcm), commit, sample_rate: RATE }));
  }

  private flush() {
    if (this.mode !== "live" || !this.open || !this.chunks.length) return;
    const all = join(this.chunks);
    this.chunks = [];
    for (let i = 0; i < all.length; i += RATE) this.say(all.subarray(i, i + RATE));   // a second at most in one
  }

  private wait(ms: number, fn: () => void): () => void {
    const off = this.deps.after(ms, () => { this.timers.delete(off); if (!this.over) fn(); });
    this.timers.add(off);
    return off;
  }

  private connect(url: string) {
    const ws = this.deps.socket(url);
    this.ws = ws;
    const slow = this.slow = this.wait(10_000, () => this.broke("lost"));
    ws.onmessage = (e) => {
      if (this.over) return;
      let m: { message_type?: string; text?: string; edited_text?: string; error?: string };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      const kind = m.message_type ?? "";
      if (kind === "session_started") {
        slow(); this.timers.delete(slow);
        this.open = true;
        this.flush();
        if (this.closing) this.settle();
      } else if (kind === "partial_transcript") {
        // With keepalives off an empty one says nothing: it never wipes words already on show.
        if (m.text) { this.partial = m.text; this.to.partial(this.tidy(m.text)); if (this.closing) this.quiet?.(); }
      } else if (kind === "committed_transcript") {
        this.partial = "";
        this.take(m.text ?? "");
        if (this.phase === "cleaning") { if (this.allEdited()) this.end(this.closing!); }
        else if (this.closing && this.committed) this.quietly();
      } else if (kind === "edited_transcript") {
        const raw = m.text?.trim() ?? "", p = this.parts.find((x) => x.raw === raw && x.edited === undefined);
        if (!p) return;
        const edited = m.edited_text?.trim() ?? "";
        p.edited = (follows(raw, edited) && this.tidy(edited)) || null;
        if (this.phase === "cleaning" && this.allEdited()) this.end(this.closing!);
      } else if (this.phase === "cleaning" && (kind === "session_time_limit_exceeded" || m.error !== undefined)) {
        if (kind !== "warning") this.end(this.closing!);       // the words are in: only edits are lost
      } else if (kind === "session_time_limit_exceeded") {
        this.message = WORDS.limit!;
        this.end("limit");
      } else if (this.closing && !this.partial && ["commit_throttled", "insufficient_audio_activity"].includes(kind)) {
        this.wrap();                          // nothing was left to settle
      } else if (["invalid_request", "input_error"].includes(kind) && this.withoutEdit()) {
        // asked again
      } else if (m.error !== undefined && !["warning", "commit_throttled", "insufficient_audio_activity"].includes(kind)) {
        this.broke(OF[kind] ?? "lost");
      }
    };
    ws.onclose = ws.onerror = () => {
      if (this.over) return;
      if (this.phase === "cleaning") this.end(this.closing!); else this.broke("lost");
    };
  }

  /** The line to ElevenLabs is gone. Before it ever opened no sound had left: all of it is still here. */
  private broke(code: string) {
    if (this.open || !this.keeps || this.seconds < LEAST_S) { this.fail("lost", WORDS[code]!, code); return; }
    this.hangUp();
    this.giveUp();
    void this.freeOwed();
    this.stick(Object.assign(new Error(WORDS[code]!.replace(KEPT, ".")), { data: { code } }));
  }
  private hangUp() {
    if (this.ws) { this.ws.onmessage = this.ws.onclose = this.ws.onerror = null; try { this.ws.close(); } catch { /* closed */ } }
    this.ws = null;
    this.slow?.();
    if (this.slow) this.timers.delete(this.slow);
  }

  /** ElevenLabs refused before it took a sound. The edit is what it may refuse (experimental, and
   *  not everywhere): let in again without it. The sound is all still here. */
  private withoutEdit(): boolean {
    if (this.open || !this.cleanUp || !this.ws || !this.id) return false;
    this.hangUp();
    const id = this.id;
    void this.deps.finish(id, 0).then(() => this.deps.note(id, null), () => {});
    this.id = this.mode = null;
    this.of = { ...this.of, edit: false };
    this.uncleaned = "failed";
    void this.ask();
    return true;
  }

  private allEdited = () => !this.partial && this.parts.every((p) => p.edited !== undefined);

  /** Its words are all in: over, once their edits are too. */
  private wrap() {
    if (!this.cleanUp) { this.end(this.closing!); return; }
    this.phase = "cleaning";
    if (this.allEdited()) { this.end(this.closing!); return; }
    this.wait(CLEAN_MS, () => this.end(this.closing!));
    this.to.changed();
  }

  /** Don't wait for the edits: the words stay as they were said. */
  skip() {
    if (this.phase !== "cleaning") return;
    this.uncleaned = "skipped";
    this.end(this.closing!);
  }

  /** A short stretch may not show its language; what was said before it can. */
  private tidy(text: string): string {
    if (this.leaveOut === undefined) return text;
    return leaveOut(text, this.leaveOut, this.raw && english(this.raw, this.leaveOut) ? "en" : null);
  }

  /** Words settled for good; an empty text settles the partial away. */
  private take(text: string) {
    const t = this.tidy(text.trim());
    this.raw = `${this.raw} ${text.trim()}`.trim();
    this.to.settled(t);
    if (!t) return;
    this.text = this.text ? `${this.text} ${t}` : t;
    if (this.cleanUp) this.parts.push({ raw: text.trim() });
  }

  private quiet: (() => void) | null = null;
  /** A breath after the last settled words: an earlier piece can settle just before the last one. */
  private quietly() {
    this.quiet?.();
    const off = this.wait(250, () => this.wrap());
    this.quiet = () => { off(); this.timers.delete(off); this.quiet = null; };
  }

  /** Get the last words: ask for them, and if no answer comes, give the service the quiet it waits for. */
  private settle() {
    if (!this.seconds) { this.end(this.closing!); return; }      // let go before the microphone was open
    this.say(new Int16Array(0), true);
    this.committed = true;
    this.wait(1200, () => {
      if (this.quiet) return;
      for (let i = 0; i < 4; i++) this.say(new Int16Array(RATE / 2));
    });
    this.wait(5000, () => {
      if (this.phase === "cleaning") return;
      // Words still on show were never settled: they stay, but nobody may send them unread.
      if (this.partial) { this.message = "The last words may be wrong: they never settled."; this.end("lost"); }
      else this.wrap();
    });
  }

  /** Stop listening and collect the words. `why` other than "finished" is one that never sends.
   *  A finish of yours listens TAIL_MS longer: people let go on their last syllable. */
  finish(why: EndWhy = "finished") {
    if (this.over || this.closing) return;
    if (!this.begun) { this.drop(); return; }
    if (why === "finished" && this.tail) return;
    if (why === "finished" && this.mic) {
      this.tail = true;
      this.phase = "settling";
      this.wait(TAIL_MS, () => this.stop("finished"));
      this.to.changed();
      return;
    }
    this.stop(why);
  }

  private stop(why: EndWhy) {
    if (this.over || this.closing) return;
    this.closing = why;
    this.deaf();
    if (why === "moved" && this.mode === "live") { this.end("moved"); return; }
    this.phase = "settling";
    this.to.changed();
    if (this.mode === "batch") void this.write();
    else if (this.mode === "live" && this.open) this.settle();
    // else: still being let in or connecting; begin() and session_started carry on from `closing`
  }

  private deaf() {
    this.mic?.close();
    this.mic = null;
    this.level = 0;
  }

  private async write(again = false): Promise<void> {
    const pcm = join(this.chunks);
    if (pcm.length < RATE * LEAST_S) { this.end(this.closing!); return; }
    this.phase = "writing";
    this.mode = "batch";       // also one first let in live: from here on its sound is all there is of it
    this.message = "";
    this.to.changed();
    this.abort = new AbortController();
    const noted = () => { if (this.id) this.deps.note(this.id, this.seconds); };
    const alive = () => { this.wait(20_000, () => { noted(); alive(); }); };
    if (!this.noting) { this.noting = true; alive(); }
    const written = () => { noted(); return this.deps.transcribe(this.id!, pcm, this.of.clean, this.abort!.signal); };
    try {
      if (!this.id || this.unfit) await this.letInWhole();
      if (this.over) return;
      let r: Written;
      try { r = await written(); }
      catch (e) {
        // Its words were made and nobody has them any more, or a limit was too low when it was let in.
        if (this.over || !again || !this.keeps || !["done", "gone", "too_long"].includes(codeOf(e) ?? "")) throw e;
        await this.letInWhole();
        if (this.over) return;
        r = await written();
      }
      if (this.over) return;
      this.take(r.text);
      if (r.edited !== undefined && this.parts.length) this.parts[0]!.edited = r.edited;
      if (this.closing === "limit" && this.keeps) this.message = WORDS.limit!;
      this.end(this.closing!);
    } catch (e) {
      if (!this.over) this.stick(e);
    }
  }

  /** It stays here, for Try again. */
  private stick(e: unknown) {
    this.deaf();
    this.phase = "stuck";
    this.mode = "batch";       // whatever it began as: only its sound is left, and that stays when the chat is left
    this.message = (e as Error).message;
    this.code = codeOf(e);
    this.closing = this.closing === "moved" ? "moved" : "interrupted";    // tried again, it is read before it is sent
    this.to.changed();
  }

  retry() { if (this.phase === "stuck") void this.write(true); }

  private unplugged(why?: string) {
    if (this.over || this.closing) return;
    this.message = why ?? WORDS.unplugged!;
    if (this.begun) this.finish("lost"); else this.drop();
  }

  /** The box shows something else from now on. A live one whose line is still opening has sent no
   *  sound and shown no word: it is written out whole, as one is that wasn't let in yet. */
  away() {
    if (this.over) return;
    if (this.mode !== "live") { this.finish("moved"); return; }
    if (this.open || !this.keeps || this.seconds < LEAST_S) { this.end("moved"); return; }
    this.hangUp();
    this.giveUp();
    this.closing = "moved";
    this.deaf();
    void this.write();
  }

  /** Throw it away: its words go too (the box takes them out), an earlier draft stays. */
  cancel() { if (!this.over) { this.message = ""; this.text = ""; this.partial = ""; this.end("cancelled"); } }

  /** A press that was no hold: nothing was asked, nothing is owed. */
  drop() { if (!this.over) { this.text = ""; this.end("cancelled"); } }

  /** The page goes away. */
  leave() { if (!this.over) this.end("moved"); }

  private fail(why: EndWhy, message: string, code?: string) {
    this.message = message;
    this.code = code;
    this.end(why);
  }

  private end(why: EndWhy) {
    if (this.over) return;
    this.over = true;
    // Unsettled words stay as they are: better a rough end than a missing one.
    if (this.partial && why !== "moved") this.take(this.partial);
    // Edits count once every word was in: in batch they come together, live after wrap().
    const whole = this.parts.length > 0 && why !== "cancelled" && (this.mode === "batch" || (this.phase === "cleaning" && why !== "moved"));
    const cleaned = whole && this.uncleaned !== "skipped" ? this.parts.map((p) => p.edited ?? null) : undefined;
    if (whole && this.parts.some((p) => !p.edited)) this.uncleaned ??= "failed";
    this.phase = "off";
    this.level = 0;
    this.mic?.close();
    this.mic = null;
    for (const off of this.timers) off();
    this.timers.clear();
    this.abort?.abort();
    this.chunks = [];
    if (this.ws) { this.ws.onmessage = this.ws.onclose = this.ws.onerror = null; try { this.ws.close(); } catch { /* closed */ } }
    if (this.id) {
      const id = this.id;
      // Reported or not, its time is held till it is: a report that fails is said again later (sweep).
      this.deps.note(id, this.sent);
      void this.deps.finish(id, this.sent).then(() => this.deps.note(id, null), () => {});
    }
    void this.freeOwed();
    this.to.ended({ why, text: this.text, mode: this.mode, code: this.code, message: this.message || undefined,
      ...(cleaned && { cleaned }), ...(this.uncleaned && { uncleaned: this.uncleaned }) });
    this.to.changed();
  }
}

// ---- after the words ------------------------------------------------------------------------

/** How long a message shown as "sending" can still be stopped. */
export const SEND_PAUSE_MS = 1000;

/** Whether the box sends by itself after a recording. Only one you finished yourself, whose words
 *  all came (and their edits, with clean-up on), into the chat you spoke in, with nothing docked that the box would answer instead. */
export function mayAutoSend(e: End, on: boolean, now: { asked: boolean; sameChat: boolean }): boolean {
  return on && e.why === "finished" && !e.uncleaned && e.text.trim() !== "" && !now.asked && now.sameChat;
}

/** Recordings another page left open, given how each was last seen: what to report for them.
 *  The bridge holds their whole length until someone says how long they were. ElevenLabs closes a
 *  silent socket after 15 seconds, so that much is added. */
export function leftOpen(notes: Record<string, { s: number; at: number }>, now: number, quietMs = 180_000): { id: string; seconds: number }[] {
  return Object.entries(notes).filter(([, n]) => now - n.at > quietMs).map(([id, n]) => ({ id, seconds: n.s + 15 }));
}
