/* The microphone in the message box: one recording at a time, from the press to its words.

   Batch only (the bridge asks for it whatever the live setting is): the sound stays in this page's
   memory until you stop, goes to the bridge once, and is let go when its words are back, when you
   cancel, or with the page. A failure keeps it for Try again. bridge/dictation.py lets it in and
   holds the limits. The recorder the dashboard and the phone app share
   (shared/dictation) is where the wording comes from; this is its batch half with a press instead of a hold, since holding a finger down in a web
   view brings up the phone's own menus.

   A recording belongs to the chat that was open at the press. Its words are handed over with that
   chat's id (`land`), and lib/chat adds them to the box only while that chat is the open one.

   Each recording is named here, not by the bridge, and noted before it is asked for: if the answer
   gets lost its time may be held already, and only its name can free it (sweep in voicedeps).

   Everything it touches comes in as `deps`, so voice.check.ts runs it without a phone. */

import { RATE, join } from "../../../../../shared/dictation/recorder.ts";
import { behind } from "../../../../../shared/dictation/spacing.ts";

/** People stop on their last syllable: it listens this much longer. */
export const TAIL_MS = 200;
/** A microphone that opened and gave nothing for this long gives nothing. */
const SILENT_MS = 5000;
/** How long nobody has to touch a recording's note before another page may end it. */
export const QUIET_MS = 60_000;
const ALIVE_MS = 15_000;
/** How long Telegram gets to say it is back on screen, after the phone's question about the microphone. */
export const AWAY_MS = 2000;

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
  /** The page is out of sight. */
  hidden(): boolean;
  /** Telegram says the app is minimized or another tab is in front. */
  inactive(): boolean;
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
  covered: "Recording stopped, because something covered the message box. Its words are in the box.",
  hidden: "The app was out of sight when the microphone opened, so nothing was recorded. Press it again.",
  page: "Recording stopped, because you left the chat. Its words are in the box.",
  moved: "The words from the other chat are waiting in its message box.",
  old: "The bridge on your computer is older than this button. Restart the bridge, then try again.",
  no_key: "Voice input needs your own ElevenLabs API key. Add it in the dashboard's Settings ▸ Voice.",
  off: "Voice input is off. Turn it on in the dashboard's Settings ▸ Voice.",
};
type Why = "finished" | "limit" | "unplugged" | "app" | "page" | "covered" | "moved";

export function micWords(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? "";
  return /NotAllowed|Security|Permission/.test(name) ? WORDS.denied : /NotFound|Overconstrained/.test(name) ? WORDS.missing
    : /NotSupported|TypeError/.test(name) ? WORDS.unsupported : WORDS.broken;
}

const codeOf = (e: unknown) => (e as { data?: { code?: string } } | null)?.data?.code;
/** The bridge itself said no, so it holds nothing. Anything else (no answer, or the tunnel's own 502
 *  or 524) can come after it let the recording in. */
