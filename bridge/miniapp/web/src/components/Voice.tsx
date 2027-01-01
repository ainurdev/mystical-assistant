import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Mic, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useChat } from "../lib/chat";
import type { Voice, VoiceState } from "../lib/voice";
import { sweep } from "../lib/voicedeps";
import "../voice.css";

/* The microphone in the message box and the strip above the text that says what it is doing: the
   dashboard's look (its components/Voice.tsx), pressed instead of held. lib/voice does the work;
   lib/chat owns it and puts its words in the box, because they can come after this has left the
   screen. */

const KEY = ["dictation"];

/** The chat's microphone, followed here: this redraws ten times a second while it hears. Only the
 *  button and the strip use it. */
function useVoice(): Voice {
  const { voice } = useChat();
  useSyncExternalStore(voice.subscribe, voice.version);
  return voice;
}

/** Whether it takes the box's Send with it: words are on their way into this chat's draft. For the
 *  composer, which redraws only when this changes. */
export function useSpeaking(): "recording" | "writing" | null {
  const { voice } = useChat();
  return useSyncExternalStore(voice.subscribe, () =>
    voice.away || (voice.phase !== "recording" && voice.phase !== "writing") ? null : voice.phase);
}

export function MicButton({ off }: { off: boolean }) {
  const voice = useVoice(), qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api.dictation(), retry: false, staleTime: 60_000 });
  const state: VoiceState | "old" | null = q.error instanceof ApiError && q.error.status === 404 ? "old" : q.data ?? null;
  const on = voice.phase === "recording", idle = voice.phase === "off";
  // Leaving the chat's page takes the strip along, so the recording stops.
  useEffect(() => () => voice.gone("page"), [voice]);
  // Spent time and what is left of a limit move with each recording.
  // sweep: at the start for what a crashed page left, and after each for one that couldn't be ended.
  useEffect(() => { if (idle) { void qc.invalidateQueries({ queryKey: KEY }); void sweep(() => voice.holds); } }, [idle, qc]);
  return (
    <button
      type="button"
      className="vc-btn"
      data-at={voice.phase}
      disabled={off || (!idle && !on)}
      aria-label={on ? "Finish recording" : "Record your message by voice"}
      title={on ? "Finish" : "Press and talk, then press again to finish. The sound goes to ElevenLabs."}
      // The box keeps the focus, and with it the keyboard.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        voice.press(state);
        // Refused by what was last read: the key may have been added since, so the next press knows.
        if (state === "old" || (state && (!state.key_set || !state.settings.enabled))) void q.refetch();
      }}
    >
      {on ? <Check size={18} strokeWidth={2.2} aria-hidden /> : <Mic size={18} strokeWidth={1.8} aria-hidden />}
    </button>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const BOUND: Record<string, string> = { daily: "of today's limit", monthly: "of this month's limit" };

/** Whether something lies over the strip. Asked of the page itself, so a new sheet or full-screen view
 *  needs no wiring here. All of three points across it have to be covered: a small bubble over one
 *  end leaves the rest to see. */
function covered(strip: HTMLElement): boolean {
  const r = strip.getBoundingClientRect(), bar = strip.closest(".mcomp");
  if (!r.width || !r.height) return true;             // taken off the screen by what is shown instead
  return [0.1, 0.5, 0.9].every((x) => {
    const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2);
    // Nothing: that point is outside the window (a keyboard sliding in). The page itself: an open
    // menu takes the presses from all but itself, so it isn't over this point.
    if (!hit || hit === document.documentElement || hit === document.body) return false;
    // A layer drawn from inside the bar still covers it.
    for (let el: Element | null = hit; el; el = el.parentElement) {
      if (el === bar) return false;
      if (getComputedStyle(el).position === "fixed") return true;
    }
    return true;
  });
}

/** What is going on, above the text. Nothing while nothing is. */
export function VoiceStrip() {
  const voice = useVoice(), { phase, note, remaining } = voice;
  const usage = useQueryClient().getQueryData<VoiceState>(KEY)?.usage;
  const strip = useRef<HTMLDivElement>(null), recording = phase === "recording";
  // Nothing may record where you can't see that it does. Twice in a row, so a passing one is let by.
  useEffect(() => {
    if (!recording) return;
    let misses = 0;
    const t = setInterval(() => {
      misses = strip.current && covered(strip.current) ? misses + 1 : 0;
      if (misses > 1) voice.gone("covered");
    }, 500);
    return () => clearInterval(t);
  }, [recording, voice]);
  const near = usage && ([["today", "today"], ["month", "this month"]] as const).find(([k]) => usage[k].warn);
  const cancel = <button type="button" className="vc-act" onClick={voice.cancel}>Cancel</button>;
  let body = null, spoken = "";
  if (phase === "opening") {
    spoken = "Opening the microphone";
    body = <><span className="vc-dot wait" aria-hidden /><span className="vc-say">Opening the microphone. Allow it if you're asked.</span>{cancel}</>;
  } else if (phase === "recording") {
    spoken = "Recording. Press Finish recording to end it.";
    body = (<>
      <span className="vc-dot" aria-hidden /><span className="vc-clock" aria-hidden>{clock(voice.seconds)}</span>
      <span className="vc-level" style={{ "--level": voice.level } as CSSProperties} aria-hidden><i /><i /><i /><i /><i /></span>
      {remaining !== null && remaining <= 30
        ? <span className="vc-say warn">{Math.max(0, Math.ceil(remaining))} s left {BOUND[voice.boundBy] ?? "for one recording"}</span>
        : <span className="vc-say">Press ✓ to finish</span>}
      {near && <span className="vc-near">{Math.floor(usage[near[0]].seconds / 60)} of {Math.round((usage[near[0]].cap_seconds ?? 0) / 60)} min used {near[1]}</span>}
      {cancel}
    </>);
  } else if (phase === "writing") {
    spoken = "Writing out your words";
    body = (<>
      <span className="vc-dot wait" aria-hidden />
      <span className="vc-say">{voice.away ? "Writing out the recording from the other chat. Its words go to that chat." : `Writing out ${clock(voice.seconds)} of speech…`}</span>
      {cancel}
    </>);
  } else if (phase === "stuck") {
    spoken = voice.message;
    body = (<>
      <span className="vc-say err">{voice.message} The recording is still here{voice.away ? ", for the other chat" : ""}.</span>
      <button type="button" className="vc-act" onClick={voice.retry}>Try again</button>
      <button type="button" className="vc-act" onClick={voice.cancel}>Discard</button>
    </>);
  } else if (note) {
    spoken = note.text;
    body = (<>
      <span className={`vc-say ${note.tone}`}>{note.text}</span>
      <button type="button" className="vc-x" onClick={() => voice.say("")} aria-label="Dismiss"><X size={14} aria-hidden /></button>
    </>);
  }
  return (<>
    <span className="sr-only" role={phase === "stuck" || note?.tone === "err" ? "alert" : "status"}>{spoken}</span>
    {body && <div ref={strip} className="vc-strip" data-voice={phase === "off" ? "note" : phase}>{body}</div>}
  </>);
}
