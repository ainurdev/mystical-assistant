/**
 * DEVELOPMENT AND TESTS ONLY. Voice input of the pretend desktops, with a pretend microphone and a
 * pretend ElevenLabs, so the app's own code runs from the button to the words in the draft.
 *
 * The answers have the shape of bridge/dictation.py `state()` and `start()`, at full access only, as
 * tests/test_dictation_endpoint.py holds them. What ElevenLabs says is as tests/fake_elevenlabs.py has it.
 * No sound is recorded, and nothing here is a key or works as a pass anywhere.
 */
import type { Deps, DictationSettings, DictationState, SocketLike } from "../../shared/dictation/index.ts";
import type { NodeLink } from "../../shared/node/index.ts";
import type { MockDesktop, MockWorld } from "../mock/index.ts";

const SETTINGS: DictationSettings = {
  enabled: true, live: true, language: "en", vocabulary: [], monthly_minutes: 300, daily_minutes: 30, max_seconds: 300,
  leave_out_fillers: true, clean_up: false, auto_send: false, voice_questions: false, voice_permissions: false, push_to_talk: null,
};
export const stateOf = (set: Partial<DictationSettings> = {}, more: Partial<DictationState> = {}): DictationState => ({
  settings: { ...SETTINGS, ...set }, defaults: SETTINGS, key_set: true, key_hint: "…made up", lends: true, nodes: false,
  usage: {
    today: { seconds: 252, held: 0, cap_seconds: 1800, cost: 0.03, warn: false }, month: { seconds: 2460, held: 0, cap_seconds: 18000, cost: 0.27, warn: false },
    room_seconds: 1548, bound_by: "daily", blocked: null,
  },
  languages: [{ id: "auto", label: "Detect the language" }, { id: "en", label: "English" }], prices: { live: 0.39, batch: 0.22, keyterms: 0.05, clean_up: 0.1, as_of: "2026-12-31" },
  rate: 0.39, ceiling_seconds: 3600, vocabulary_max: { terms: 100, term_chars: 50, all_chars: 1000 },
  ...more,
});
export const MOCK_PASS = "mock-voice-pass";

export class MockDictation {
  state: DictationState = stateOf();
  /** An older desktop: no such routes. */
  old = false;
  /** Refuses the next starts with this code, or finishes and transcribes with a 502 while `down`. */
  refuse: { code: string; [more: string]: unknown } | null = null;
  down = false;
  says = "Look at the login page, the button does nothing on a phone.";
  starts: Record<string, unknown>[] = [];
  finished: { id: string; seconds: number }[] = [];
  heard: string[] = [];
  private n = 0;

  constructor(desktop: MockDesktop) {
    const inner = desktop.handle.bind(desktop);
    desktop.handle = (from, method, path, sent) => {
      const got = inner(from, method, path, sent);          // it decides who gets in
      const [bare, query = ""] = path.split("?"), sub = /^\/node\/api\/(dictation(?:\/[a-z]+)?)$/.exec(bare!)?.[1];
      if (got.status !== 501 || !sub) return got;
      const { level } = desktop.device!;
      if (level !== "admin") return { status: 403, body: { error: `this device's access (${level}) doesn't include that` } };
      if (this.old) return { status: 404, body: { error: "not found" } };
      return this.answer(method, sub, query, (sent ?? {}) as Record<string, unknown>);
    };
  }
  private answer(method: string, sub: string, query: string, b: Record<string, unknown>) {
    if (method === "GET" && sub === "dictation") return { status: 200, body: structuredClone(this.state) };
    if (sub === "dictation/start") {
      this.starts.push(b);
      const no = this.refuse ?? (!this.state.key_set ? { code: "no_key" } : !this.state.settings.enabled ? { code: "off" } : null);
      if (no) return { status: no.code === "limit" ? 429 : 409, body: { error: "made up", ...no } };
      const how = { ...this.state.settings, ...(b.as as Partial<DictationSettings> | undefined) };
      return { status: 200, body: {
        id: typeof b.id === "string" ? b.id : `r${++this.n}`, mode: how.live && !b.seconds ? "live" : "batch", ...(how.live && !b.seconds && { url: `wss://voice.mock.invalid/?token=${MOCK_PASS}&edit=${how.clean_up && b.edit ? 1 : 0}` }),
        max_seconds: how.max_seconds ?? 3600, bound_by: "recording", clean_up: how.clean_up && !!b.edit, ...(how.leave_out_fillers && b.clean ? { leave_out: how.language } : {}),
      } };
    }
    if (this.down) return { status: 502, body: { error: "made up", code: "network" } };
    if (sub === "dictation/finish") { this.finished.push({ id: String(b.id), seconds: Number(b.seconds) }); return { status: 200, body: { ok: true } }; }
    if (sub === "dictation/transcribe") {
      this.heard.push(query);
      return { status: 200, body: { text: this.says, ...(this.state.settings.clean_up && { edited: tidy(this.says) }) } };
    }
    return { status: 404, body: { error: "not found" } };
  }
}
const tidy = (s: string) => s.replace(", the button", ". The button");