const refused = (e: unknown) => !!codeOf(e) || [400, 401, 403, 404].includes((e as { status?: number } | null)?.status ?? 0);
/** A refusal in words for a phone: the bridge's own name the settings, which are on the dashboard. */
export function refusalWords(e: unknown): string {
  const { status = 0, message = "" } = e as { status?: number; message?: string };
  if (codeOf(e)) return message.replace(/\bin Settings ▸ Voice/, "in the dashboard's Settings ▸ Voice");
  if (status === 404) return WORDS.old;
  if (status === 401 || status === 403) return "Telegram's sign-in for this app ran out. Close the app and open it again.";
  return "The connection to your computer was lost.";
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const BOUND: Record<string, string> = { daily: "today's limit", monthly: "this month's limit" };
/** Shorter than this and there is nothing in it. */
const LEAST_S = 0.3;

/** One press, and all that belongs to it. */
interface Take {
  session: string; chunks: Int16Array[]; seconds: number;
  /** `unsure`: one asked for whose answer never came. */
  id: string | null; unsure: string | null; let: LetIn | null; mic: { close(): void } | null;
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

  /** What the bridge knows the one that is still here by: not one that was left (sweep). */
  get holds(): string | null { return this.take?.id ?? null; }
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
    void this.listen({ session: this.open, chunks: [], seconds: 0, id: null, unsure: null, let: null, mic: null, why: null, tail: false, abort: null, timers: new Set() });
  }

  private async listen(t: Take) {
    this.take = t;
    this.phase = "opening";
    this.changed();
    try {
      const mic = await this.deps.mic((pcm, level) => this.heard(t, pcm, level), () => this.stop(t, "unplugged"));
      if (this.take !== t) { mic.close(); return; }
      t.mic = mic;
      // The phone's question can hide the page, so only now is it known whether you left.
      if (this.deps.hidden()) { this.end(t, WORDS.hidden, "info", true); return; }
    } catch (e) {
      if (this.take === t) this.end(t, micWords(e), "err");
      return;
    }
    this.phase = "recording";
    this.wait(t, SILENT_MS, () => { if (!t.seconds && this.phase === "recording") this.end(t, WORDS.silent, "err"); });
    this.wait(t, AWAY_MS, () => { if (this.deps.inactive()) this.gone("app"); });
    this.changed();
    try {
      await this.letIn(t);
    } catch (e) {
      if (this.take !== t) return;
      if (refused(e) || t.seconds < LEAST_S) { this.end(t, refusalWords(e), "err"); return; }
      this.quiet(t);
      t.why ??= "finished";
      this.stick(e);
      return;
    }
    if (this.take === t && t.why) void this.write(t);
  }

  private async letIn(t: Take) {
    // One that may have been let in unheard would hold the very time this one needs.
    if (t.unsure) { const id = t.unsure; t.unsure = null; await this.free(id, false); if (this.take !== t) return; }
    const id = t.id = this.deps.newId();
    this.deps.note(id, true);
    const alive = () => this.wait(t, ALIVE_MS, () => { if (t.id === id) { this.deps.note(id, true); alive(); } });
    alive();
    let got: LetIn;
    try {
      got = await this.deps.start(id);
    } catch (e) {
      t.id = null;
      if (refused(e)) this.deps.note(id, false); else { t.unsure = id; void this.free(id, false); }
      throw e;
    }
    if (this.take !== t) { void this.free(id); return; }      // cancelled meanwhile, and end() may have come too early for it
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
    this.quiet(t);
    this.phase = "writing";
    this.changed();
    if (t.let) void this.write(t);        // else once it is let in
  }

  private quiet(t: Take) {
    t.mic?.close();
    t.mic = null;
    this.level = 0;
  }

  private stick(e: unknown) {
    this.phase = "stuck";
    this.message = refusalWords(e);
    this.changed();
  }

  /** Let in, for all of it. Never cut to what is left: it gives that back and says which limit is
   *  too low. (The bridge takes a second more than it granted, for a last piece that runs over.) */
  private async admit(t: Take) {
    if (!t.let) await this.letIn(t);
    if (this.take !== t || !t.let || t.seconds < t.let.max_seconds + 1) return;
    const { max_seconds, bound_by } = t.let;
    this.unlet(t);
    throw Object.assign(new Error(`This recording is ${clock(t.seconds)} long, and ${BOUND[bound_by] ?? "the limit for one recording"} `
      + `leaves ${clock(max_seconds)}. Raise it in Settings ▸ Voice.`), { data: { code: "short" } });
  }

  private unlet(t: Take) {
    if (t.id) void this.free(t.id);
    t.id = t.let = null;
  }

  private async write(t: Take, again = false): Promise<void> {
    if (t.seconds < LEAST_S) { this.end(t, "No words were heard."); return; }
    this.phase = "writing";
    this.message = "";
    t.abort = new AbortController();
    this.changed();
    try {
      await this.admit(t);
      if (this.take !== t) return;
      const pcm = join(t.chunks);
      let r: Written;
      try {
        r = await this.deps.transcribe(t.id!, pcm, t.abort.signal);
      } catch (e) {
        // Its words were made and the answer got lost on the way, longer ago than the bridge keeps
        // them for that (dictation.py `_words`): nobody has them any more, so your Try again pays
        // for the same sound once more. Never by itself.
        if (this.take !== t || !again || !["done", "gone"].includes(codeOf(e) ?? "")) throw e;
        this.deps.note(t.id!, false);
        t.id = t.let = null;
        await this.admit(t);
        if (this.take !== t) return;
        r = await this.deps.transcribe(t.id!, pcm, t.abort.signal);
      }
      if (this.take !== t) return;
      const text = (r.edited || r.text).trim(), why = t.why!;
      if (!text) { this.end(t, "No words were heard."); return; }
      this.deps.land(t.session, text);
      this.end(t, this.away ? WORDS.moved : why !== "finished" && why !== "moved" ? WORDS[why]
        : r.edited === null ? "The clean-up didn't work this time, so the words are as you said them." : "", "info", this.away || why === "limit" || why === "covered");
    } catch (e) {
      if (this.take === t) this.stick(e);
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
   *  One still opening ends with the chat's page. Not with the app: the phone's own question about
   *  the microphone can hide it, so listen() looks again once that is answered. */
  gone(why: "app" | "page" | "covered") {
    if (!this.take) return;
    if (this.phase === "recording") this.stop(this.take, why);
    else if (this.phase === "opening" && why === "page") this.end(this.take);
  }

  /** The page goes: let go of everything. */
  close = () => { if (this.take) this.end(this.take); };

  /** Report its end. `sure`: it was let in, so "no such recording" is the last word; else its start
   *  may still be on the way there, and the note stays for sweep to ask again. */
  private async free(id: string, sure = true) {
    try { await this.deps.finish(id); } catch (e) { if (!sure || codeOf(e) !== "gone") return; }
    this.deps.note(id, false);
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
      if (t.let) void this.free(t.id);
      // Not let in yet: letIn frees it when the answer comes, and its note stands if none does.
    }
    if (says) this.say(says, tone, stays); else this.changed();
  }
}

// ---- around it -------------------------------------------------------------------------------

interface Spoken { session: string; text: string }
type Shelf = Pick<Storage, "getItem" | "setItem">;
const WAITING_KEY = "miniapp:voice-waiting:v1";

/** Words that wait for their chat to be the open one. On the phone's own storage till they are in its
 *  box, so closing the app loses none; read afresh each time, so two windows don't both take them.
 *  Where storage throws, they are kept here.
 *  shortcut: words for a chat that is never opened again stay stored; drop old ones if they ever add up. */
export class Waiting {
  private here: Spoken[] = [];
  private shelf: () => Shelf;
  constructor(shelf: () => Shelf) { this.shelf = shelf; }

  private read(): Spoken[] {
    try {
      const all: unknown = JSON.parse(this.shelf().getItem(WAITING_KEY) ?? "[]");
      return Array.isArray(all) ? all.filter((s: Spoken | null) => typeof s?.session === "string" && typeof s.text === "string") : [];
    } catch { return []; }
  }

  add(session: string, text: string) {
    try { this.shelf().setItem(WAITING_KEY, JSON.stringify([...this.read(), { session, text }])); }
    catch { this.here.push({ session, text }); }
  }

  /** `draft` with the words that waited for this chat behind it; null when none did. */
  take(session: string | null, draft: string): string | null {
    const kept = this.read(), of = (s: Spoken) => s.session === session, mine = [...kept, ...this.here].filter(of);
    if (!mine.length) return null;
    this.here = this.here.filter((s) => !of(s));
    if (kept.some(of)) try { this.shelf().setItem(WAITING_KEY, JSON.stringify(kept.filter((s) => !of(s)))); } catch { /* it was read a line ago */ }
    return mine.reduce((d, s) => behind(d, s.text), draft);
  }
}

/** A draft before and after spoken words were put behind it. */
export interface Put { before: string; after: string }

/** The draft once `sent` went out: what came behind it meanwhile stays, and so does a draft that is no
 *  longer the one that was sent. `puts` tells the words that landed without a space (Chinese, behind
 *  an "@") from your own typing, which looks the same. */
export function afterSend(now: string, sent: string, puts: readonly Put[] = []): string {
  const put = puts.find((p) => p.before.trim() === sent.trim() && now.startsWith(p.after));
  if (put) return now.slice(put.before.length).trimStart();
  const all = now.trimStart(), was = sent.trim();
  if (!all.startsWith(was)) return now;
  const rest = all.slice(was.length);
  return !rest.trim() ? "" : /^\s/.test(rest) ? rest.trimStart() : now;
}

/** The stored note of open recordings. Anything in it that isn't a time is left out: rubbish there
 *  must not keep the microphone from starting. */
export function notesIn(raw: string | null): Record<string, number> {
  try {
    const all: unknown = JSON.parse(raw ?? "{}");
    if (!all || typeof all !== "object" || Array.isArray(all)) return {};
    return Object.fromEntries(Object.entries(all).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch { return {}; }
}

/** Recordings another page left open, by when each was last touched. */
export const leftOpen = (notes: Record<string, number>, now: number, here: string | null = null): string[] =>
  Object.keys(notes).filter((id) => id !== here && now - notes[id] > QUIET_MS);
