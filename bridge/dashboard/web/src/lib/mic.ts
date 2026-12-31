/* One microphone button: the hold (lib/holdgesture) working a recording (lib/voicerec), for a place
   the words go to. The message box has one and so has each card that takes a voice; `Mic` keeps
   them apart, and only one records at a time in this page.

   Outside React, because it hears ten times a second: components/Voice.tsx draws it through
   `subscribe`, and the box around it only follows `stage`. */

import type { DictationState } from "../api.ts";
import { HOLD_MS, IDLE, step, type Hold, type HoldEvent } from "./holdgesture.ts";
import { Recorder, micWords, type Deps, type End } from "./voicerec.ts";

export interface MicTarget {
  /** Why nothing can be recorded here now, in words; null when it can. */
  refuses?(): string | null;
  began(): void;
  partial(text: string): void;
  settled(text: string): void;
  ended(e: End): void;
}
export interface Note { text: string; tone: "info" | "err"; /** Offers Settings ▸ Voice. */ settings?: boolean; /** One thing to do about it. */ act?: { label: string; run(): void } }
/** What the place around the microphone has to know. */
export type Stage = "off" | "on" | "after" | "stuck";

const PERM_KEY = "hud-mic-ok", OWN = /\bMystical(Mac|Win|Linux)\//;
const HINT = "Hold to record and let go when you're done. Drag up to keep it recording.";
const HINT_KEYS = "Hold the keys while you talk and let go when you're done. Arrow up keeps it recording.";

export class Mic {
  hold: Hold = IDLE;
  rec: Recorder | null = null;
  note: Note | null = null;
  asking = false;
  state: DictationState | null = null;      // the settings as last read, given by the component
  to: MicTarget;
  /** Stop when the window loses the focus, instead of recording on (the cards). */
  stopsAway = false;
  /** Its words may be tidied (lib/voicerec). Off where what was really said decides. */
  clean = false;
  /** ... and may be edited after recording, if that is on. */
  edit = false;
  /** The chat it is made in: that chat's machine decides whose key (bridge/dictation_node.py). */
  session: string | null = null;
  private deps: Deps;
  private timer = 0;
  private noteTimer = 0;
  private subs = new Set<() => void>();
  /** Where the words go once the box shows something else: another chat, or a card. */
  private sink: ((text: string) => void) | null = null;
  private late = "";
  private static active: Mic | null = null;

  constructor(to: MicTarget, deps: Deps) { this.to = to; this.deps = deps; }

  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private n = 0;
  version = () => this.n;
  private changed = () => { this.n++; for (const fn of [...this.subs]) fn(); };

  /** on: being held or locked. after: its last words are coming. stuck: a recording waits for Try again. */
  stage = (): Stage => {
    const p = this.rec?.phase;
    return p === "stuck" ? "stuck" : p === "settling" || p === "writing" || p === "cleaning" ? "after" : this.hold.at === "idle" ? "off" : "on";
  };
  /** The recording belongs to another chat by now. */
  get away() { return this.sink !== null; }

  say(text: string, tone: Note["tone"] = "info", settings = false) {
    window.clearTimeout(this.noteTimer);
    this.note = text ? { text, tone, settings } : null;
    if (text && tone === "info" && !settings) this.noteTimer = window.setTimeout(() => { this.note = null; this.changed(); }, 6000);
    this.changed();
  }

  /** Said with something to do about it, and there till it is done, dismissed or overtaken. */
  offer(text: string, label: string, run: () => void) {
    this.say(text);
    window.clearTimeout(this.noteTimer);
    this.note = { text, tone: "info", act: { label, run } };
    this.changed();
  }
  /** What was offered is about words that are gone. */
  unoffer() { if (this.note?.act) this.say(""); }

  do(e: HoldEvent) {
    const from = this.hold;
    if ((e.t === "press" || e.t === "activate") && from.at === "idle" && !this.mayStart()) return;
    const [next, acts] = step(from, e);
    this.hold = next;
    if (next.at !== "pressed") window.clearTimeout(this.timer);
    else if (from.at === "idle") this.timer = window.setTimeout(() => this.do({ t: "held" }), HOLD_MS);
    for (const a of acts) {
      const r = this.rec;
      if (a === "arm") this.arm();
      else if (a === "begin") { this.to.began(); void r?.begin(); }
      else if (a === "finish") r?.finish();
      else if (a === "interrupt") r?.finish("interrupted");
      else if (a === "cancel") { r?.cancel(); this.say("Recording thrown away."); }
      else if (a === "drop") r?.drop();
      else if (a === "hint") this.say(from.at !== "idle" && from.at !== "locked" && from.by === "key" ? HINT_KEYS : HINT);
    }
    this.changed();
  }

  private mayStart(): boolean {
    if (this.asking) return false;
    if (this.rec) {
      if (this.rec.phase !== "stuck") this.say("Still writing out the last recording.");
      return false;
    }
    const why = this.to.refuses?.();
    if (why) { this.say(why); return false; }
    // With other machines paired the bridge says it: the chat's own may have a key.
    if (this.state && !this.state.key_set && !this.state.nodes) { this.say("Voice input needs your own ElevenLabs API key.", "info", true); return false; }
    if (!navigator.mediaDevices?.getUserMedia) { this.say("This window can't use a microphone.", "err"); return false; }
    if (!micAllowed()) { void this.ask(); return false; }
    return true;
  }

