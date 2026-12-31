/* The microphone of one chat's message box. The words are in the draft from the moment they are
   heard, so whatever ends the app leaves them there. SpokenBox says where they go; this carries them
   between it and the chat's session, and holds the moment before a message sends itself. */
import { mayAutoSend, Mic, SEND_PAUSE_MS, SpokenBox, type End } from "../../../shared/dictation/index.ts";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import type { VoiceDesk } from "./desk.ts";

/** What the message box says of itself. */
export interface BoxPlace {
  /** Something waits for an answer that a message could be taken for. */
  asked(): boolean;
  /** A tap on Send would do something. */
  ready(): boolean;
  send(): void;
}
/** With a screen reader a second is over before "Don't send" was read out. */
export const SLOW_PAUSE_MS = 6000;

export class BoxVoice {
  readonly mic: Mic;
  /** The moment before it sends by itself. `more`: there was text before you spoke. */
  sending: { more: boolean } | null = null;
  place: BoxPlace | null = null;
  slow = false;
  /** Its chat is on the screen. */
  shown = false;
  private words = new SpokenBox();
  private had = false;
  /** The draft stood still while a message left; what was heard goes in after that. */
  private owed = false;
  private stopFuse: (() => void) | null = null;
  private subs = new Set<() => void>();
  private n = 0;
  private desk: VoiceDesk;
  private session: ChatSession;
  readonly nodeId: string;
  readonly chatId: string;

  constructor(desk: VoiceDesk, nodeId: string, chatId: string, session: ChatSession) {
    this.desk = desk; this.nodeId = nodeId; this.chatId = chatId; this.session = session;
    this.mic = new Mic({
      refuses: () => this.refuses(),
      began: () => this.began(),
      partial: (t) => this.put(() => this.words.partial(t)),
      settled: (t) => this.put(() => this.words.settle(t)),
      ended: (e) => this.ended(e),
    }, desk.deps(nodeId), desk.host);
    this.mic.clean = this.mic.edit = true;
    this.mic.session = chatId;
    this.mic.subscribe(this.changed);
  }

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  version = () => this.n;
  private changed = () => { this.n++; for (const f of [...this.subs]) f(); };

  /** Its chat is on the screen, until what this returns is called. */
  open(session: ChatSession): () => void {
    this.session = session;
    this.shown = true;
    this.desk.keep(this);
    void this.desk.look(this.nodeId);
    const off = session.subscribe(this.moved);
    return () => {
      off();
      this.shown = false;
      this.place = null;
      this.dontSend();
      this.mic.leave((t) => this.desk.late(this.nodeId, this.chatId, t));
      this.words.end();
      this.desk.keep(this);
    };
  }

  private get draft() { return this.session.getSnapshot().draft.text; }
  /** Somebody typed, or the chat put something else there. */
  private moved = () => {
    if (this.owed) { if (!this.session.getSnapshot().busy) this.write(); return; }
    if (this.mic.stage() !== "off") this.words.typed(this.draft);
    if (this.sending && this.draft !== this.words.text) this.dontSend();
    if (!this.draft) this.mic.unoffer();
  };
  private put(f: () => void) { if (!this.owed) this.words.typed(this.draft); f(); this.write(); }
  private write() { const { text } = this.words; this.session.setDraft(text); this.owed = this.draft !== text; }

  private refuses(): string | null {
    const s = this.desk.state(this.nodeId), { busy } = this.session.getSnapshot();
    if (!this.desk.settings(this.nodeId)) return "Voice input isn’t available there now.";
    if (busy) return "Your message is on its way. Try again in a moment.";
    // With another computer paired, or one behind this one, a key may be found there.
    if (s?.ok && !s.state.key_set && !s.state.nodes && this.desk.computers().length < 2) {
      return `Voice input needs your own ElevenLabs key. Add it on ${this.desk.computers()[0]?.name ?? "your computer"}, in Settings ▸ Voice there.`;
    }
    return null;
  }

  private began() {
    this.dontSend();
    void this.desk.look(this.nodeId, true);      // what may happen at the end is the desktop's word of now
    this.desk.track(this.nodeId, this.mic);
    const s = this.desk.state(this.nodeId);
    this.mic.state = s?.ok ? { ...s.state, nodes: true } : null;      // for how near a limit is; whose key is found by asking
    this.words.typed(this.draft);
    this.had = !!this.draft.trim();
    this.words.begin();
    this.desk.mic.onFinish = this.mic.finish;
    this.desk.mic.keep();
  }

  private ended(e: End) {
    const { mic, words } = this;
    if (e.why === "cancelled") this.put(() => words.cancel());
    else if (e.cleaned) {
      let got = "same" as ReturnType<SpokenBox["clean"]>;
      this.put(() => { got = words.clean(e.cleaned!); });
      if (got === "changed") mic.offer((e.message ? `${e.message} ` : "") + (e.uncleaned ? "Cleaned up, except for a part that didn’t work." : "Cleaned up."), "Use my original words", () => {
        this.dontSend();
        let back = false;
        this.put(() => { back = words.original(); });
        if (!back) mic.say("You’ve changed those words since, so they stay as they are.");
      });
      else if (got === "yours") mic.say("You changed these words meanwhile, so they weren’t cleaned up.");
    } else words.end();
    if (!this.owed && this.desk.front() && this.place && mayAutoSend(e, !!this.desk.settings(this.nodeId)?.auto_send, { asked: this.place.asked(), sameChat: this.shown })) this.aim();
  }

  private aim() {
    this.sending = { more: this.had };
    this.stopFuse = this.desk.mic.after(this.slow ? SLOW_PAUSE_MS : SEND_PAUSE_MS, () => {
      const go = this.sending && this.desk.front() && this.place && !this.place.asked();
      this.dontSend();
      if (!go) return;
      if (this.place!.ready()) this.place!.send();
      else this.mic.say("Not sent: this chat can’t take a message right now. Your words are still here.");
    });
    this.changed();
  }
  dontSend = () => { this.stopFuse?.(); this.stopFuse = null; if (this.sending) { this.sending = null; this.changed(); } };

  /** The app left the screen, or your finger can't be followed any more. Held, it records on as if locked. Nothing sends itself unseen. */
  away = () => { this.dontSend(); this.mic.lost(); };

  /** A tap on Send while you speak finishes the recording instead, and words that are still being written out are waited for. */
  speaking(): boolean {
    const at = this.mic.stage();
    if (at === "on") this.mic.finish();
    return at === "on" || (at === "after" && !this.mic.away);
  }
}
