/* One microphone button: the hold (gesture.ts) working a recording (recorder.ts), for a place the
   words go to. The message box has one and so has each card that takes a voice; `Mic` keeps them
   apart, and only one records at a time in this page or app.

   Outside React, because it hears ten times a second: the dashboard's components/Voice.tsx and the
   phone's src/voice draw it through `subscribe`, and the box around it only follows `stage`. What
   differs between a browser and a phone, asking to use the microphone, comes in as `Host`. */

import { HOLD_MS, IDLE, step, type Hold, type HoldEvent } from "./gesture.ts";
import { Recorder, micWords, type Deps, type End } from "./recorder.ts";
import type { DictationState } from "./types.ts";

export interface MicTarget {
  /** Why nothing can be recorded here now, in words; null when it can. */
  refuses?(): string | null;
  began(): void;
  partial(text: string): void;
  settled(text: string): void;
  ended(e: End): void;
}
export interface Note { text: string; tone: "info" | "err"; /** Offers Settings ▸ Voice. */ settings?: boolean; /** One thing to do about it. */ act?: { label: string; run(): void } }
/** Whose microphone it is, and how it is asked for. */
export interface Host {
  /** Why there is no microphone here at all; null when there is. */
  lacks(): string | null;
  /** Whether it opens without the system asking first. */
  allowed(): boolean;
  /** Have the system ask. Rejects with what micWords reads. */
  ask(): Promise<void>;
  /** Opening it showed that this isn't allowed any more. */
  refused(): void;
  /** Said while the system asks. */
  asking: string;
  /** The system's question covers what is said, so it comes after a tap on this. */
  before?: string;
  /** What to do about a refusal, where something can be done from here. */
  mend?: { label: string; run(): void };
  /** Offered with the hint after a tap, for who can't hold. Without it another way is there already, as Enter in a browser. */
  handsfree?: string;
}
/** What the place around the microphone has to know. */
export type Stage = "off" | "on" | "after" | "stuck";

const HINT = "Hold to record and let go when you're done. Drag up to keep it recording.";
const HINT_KEYS = "Hold the keys while you talk and let go when you're done. Arrow up keeps it recording.";

type Timer = ReturnType<typeof setTimeout> | undefined;

export class Mic {
  hold: Hold = IDLE;
  rec: Recorder | null = null;
  note: Note | null = null;
  asking = false;
  state: DictationState | null = null;      // the settings as last read, given by the component
  to: MicTarget;
  /** Stop when the window loses the focus, instead of recording on (the cards). */
  stopsAway = false;
  /** Its words may be tidied (recorder.ts). Off where what was really said decides. */
  clean = false;
  /** ... and may be edited after recording, if that is on. */
  edit = false;
  /** The chat it is made in: that chat's machine decides whose key (bridge/dictation_node.py). */
  session: string | null = null;
  private deps: Deps;
  private host: Host;
  private timer: Timer;
  private noteTimer: Timer;
  private subs = new Set<() => void>();
  /** Where the words go once the box shows something else: another chat, or a card. */
  private sink: ((text: string) => void) | null = null;
  private late = "";
  private static active: Mic | null = null;

  constructor(to: MicTarget, deps: Deps, host: Host) { this.to = to; this.deps = deps; this.host = host; }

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
    clearTimeout(this.noteTimer);
    this.note = text ? { text, tone, settings } : null;
    if (text && tone === "info" && !settings) this.noteTimer = setTimeout(() => { this.note = null; this.changed(); }, 6000);
    this.changed();
  }

  /** Said with something to do about it, and there till it is done, dismissed or overtaken. */
  offer(text: string, label: string, run: () => void) {
    this.say(text);
    clearTimeout(this.noteTimer);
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
    if (next.at !== "pressed") clearTimeout(this.timer);
    else if (from.at === "idle") this.timer = setTimeout(() => this.do({ t: "held" }), HOLD_MS);
    for (const a of acts) {
      const r = this.rec;
      if (a === "arm") this.arm();
      else if (a === "begin") { this.to.began(); void r?.begin(); }
      else if (a === "finish") r?.finish();
      else if (a === "interrupt") r?.finish("interrupted");
      else if (a === "cancel") { r?.cancel(); this.say("Recording thrown away."); }
      else if (a === "drop") r?.drop();
      else if (a === "hint" && this.host.handsfree && from.at !== "idle" && from.at !== "locked" && from.by === "pointer") this.offer(HINT, this.host.handsfree, () => this.do({ t: "activate" }));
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
    const lacks = this.host.lacks();
    if (lacks) { this.say(lacks, "err"); return false; }
    if (!this.host.allowed()) { if (this.host.before) this.offer(this.host.asking, this.host.before, () => void this.ask()); else void this.ask(); return false; }
    return true;
  }

  /** The system's own question comes first, and by the time it's answered nobody is holding
   *  anything: nothing records until you ask again. */
  private async ask() {
    this.asking = true;
    this.say(this.host.asking);
    clearTimeout(this.noteTimer);
    try {
      await this.host.ask();
      this.asking = false;
      this.say("Microphone allowed. Hold to record.");
    } catch (e) {
      this.asking = false;
      const w = micWords(e);
      this.say(w.message, "err");
      this.mendable(w.code);
    }
  }
  private mendable(code?: string) {
    if (code !== "denied" || !this.host.mend || !this.note) return;
    this.note = { ...this.note, act: this.host.mend };
    this.changed();
  }

  private arm() {
    if (Mic.active && Mic.active !== this) Mic.active.giveWay();
    Mic.active = this;
    clearTimeout(this.noteTimer);
    this.note = null;
    this.sink = null;
    this.late = "";
    const rec: Recorder = new Recorder(this.deps, {
      partial: (t) => { if (!this.sink) this.to.partial(t); },
      settled: (t) => { if (this.sink) this.late = this.late ? `${this.late} ${t}` : t; else this.to.settled(t); },
      changed: () => {
        if (this.rec !== rec) return;
        // It stopped by itself and waits: nobody holds or locks anything now, so no button says Finish.
        if (rec.phase === "stuck") this.hold = IDLE;
        this.changed();
      },
      ended: (e) => { if (this.rec === rec) this.ended(e); },
    }, { clean: this.clean, edit: this.edit, session: this.session });
    this.rec = rec;
    void rec.arm();
  }

  private ended(e: End) {
    this.rec = null;
    if (Mic.active === this) Mic.active = null;
    clearTimeout(this.timer);
    this.hold = step(this.hold, { t: "ended" })[0];
    if (e.code === "denied") this.host.refused();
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
    if (e.message) { clearTimeout(this.noteTimer); this.mendable(e.code); }
    if (e.why === "finished" && !e.text) this.say("No words were heard.");
    if (e.uncleaned === "failed" && e.text && !e.message) {
      this.say(e.cleaned?.some(Boolean) ? "Part of it couldn't be cleaned up, so those words are as you said them." : "The clean-up didn't work this time, so the words are as you said them.");
      clearTimeout(this.noteTimer);
    }
    this.to.ended(e);
    this.changed();
  }

  /** The release can't be seen from here on. */
  lost = () => this.do({ t: "lost", stop: this.stopsAway });
  /** Stop, and let nothing come of it. */
  stop() { clearTimeout(this.timer); this.hold = IDLE; this.rec?.finish("interrupted"); this.changed(); }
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
    clearTimeout(this.timer);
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
  close = () => { clearTimeout(this.timer); this.hold = IDLE; this.rec?.leave(); };
}
