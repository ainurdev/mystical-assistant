/* Voice input of the whole app, outside React: what each desktop says of it, the way to the
   microphone and the keys, and the recordings that are going on. shared/dictation does the
   recording; this holds what a phone adds:

   - a recording goes on while you are in another app, so the connection has to as well: `busy` and
     `whenIdle` tell the app when it may let go of it;
   - a recording that is still being written out when you leave its chat goes in that chat's draft,
     and is on show there again when you come back, with Try again if it failed;
   - which recordings are open is noted on the phone, so one that was cut off with the app is still
     reported and its time isn't held to the full length.

   Nothing here knows a key. What a desktop allows (its level, its switches, its limits) is asked of
   it, and read again at each recording. */
import { leftOpen, VoiceRefused, createVoiceLine, behind, type Computer, type Deps, type DictationSettings, type Host, type Mic, type SocketLike, type StateRead } from "../../../shared/dictation/index.ts";
import type { NodeLink } from "../../../shared/node/index.ts";
import type { ChatSession, KeyValue, Sessions } from "../../../shared/sessions/index.ts";
import type { PhoneMic } from "../../modules/voice-mic/src/adapter.ts";
import { BoxVoice } from "./box.ts";

export const OPEN_KEY = "mystical.voice.open.1";
/** What the app is built with (src/parts.ts). */
export interface VoiceParts { mic: PhoneMic; socket(url: string): SocketLike }
export interface VoiceDeskOptions extends VoiceParts {
  link: NodeLink;
  storage: KeyValue;
  sessions: Pick<Sessions, "session" | "release">;
  /** The paired desktops, in the order of the app's lists. */
  computers(): readonly Computer[];
  /** This phone has full access there, as far as is known. */
  may(nodeId: string): boolean;
  /** The app is on the screen. */
  front(): boolean;
  /** This app's page in the phone's own settings. */
  openSettings(): void;
  now?(): number;
}

export interface VoiceDesk {
  readonly mic: PhoneMic;
  readonly host: Host;
  /** What that desktop last said; undefined before it said anything. */
  state(nodeId: string): StateRead | undefined;
  /** Its settings, where this phone may record with them. */
  settings(nodeId: string): DictationSettings | null;
  /** Ask it, unless that was just done. */
  look(nodeId: string, again?: boolean): Promise<void>;
  subscribe(changed: () => void): () => void;
  version(): number;
  may(nodeId: string): boolean;
  front(): boolean;
  computers(): readonly Computer[];
  deps(nodeId: string): Deps;
  /** The message box of one chat. The same one for as long as something of it is going on. */
  box(nodeId: string, chatId: string, session: ChatSession): BoxVoice;
  /** Hold on to it while its chat is on the screen or something of it goes on. */
  keep(box: BoxVoice): void;
  /** Words that came after you left the chat: behind what its draft says by then. */
  late(nodeId: string, chatId: string, text: string): void;
  /** Counts as going on until it is over, also when what drew it is gone. */
  track(nodeId: string, mic: Mic): void;
  busy(): boolean;
  /** Once nothing needs the connection: at once, or when the recording is over. The last one asked for counts. */
  whenIdle(then: (() => void) | null): void;
  /** Report recordings that an earlier run of the app left open. */
  sweep(): Promise<void>;
  /** That desktop lets this phone in less, or not at all: nothing goes on there. Null: all of them. */
  shut(nodeId: string | null): void;
}

const FRESH_MS = 20_000;

