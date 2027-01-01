/* Whose ElevenLabs key a recording on the phone runs on, and the way to it. The key itself stays on
   its computer: what comes here is a pass good for one recording, or nothing but an id.

     the computer the chat is on has a key    that one, under its limits. It decides for a chat that
                                              runs on yet another machine (bridge/dictation_node.py)
     it has none                              the first of your other paired computers, in the app's own
                                              order, that has one, lets this phone in fully and has
                                              voice input on
     nobody has one                           refused, with where to add one

   Only a missing key moves on. A key that is refused, out of credit or over its limit is an answer,
   and so is a computer that can't be reached: another key would quietly pay for it.

   How it records and what a voice may do is always the chat's own computer's word, whichever key
   pays. A recording is named "<computer>|<its id there>", so its end, its upload and a late report
   go where it was let in, also after the app was closed. */

import { linkCode, type LinkResponse, type NodeLink } from "../node/link.ts";
import type { RecordingFor, StartAnswer, Written } from "./recorder.ts";
import type { DictationSettings, DictationState } from "./types.ts";

export interface Computer { id: string; name: string }
/** Why a computer's voice settings can't be read. old: no such thing there. */
export type NoState = "old" | "access" | "away" | "failed";
export type StateRead = { ok: true; state: DictationState } | { ok: false; why: NoState };

/** dictation.HOW: how to record, which goes along to the computer whose key pays. */
const HOW = ["live", "language", "vocabulary", "leave_out_fillers", "clean_up"] as const;
const howOf = (s: DictationSettings) => Object.fromEntries(HOW.map((k) => [k, s[k]]));