  /** The browser's own question comes first, and by the time it's answered nobody is holding
   *  anything: nothing records until you ask again. */
  private async ask() {
    this.asking = true;
    this.say("Your browser asks whether this page may use the microphone.");
    window.clearTimeout(this.noteTimer);
    try {
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      setAllowed(true);
      this.asking = false;
      this.say("Microphone allowed. Hold to record.");
    } catch (e) {
      this.asking = false;
      this.say(micWords(e).message, "err");
    }
  }

  private arm() {
    if (Mic.active && Mic.active !== this) Mic.active.giveWay();
    Mic.active = this;
    window.clearTimeout(this.noteTimer);
    this.note = null;
    this.sink = null;
    this.late = "";
    const rec: Recorder = new Recorder(this.deps, {
      partial: (t) => { if (!this.sink) this.to.partial(t); },
      settled: (t) => { if (this.sink) this.late = this.late ? `${this.late} ${t}` : t; else this.to.settled(t); },
      changed: () => { if (this.rec === rec) this.changed(); },
      ended: (e) => { if (this.rec === rec) this.ended(e); },
    }, { clean: this.clean, edit: this.edit, session: this.session });
    this.rec = rec;
    void rec.arm();
  }

  private ended(e: End) {
    this.rec = null;
    if (Mic.active === this) Mic.active = null;
    window.clearTimeout(this.timer);
    this.hold = step(this.hold, { t: "ended" })[0];
    if (e.code === "denied") setAllowed(false);
    if (this.sink) {
      const sink = this.sink;
      this.sink = null;
      const words = e.cleaned?.[0] ?? this.late;       // only a batch one is still written out from afar
      if (words) sink(words);
      this.changed();
      return;
    }
    // "Kept" only of words there were.
    if (e.message) this.say(e.text ? e.message : e.message.replace(/ (The words so far are kept|Its words are in the box)\.$/, ""), e.why === "limit" || e.why === "interrupted" ? "info" : "err", ["limit", "no_key", "bad_key", "no_permission", "off"].includes(e.code ?? "") || e.why === "limit");
    // A refusal stays on show till you've read it.
    if (e.message) window.clearTimeout(this.noteTimer);
    if (e.why === "finished" && !e.text) this.say("No words were heard.");
    if (e.uncleaned === "failed" && e.text && !e.message) {
      this.say(e.cleaned?.some(Boolean) ? "Part of it couldn't be cleaned up, so those words are as you said them." : "The clean-up didn't work this time, so the words are as you said them.");
      window.clearTimeout(this.noteTimer);
    }
    this.to.ended(e);
    this.changed();
  }

  /** The release can't be seen from here on. */
  lost = () => this.do({ t: "lost", stop: this.stopsAway });
  /** Stop, and let nothing come of it. */
  stop() { window.clearTimeout(this.timer); this.hold = IDLE; this.rec?.finish("interrupted"); this.changed(); }
  /** Another microphone starts: this one stops, keeps its words and sends nothing. */
  private giveWay() {
    if (this.rec?.phase === "recording") this.say("Recording stopped, because another one started. Its words are kept.");
    this.stop();
  }

  finish = () => { if (this.stage() === "on") this.do({ t: "finish" }); };
  cancel = () => { if (this.hold.at !== "idle") this.do({ t: "cancel" }); else if (this.rec) { this.rec.cancel(); this.say("Recording thrown away."); } };
  retry = () => this.rec?.retry();
  /** Take the words as they were said instead of waiting for the edited ones. */
  skip = () => this.rec?.skip();

  /** The box is about to show something else. Listening stops; what is on show stays in the text it
   *  is in, and words still to come go to `sink`. False when nothing was going on. */
  leave(sink: (text: string) => void): boolean {
    window.clearTimeout(this.timer);
    const r = this.rec, was = this.hold.at;
    this.hold = IDLE;
    if (!r || this.sink) return false;
    if (was === "pressed") { r.drop(); return false; }
    this.sink = sink;
    if (r.mode === "live") r.leave();
    else r.finish("moved");
    this.changed();
    return true;
  }

  /** The page goes: let go of everything and say how long it was. */
  close = () => { window.clearTimeout(this.timer); this.hold = IDLE; this.rec?.leave(); };
}

// ---- whether the browser lets us ---------------------------------------------------------------

/* Whether the browser would ask. Where it can't be read (Safari, WebKitGTK) it is what happened
   last time in this browser. */
let known: boolean | null = null;
const flag = () => { try { return localStorage.getItem(PERM_KEY) === "1"; } catch { return false; } };
export function micAllowed(): boolean { return known ?? flag(); }
export function setAllowed(on: boolean) {
  if (known !== null) known = on;
  try { if (on) localStorage.setItem(PERM_KEY, "1"); else localStorage.removeItem(PERM_KEY); } catch { /* private window */ }
}
export async function watchPermission(): Promise<void> {
  try {
    const p = await navigator.permissions.query({ name: "microphone" as PermissionName });
    // Mystical's own windows answer for the microphone themselves, and some still say "prompt".
    const read = () => { known = p.state === "granted" || (p.state === "prompt" && OWN.test(navigator.userAgent) ? flag() : false); };
    read();
    p.onchange = read;
  } catch { /* not readable here */ }
}
