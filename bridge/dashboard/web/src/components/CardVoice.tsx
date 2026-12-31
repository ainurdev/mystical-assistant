import { useEffect, useRef, useState } from "react";
import { MicButton, VoiceStrip, useDictation, useMic, useMicStage } from "./Voice";
import { notify } from "./hud/Notifications";
import { SEND_PAUSE_MS } from "../../../../../shared/dictation/recorder.ts";
import { permissionAnswer } from "../../../../../shared/dictation/answers.ts";

/* The microphone of a card that waits on you: a question's (it fills in, you press the button) and
   a permission's (one of a few whole phrases, shared/dictation/answers). Each is its own switch in SETTINGS ▸
   Voice, off to start with, and the message box's recording never comes here. What was said holds
   for the card as it was when you began: `id` is all that is on it, and once that is different, or
   the card is gone, the words answer nothing. */

const GONE = "The card changed while you spoke, so nothing was answered.";

function useCardMic(id: string, heard: (text: string) => string, session: string | null, clean: boolean) {
  const [words, setWords] = useState("");
  const [said, setSaid] = useState("");
  const now = useRef(id);
  now.current = id;
  const began = useRef<string | null>(null);
  // Gone with the card: nobody is left here to say so. Before the microphone's own, which ends the recording.
  useEffect(() => () => { if (began.current !== null) { began.current = null; notify("info", GONE); } }, []);
  const mic = useMic({
    began: () => { began.current = now.current; setWords(""); setSaid(""); },
    partial: setWords,
    settled: () => {},
    ended: (e) => {
      const of = began.current;
      began.current = null;
      setWords("");
      if (e.why === "cancelled" || e.why === "failed") return;
      if (of !== now.current) { setSaid(GONE); return; }
      if (e.why === "interrupted") { setSaid("Recording stopped, because you left this window. Nothing was answered."); return; }
      if (e.why !== "finished") { setSaid("The recording was cut off, so nothing was answered."); return; }
      if (e.text) setSaid(`Heard “${e.text}”. ${heard(e.text)}`);
    },
  }, { stopsAway: true, clean, session });     // away from the window you can't see the card, so there it stops
  return { mic, words, said, setSaid, now };
}

/** A question card's: `onHeard` fills the answer in and says what it did. */
export function QuestionVoice({ id, session, onHeard, off }: { id: string; session: string | null; onHeard: (text: string) => string; off?: boolean }) {
  const on = useDictation()?.settings;
  return on?.enabled && on.voice_questions ? <QuestionMic id={id} session={session} onHeard={onHeard} off={off} /> : null;
}
function QuestionMic({ id, session, onHeard, off }: { id: string; session: string | null; onHeard: (text: string) => string; off?: boolean }) {
  const { mic, words, said } = useCardMic(id, onHeard, session, true);
  return <CardStrip mic={mic} words={words} said={said} off={off} what="your answer" ask="Say an option, or your own answer. You still press the button." warn="Any voice it hears can answer." />;
}

/** A permission card's. `act` is the click's own handler: Allow (this once) or Deny. */
export function PermissionVoice({ id, session, act, off }: { id: string; session: string | null; act: (which: "allow" | "deny") => void; off?: boolean }) {
  const on = useDictation()?.settings;
  return on?.enabled && on.voice_permissions ? <PermissionMic id={id} session={session} act={act} off={off} /> : null;
}
function PermissionMic({ id, session, act, off }: { id: string; session: string | null; act: (which: "allow" | "deny") => void; off?: boolean }) {
  const [due, setDue] = useState<{ which: "allow" | "deny"; id: string } | null>(null);
  const { mic, words, said, setSaid, now } = useCardMic(id, (text) => {
    const which = permissionAnswer(text);
    if (!which) return "Only “allow” or “deny” on its own counts, so nothing was answered.";
    setDue({ which, id: now.current });
    return which === "allow" ? "Allowing this once…" : "Denying…";
  }, session, false);     // every word as it was said: a tidied phrase could allow what an unclear one didn't
  const go = useRef(act);
  go.current = act;
  const stage = useMicStage(mic);
  useEffect(() => {
    if (!due) return;
    if (due.id !== id || off) { setDue(null); setSaid(GONE); return; }
    const t = window.setTimeout(() => {
      setDue(null);
      notify("info", due.which === "allow" ? "Allowed once, by voice" : "Denied, by voice");
      go.current(due.which);
    }, SEND_PAUSE_MS);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); setDue(null); setSaid("Stopped. Nothing was answered."); } };
    window.addEventListener("keydown", esc, true);
    return () => { window.clearTimeout(t); window.removeEventListener("keydown", esc, true); };
  }, [due, id, off, setSaid]);
  // A new recording takes the place of what the last one was about to do.
  useEffect(() => { if (stage === "on") setDue(null); }, [stage]);
  return <CardStrip mic={mic} words={words} said={said} off={off} what="allow or deny" ask="Say “allow” or “deny”. It counts for this one request." warn="Any voice it hears can answer."
    stop={due ? () => { setDue(null); setSaid("Stopped. Nothing was answered."); } : undefined} />;
}

function CardStrip({ mic, words, said, off, what, ask, warn, stop }: {
  mic: ReturnType<typeof useMic>; words: string; said: string; off?: boolean; what: string; ask: string; warn: string; stop?: () => void;
}) {
  return (
    <div className="vc-card" data-voice-home="">
      <VoiceStrip mic={mic} card />
      <div className="vc-cardline">
        <MicButton mic={mic} what={what} off={off ? "Sending" : undefined} />
        <span className="vc-say" role="status">{words ? <em>{words}</em> : said || <>{ask} <span className="vc-near">{warn}</span></>}</span>
        {stop && <button type="button" className="vc-act" onClick={stop}>Stop <kbd>Esc</kbd></button>}
      </div>
    </div>
  );
}