/** Gives every desktop of a mock world voice input, and its link a way to send a recording. */
export function addDictation(world: MockWorld): ReadonlyMap<string, MockDictation> {
  const link: NodeLink = world.link;
  link.upload = ({ nodeId, path, bytes }) => link.request({ nodeId, method: "POST", path, body: { bytes: bytes.length } });
  return new Map([...world.desktops].map(([id, d]) => [id, new MockDictation(d)]));
}

type Hear = Parameters<Deps["mic"]>[0];
type Gone = Parameters<Deps["mic"]>[1];
const PIECE = 1600;      // a tenth of a second
/** A microphone that hears when it is told to, or by itself (`auto`). It has the shape of the native one's adapter. */
export class MockMic {
  lacking = false;
  answer: "allowed" | "asks" | "denied" = "allowed";
  /** What the next question is answered with. */
  yes = true;
  kept = 0;
  opened = 0;
  auto: boolean;
  onFinish: (() => void) | null = null;
  private hear: Hear | null = null;
  private went: Gone | null = null;
  constructor(auto = false) { this.auto = auto; }

  has = () => !this.lacking;
  allowed = () => this.answer === "allowed";
  ask = async (): Promise<void> => {
    if (this.answer === "asks") this.answer = this.yes ? "allowed" : "denied";
    if (this.answer !== "allowed") throw Object.assign(new Error("denied"), { name: "NotAllowedError", words: "Mystical may not use the microphone, so nothing is recorded. You can allow it in this phone’s settings for the app." });
  };
  open: Deps["mic"] = async (hear, gone) => {
    this.opened++;
    this.hear = hear; this.went = gone;
    let n = 0;
    const timer = this.auto ? setInterval(() => hear(new Int16Array(PIECE), 0.35 + 0.35 * Math.sin(n++ / 2)), 100) : undefined;
    return { close: () => { clearInterval(timer); if (this.hear === hear) this.hear = this.went = null; } };
  };
  keep = () => { this.kept++; };
  after: Deps["after"] = (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

  get isOpen() { return this.hear !== null; }
  talk(ms: number): void { for (let i = 0; i < ms; i += 100) this.hear?.(new Int16Array(PIECE), 0.5); }
  /** A call, for one. */
  take(why = "A call or another app took the microphone. The words so far are kept."): void { this.went?.(why); }
}

/** ElevenLabs' live socket: a word for every three tenths of a second of sound, settled when it is asked to. */
export class MockSocket implements SocketLike {
  static says = "Look at the login page, the button does nothing on a phone.";
  static last: MockSocket | null = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  private heard = 0;
  private shown = 0;
  private words: string[];
  private edit: boolean;
  private over = false;
  constructor(url: string) {
    if (!url.includes(MOCK_PASS)) throw new Error("not one of the mock's");
    this.edit = url.includes("edit=1");
    this.words = MockSocket.says.split(" ");
    MockSocket.last = this;
    setTimeout(() => this.tell({ message_type: "session_started" }), 0);
  }
  private tell(m: object): void { if (!this.over) this.onmessage?.({ data: JSON.stringify(m) } as MessageEvent); }
  send(raw: string): void {
    const m = JSON.parse(raw) as { audio_base_64: string; commit: boolean };
    this.heard += (m.audio_base_64.length * 0.75) / 2 / 16000;
    const n = Math.min(this.words.length, Math.floor(this.heard / 0.3));
    if (m.commit) {
      const text = this.words.slice(0, n).join(" ");
      this.words = this.words.slice(n);
      this.heard = this.shown = 0;
      setTimeout(() => this.tell({ message_type: "committed_transcript", text }), 20);
      if (this.edit && text) setTimeout(() => this.tell({ message_type: "edited_transcript", text, edited_text: tidy(text) }), 1200);
    } else if (n > this.shown) { this.shown = n; this.tell({ message_type: "partial_transcript", text: this.words.slice(0, n).join(" ") }); }
  }
  close(): void { this.over = true; }
  /** The line breaks. */
  drop(): void { const f = this.onclose; this.over = true; f?.({} as CloseEvent); }
}