/** Refused in words for a person, with the code a client acts on (as the dashboard's requests throw it). */
export class VoiceRefused extends Error {
  /** `maybe`: a recording that may have been let in, unheard. */
  readonly data: { code: string; maybe?: string };
  constructor(code: string, message: string, maybe?: string) { super(message); this.data = { code, ...(maybe && { maybe }) }; }
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const KEY_WORDS: Record<string, string> = {
  bad_key: "ElevenLabs doesn't accept the key",
  no_permission: "The key isn't allowed to use Speech to Text",
  no_credit: "There is no ElevenLabs credit left",
  terms: "ElevenLabs asks you to accept its terms first",
};
/** A computer's refusal, told apart from this phone: its own words send you to "Settings" and "this computer". */
function words(code: string, body: Record<string, unknown>, name: string): string {
  const at = typeof body.where === "string" && body.where ? body.where.slice(0, 60) : name;     // the machine the chat runs on
  if (code === "limit") {
    const when = { daily: " for today", monthly: " for this month" }[String(body.limit)] ?? "";
    // Some is left, but less than a recording that is already made.
    if (typeof body.left === "number") return `This recording is longer than what is left of the voice input limit${when} on ${at}. You can raise it in Settings ▸ Voice there.`;
    return `The voice input limit${when} on ${at} is used up. You can raise it in Settings ▸ Voice there.`;
  }
  if (code === "off") return `Voice input is off on ${at}. Turn it on in Settings ▸ Voice there.`;
  if (KEY_WORDS[code]) return `${KEY_WORDS[code]} (the key on ${at}).`;
  if (code === "busy") return "ElevenLabs is busy or has too many recordings from you at once. Try again in a moment.";
  if (code === "network") return `${at} couldn't reach ElevenLabs. Check its internet connection.`;
  if (["too_long", "lost", "running", "done", "gone"].includes(code) && typeof body.error === "string") return body.error.slice(0, 300);
  return `${at} refused the recording.`;
}
export const accessWords = (name: string): string => `Voice input needs full access on ${name}. On that computer you can give this phone more access.`;
export const oldWords = (name: string): string => `${name} runs an older Mystical without voice input for phones. Update it to use the microphone.`;

export interface VoiceLine {
  state(nodeId: string): Promise<StateRead>;
  /** For a chat on `home`. `settings`: that computer's, as last read. */
  start(home: string, of: RecordingFor, settings: DictationSettings): Promise<StartAnswer>;
  /** Rejects when it should be said again later; a recording nobody knows is done with. */
  finish(id: string, seconds: number): Promise<void>;
  transcribe(id: string, pcm: Int16Array, clean: boolean): Promise<Written>;
}
export interface VoiceLineOptions {
  link: NodeLink;
  /** Your paired computers, in the order the app lists them. */
  computers(): readonly Computer[];
  /** Remember one that may have been let in without an answer, so it is reported (Deps.note). */
  note(id: string, seconds: number): void;
  /** 32 hex characters. */
  newId?(): string;
}
const hex = (): string => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

export function createVoiceLine({ link, computers, note, newId = hex }: VoiceLineOptions): VoiceLine {
  const nameOf = (id: string) => computers().find((c) => c.id === id)?.name ?? "That computer";
  /** Settings whose key pays for a recording that is open, when it isn't the chat's own computer's. */
  const lent = new Map<string, object>();

  async function state(nodeId: string): Promise<StateRead> {
    let got: LinkResponse;
    try { got = await link.request({ nodeId, method: "GET", path: "/node/api/dictation" }); }
    catch { return { ok: false, why: "away" }; }
    if (got.status === 200 && isObject(got.body) && isObject(got.body.settings) && isObject(got.body.usage)) return { ok: true, state: got.body as unknown as DictationState };
    return { ok: false, why: got.status === 404 ? "old" : got.status === 403 ? "access" : got.status === 401 ? "away" : "failed" };
  }

  async function ask(nodeId: string, body: Record<string, unknown>): Promise<StartAnswer> {
    const name = nameOf(nodeId), id = newId();
    let got: LinkResponse;
    try { got = await link.request({ nodeId, method: "POST", path: "/node/api/dictation/start", body: { ...body, id } }); }
    catch (e) {
      // It may have been let in, and is held to its whole length till somebody ends it.
      const maybe = linkCode(e) !== "not_sent" ? `${nodeId}|${id}` : undefined;
      if (maybe) note(maybe, 0);
      throw new VoiceRefused("away", `${name} can't be reached.`, maybe);
    }
    const b = isObject(got.body) ? got.body : {};
    if (got.status === 200 && typeof b.id === "string" && typeof b.max_seconds === "number" && (b.mode === "batch" || (b.mode === "live" && typeof b.url === "string"))) return b as unknown as StartAnswer;
    if (got.status === 403) throw new VoiceRefused("access", accessWords(name));
    if (got.status === 404) throw new VoiceRefused("old", oldWords(name));
    const code = typeof b.code === "string" ? b.code : "failed";
    throw new VoiceRefused(code, words(code, b, name));
  }

  return {
    state,
    async start(home, { clean, edit, session, seconds }, settings) {
      const several = computers().length > 1, whole = seconds ? { seconds } : {};
      const named = (r: StartAnswer, id: string): StartAnswer => ({ ...r, id: `${id}|${r.id}`, ...(several && !r.where && { where: { id, name: nameOf(id) } }) });
      try { return named(await ask(home, { clean, edit, session, ...whole }), home); }
      catch (e) { if (!(e instanceof VoiceRefused) || e.data.code !== "no_key") throw e; }
      for (const { id } of computers()) {
        if (id === home) continue;
        const s = await state(id);
        if (!s.ok || !s.state.lends || !s.state.key_set || !s.state.settings.enabled) continue;
        const how = howOf(settings);
        try {
          const r = named(await ask(id, { clean, edit, as: how, ...whole }), id);
          lent.set(r.id, how);
          return { ...r, usage: s.state.usage };
        } catch (e) { if (!(e instanceof VoiceRefused) || !["no_key", "off", "access"].includes(e.data.code)) throw e; }     // changed since it was asked
      }
      throw new VoiceRefused("no_key", `No ElevenLabs key was found. Add one on ${nameOf(home)}, in Settings ▸ Voice there.`);
    },

    async finish(id, seconds) {
      const [nodeId = "", rid = ""] = id.split("|");
      const got = await link.request({ nodeId, method: "POST", path: "/node/api/dictation/finish", body: { id: rid, seconds } }).catch((e: unknown) => {
        // A computer that was unpaired since: nobody to tell.
        if (linkCode(e) === "not_paired") return { status: 404, body: null };
        throw e;
      });
      if (got.status !== 200 && got.status !== 404) throw new Error(`HTTP ${got.status}`);
      lent.delete(id);
    },

    async transcribe(id, pcm, clean) {
      const [nodeId = "", rid = ""] = id.split("|"), name = nameOf(nodeId), how = lent.get(id);
      if (!link.upload) throw new VoiceRefused("app", "This version of the app can't send a whole recording. Turn on live transcription on the computer, or update the app.");
      const q = [`id=${encodeURIComponent(rid)}`, ...(clean ? ["clean=1"] : []), ...(how ? [`as=${encodeURIComponent(JSON.stringify(how))}`] : [])].join("&");
      let got: LinkResponse;
      try { got = await link.upload({ nodeId, path: `/node/api/dictation/transcribe?${q}`, bytes: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) }); }
      catch { throw new VoiceRefused("away", `The connection to ${name} broke before the text came back.`); }
      const b = isObject(got.body) ? got.body : {};
      if (got.status === 200 && typeof b.text === "string") return { text: b.text, ...(b.edited !== undefined && { edited: typeof b.edited === "string" ? b.edited : null }) };
      const code = typeof b.code === "string" ? b.code : "failed";
      throw new VoiceRefused(code, got.status === 403 ? accessWords(name) : words(code, b, name));
    },
  };
}
