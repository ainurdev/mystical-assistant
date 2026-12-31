/* The microphone of a card that waits for you: a question's fills the answer in and you press the
   button; a permission's takes one of a few whole phrases (shared/dictation/answers.ts). Each is a
   switch of its own on the desktop, off to start with. What was said holds for the card as it was
   when you began, and leaving the app stops it: what you can't see you can't answer. */
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { Mic, permissionAnswer, SEND_PAUSE_MS } from "../../../shared/dictation/index.ts";
import { TAP } from "../sessions/glyph";
import { Tap, Txt, useLook } from "../sidebar";
import { SLOW_PAUSE_MS } from "./box.ts";
import { MicButton, useLeft, useMic, useSlow, useVoice, useVoiceSettings, VoiceStrip, type VoiceOf } from "./Voice";

export const GONE = "The card changed while you spoke, so nothing was answered.";
const LEFT = "Recording stopped, because you left the card. Nothing was answered.";
const ANYONE = "Any voice it hears can answer.";

interface CardMic { /** All that is on the card, and new whenever it is shown anew. */ id: string; /** The request itself, the same each time it is shown. */ asks: string; nodeId: string; chatId: string; /** Why it can't be answered now. */ off?: string }

/** What the last card that was left still has to say. Back in the app a card is drawn anew, and would say nothing of it. */
const left = new WeakMap<object, { card: string; text: string }>();

function useCardMic(v: VoiceOf, { id, asks, nodeId, chatId }: CardMic, clean: boolean, heard: (text: string) => string) {
  const at = JSON.stringify([nodeId, chatId, asks]), leave = (text: string) => { left.set(v.desk, { card: at, text }); setSaid(text); };
  const [words, setWords] = useState(""), [said, setSaid] = useState(() => { const l = left.get(v.desk); return l?.card === at ? l.text : ""; });
  const now = useRef({ id, heard }), began = useRef<string | null>(null);
  now.current = { id, heard };
  const mic = useMemo(() => {
    const m: Mic = new Mic({
      refuses: () => (v.desk.settings(nodeId) ? null : "Voice input isn’t available there now."),
      began: () => { began.current = now.current.id; left.delete(v.desk); v.desk.track(nodeId, m); v.desk.mic.onFinish = null; void v.desk.look(nodeId, true); setWords(""); setSaid(""); },
      partial: setWords, settled: () => {},
      ended: (e) => {
        const of = began.current;
        began.current = null;
        setWords("");
        if (e.why === "cancelled" || e.why === "failed") return;
        if (of !== now.current.id) return setSaid(GONE);
        if (e.why === "interrupted") return setSaid(LEFT);
        if (e.why !== "finished") return setSaid("The recording was cut off, so nothing was answered.");
        if (e.text) setSaid(`Heard “${e.text}”. ${now.current.heard(e.text)}`);
      },
    }, v.desk.deps(nodeId), v.desk.host);
    m.stopsAway = true;
    m.clean = clean;
    m.session = chatId;
    return m;
  }, [v.desk, nodeId, chatId, clean]);
  useLeft(() => { if (began.current === id) leave(LEFT); if (mic.hold.at === "locked") mic.stop(); else mic.lost(); });
  // Gone with the card: its words answer nothing.
  useEffect(() => () => { began.current = null; mic.close(); }, [mic]);
  useMic(mic);
  return { mic, words, said, setSaid, leave, now };
}

function CardLine({ mic, words, said, off, what, ask, stop, onSettings }: { mic: Mic; words: string; said: string; off?: string; what: string; ask: string; stop?: () => void; onSettings: () => void }) {
  const { c } = useLook();
  return (
    <View testID="card-voice">
      <VoiceStrip mic={mic} card onSettings={onSettings} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <MicButton mic={mic} what={what} off={off} />
        <Txt size={13} lead={1.4} color={words ? c.txb : c.txm} accessibilityLiveRegion={words ? "none" : "polite"} style={{ flex: 1 }}>{words || said || `${ask} ${ANYONE}`}</Txt>
        {stop && <Tap label="Stop, answer nothing" onPress={stop} style={{ minHeight: TAP, justifyContent: "center", paddingHorizontal: 12 }}><Txt size={14} w="600" color={c.err}>Stop</Txt></Tap>}
      </View>
    </View>
  );
}

/** `onHeard` fills the answer in and says what it did. */
export function QuestionVoice(p: CardMic & { onHeard: (text: string) => string }) {
  const v = useVoice();
  return v && useVoiceSettings(p.nodeId)?.voice_questions ? <Question {...p} v={v} /> : null;
}
function Question({ v, onHeard, ...p }: CardMic & { v: VoiceOf; onHeard: (text: string) => string }) {
  const { mic, words, said } = useCardMic(v, p, true, onHeard);
  return <CardLine mic={mic} words={words} said={said} off={p.off} what="your answer" ask="Say a choice, or your own answer. You still press the button." onSettings={() => v.onSettings(p.nodeId)} />;
}

/** `may`: what a tap on that button would be let to do now. Its `why` is said when it wouldn't. Only this once: nothing lasting is given by voice. */
export function PermissionVoice(p: CardMic & { may: (which: "allow" | "deny") => { ok: true } | { ok: false; why: string }; act: (which: "allow" | "deny") => void }) {
  const v = useVoice();
  return v && useVoiceSettings(p.nodeId)?.voice_permissions ? <Permission {...p} v={v} /> : null;
}
function Permission({ v, may, act, ...p }: CardMic & { v: VoiceOf; may: (which: "allow" | "deny") => { ok: true } | { ok: false; why: string }; act: (which: "allow" | "deny") => void }) {
  const [due, setDue] = useState<{ which: "allow" | "deny"; id: string } | null>(null), slow = useSlow();
  const { mic, words, said, setSaid, leave, now } = useCardMic(v, p, false, (text) => {      // every word as it was said: a tidied phrase could allow what an unclear one didn't
    const which = permissionAnswer(text);
    if (!which) return "Only “allow” or “deny” on its own counts, so nothing was answered.";
    const can = may(which);
    if (!can.ok) return `${can.why} Nothing was answered.`;
    setDue({ which, id: now.current.id });
    return which === "allow" ? "Allowing this once…" : "Denying…";
  });
  const go = useRef({ act, may });
  go.current = { act, may };
  const nothing = "Stopped. Nothing was answered.", { id, off } = p, settings = useVoiceSettings(p.nodeId);
  useEffect(() => {
    if (!due) return;
    if (due.id !== id || off || !settings?.voice_permissions) { setDue(null); setSaid(due.id !== id ? GONE : nothing); return; }
    return v.desk.mic.after(slow ? SLOW_PAUSE_MS : SEND_PAUSE_MS, () => {
      setDue(null);
      const can = go.current.may(due.which);
      if (!v.desk.front() || !can.ok) return setSaid(can.ok ? nothing : `${can.why} Nothing was answered.`);
      go.current.act(due.which);
    });
  }, [due, id, off, slow, settings?.voice_permissions, v.desk, setSaid]);
  useLeft(() => { if (due) { setDue(null); leave(nothing); } });
  // A new recording takes the place of what the last one was about to do.
  const on = mic.stage() === "on";
  useEffect(() => { if (on) setDue(null); }, [on]);
  return <CardLine mic={mic} words={words} said={said} off={off} what="allow or deny" ask="Say “allow” or “deny”. It counts for this one request." onSettings={() => v.onSettings(p.nodeId)}
    stop={due ? () => { setDue(null); setSaid(nothing); } : undefined} />;
}