export function createVoiceDesk(o: VoiceDeskOptions): VoiceDesk {
  const clock = o.now ?? Date.now, said = new Map<string, { read: StateRead; at: number }>(), asking = new Map<string, Promise<void>>();
  const subs = new Set<() => void>(), going = new Map<Mic, string>(), boxes = new Map<string, BoxVoice>();
  let n = 0, reports = 0, idle: (() => void) | null = null;
  const changed = () => { n++; for (const f of [...subs]) f(); };

  // ---- which recordings are open, on the phone ----
  let open: Record<string, { s: number; at: number }> | null = null, saving: Promise<unknown> = Promise.resolve();
  const loaded = o.storage.getItem(OPEN_KEY).then((v) => { try { open = { ...(JSON.parse(v ?? "{}") as typeof open), ...open }; } catch { open ??= {}; } }, () => { open ??= {}; });
  const note: Deps["note"] = (id, seconds) => {
    open ??= {};
    if (seconds === null) delete open[id]; else open[id] = { s: seconds, at: clock() };
    saving = saving.then(() => loaded).then(() => { if (seconds === null && open) delete open[id]; return o.storage.setItem(OPEN_KEY, JSON.stringify(open)); }).catch(() => { /* then the desktop keeps its time held */ });
  };
  const line = createVoiceLine({ link: o.link, computers: o.computers, note });

  const busy = () => reports > 0 || [...going.keys()].some((m) => m.rec !== null && m.rec.phase !== "stuck");
  const settle = () => { if (idle && !busy()) { const f = idle; idle = null; f(); } };
  const finish: Deps["finish"] = async (id, s) => {
    reports++;
    try { await line.finish(id, s); } finally { reports--; settle(); }
  };

  const desk: VoiceDesk = {
    mic: o.mic,
    host: {
      lacks: () => (o.mic.has() ? null : "This phone has no microphone."),
      allowed: o.mic.allowed, ask: o.mic.ask, refused: () => {},
      asking: "To write out what you say, Mystical needs this phone’s microphone. The sound goes to ElevenLabs.",
      before: "Continue",
      mend: { label: "Open phone settings", run: o.openSettings },
      handsfree: "Record without holding",
    },
    state: (id) => said.get(id)?.read,
    settings(id) { const r = said.get(id)?.read; return r?.ok && r.state.settings.enabled && desk.may(id) ? r.state.settings : null; },
    look(id, again = false) {
      const had = said.get(id);
      if (!desk.may(id) || (!again && had?.read.ok && clock() - had.at < FRESH_MS)) return Promise.resolve();
      let p = asking.get(id);
      if (!p) asking.set(id, p = line.state(id).then((read) => {
        if (asking.get(id) !== p) return;      // shut meanwhile
        asking.delete(id);
        // Silence takes nothing back: a microphone that is there stays while the connection is gone for a moment.
        if (!read.ok && read.why === "away" && said.get(id)?.read.ok) return;
        said.set(id, { read, at: clock() });
        changed();
      }));
      return p;
    },
    subscribe: (f) => { subs.add(f); return () => { subs.delete(f); }; },
    version: () => n,
    may: o.may, front: o.front, computers: o.computers,
    deps: (id) => ({
      mic: o.mic.open, after: o.mic.after, socket: o.socket, note, finish,
      transcribe: (rid, pcm, clean) => line.transcribe(rid, pcm, clean),
      async start(of) {
        const s = desk.settings(id);
        if (!s) throw new VoiceRefused("off", "Voice input isn’t available there now.");
        return line.start(id, of, s);
      },
    }),
    box(nodeId, chatId, session) {
      const key = `${nodeId}/${chatId}`;
      let b = boxes.get(key);
      if (!b) boxes.set(key, b = new BoxVoice(desk, nodeId, chatId, session));
      return b;
    },
    keep(b) { const key = `${b.nodeId}/${b.chatId}`; if (b.shown || b.mic.rec) boxes.set(key, b); else if (boxes.get(key) === b) boxes.delete(key); },
    late(nodeId, chatId, text) {
      void o.sessions.session(nodeId, chatId).then((s) => {
        const put = (): boolean => {
          const { text: draft } = s.getSnapshot().draft, now = behind(draft, text);
          s.setDraft(now);
          return s.getSnapshot().draft.text === now;
        };
        if (put()) return o.sessions.release(s);
        // A message is on its way there, and the draft stands still until it is.
        const off = s.subscribe(() => { if (put()) { off(); o.sessions.release(s); } });
      }, () => {});
    },
    track(nodeId, mic) {
      if (going.has(mic)) return;
      going.set(mic, nodeId);
      const off = mic.subscribe(() => {
        if (mic.rec) return;
        off();
        going.delete(mic);
        for (const b of [...boxes.values()]) if (b.mic === mic) desk.keep(b);
        settle();
        if (desk.front()) void desk.look(nodeId, true);      // its spent time moved
      });
    },
    busy,
    whenIdle(then) { idle = then; settle(); },
    async sweep() {
      await loaded;
      // One that waits here for Try again isn't left: a phone that slept only stopped noting it, and
      // its end would have the desktop forget words that are paid for.
      const here = new Set([...going.keys()].map((m) => m.rec?.id));
      for (const { id, seconds } of leftOpen(open ?? {}, clock())) {
        if (here.has(id)) continue;
        try { await line.finish(id, seconds); note(id, null); } catch { /* said again next time: one desktop away doesn't hold up the rest */ }
      }
      await saving;
    },
    shut(id) {
      if (id === null) { said.clear(); asking.clear(); } else { if (!said.has(id) && !asking.has(id)) return; said.delete(id); asking.delete(id); }
      for (const [m, at] of [...going]) if (id === null || at === id) m.stop();
      changed();
    },
  };
  return desk;
}
