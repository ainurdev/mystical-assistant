/* How voice input stands on one desktop: read here, changed only there. The key is never named by
   more than "it has one". */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { accessWords, oldWords, type DictationSpent, type DictationState } from "../../../shared/dictation/index.ts";
import { Group, Label } from "../sidebar";
import { Again, Cares, Note, Page, Row } from "../settings/parts";
import type { VoiceDesk } from "./desk.ts";

const mins = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.round(s / 6) / 10} min`);
const onOff = (x: boolean) => (x ? "On" : "Off");
/** What is used, of what may be. */
export function usedWords(u: DictationSpent): string {
  const full = u.cap_seconds !== null && u.cap_seconds - u.seconds < 5;
  return `${mins(u.seconds)}${u.cap_seconds !== null ? ` of ${mins(u.cap_seconds)}` : ", no limit"}${full ? ", limit reached" : u.warn ? ", nearly there" : ""}`;
}
const held = (u: DictationSpent) => (u.held > 1 ? `${mins(u.held)} of it is set aside for a recording that is still open or never reported its end.` : undefined);
const ANYONE = "Mystical doesn’t recognise who is speaking. Any voice the microphone picks up can do this: someone else in the room, a video, a call.";

function Set({ d, desktop, others }: { d: DictationState; desktop: string; others: boolean }) {
  const s = d.settings, tone = (u: DictationSpent) => (u.warn ? "care" as const : undefined);
  const risky = [s.voice_questions && "answer questions", s.voice_permissions && "give permission"].filter(Boolean).join(" and ");
  return (
    <>
      <Group>
        <Row first title="Voice input" value={onOff(s.enabled)} sub={s.enabled ? "Hold the microphone in the message box, talk, let go." : "The microphone isn’t in the message box."} />
        <Row title="ElevenLabs key" value={d.key_set ? "Set" : "None"} sub={d.key_set ? "It stays on that computer. This phone gets a pass for one recording at a time." : others || d.nodes ? "A chat there uses the key of another of your computers, if one has it." : "Without one the microphone can’t record."} />
      </Group>
      <Label>Used, with that key</Label>
      <Group>
        <Row first title="Today" value={usedWords(d.usage.today)} sub={held(d.usage.today)} tone={tone(d.usage.today)} />
        <Row title="This month" value={usedWords(d.usage.month)} sub={held(d.usage.month)} tone={tone(d.usage.month)} />
        <Row title="One recording" value={s.max_seconds === null ? `${d.ceiling_seconds / 60} min at most` : `${mins(s.max_seconds)} at most`} />
      </Group>
      <Label>How it records</Label>
      <Group>
        <Row first title="Live transcription" value={onOff(s.live)} sub={s.live ? "The words appear while you speak." : "The words come when you finish."} />
        <Row title="Language" value={d.languages.find((l) => l.id === s.language)?.label ?? s.language} />
        <Row title="Leave out filler words" value={onOff(s.leave_out_fillers)} />
        <Row title="Clean up after recording" value={onOff(s.clean_up)} />
      </Group>
      <Label>What a voice may do</Label>
      <Group>
        <Row first title="Auto-send" value={onOff(s.auto_send)} sub="Sends when you finish, with a moment to stop it. Never while the app is off the screen." />
        <Row title="Answer questions" value={onOff(s.voice_questions)} />
        <Row title="Give permission" value={onOff(s.voice_permissions)} sub="Only “allow” or “deny” for one request. Anything lasting stays a tap." />
      </Group>
      {!!risky && <Cares of={[`A voice may ${risky}. ${ANYONE}${s.voice_permissions ? " A permission can let an agent run commands or change files there." : ""}`]} />}
      <Note>{`To change any of this, open Mystical on ${desktop} and go to Settings ▸ Voice. What you say goes to ElevenLabs to be written out, on your account there. Mystical keeps no sound and no text of it, only how long you spoke.`}</Note>
    </>
  );
}

export function VoicePage({ desk, nodeId, desktop, onClose }: { desk: VoiceDesk; nodeId: string; desktop: string; onClose: () => void }) {
  useSyncExternalStore(desk.subscribe, desk.version);
  const [busy, setBusy] = useState(true), read = desk.state(nodeId), may = desk.may(nodeId);
  const look = () => { setBusy(true); void desk.look(nodeId, true).finally(() => setBusy(false)); };
  useEffect(() => {
    look();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") look(); });
    return () => sub.remove();
  }, [desk, nodeId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page step="voice" title="Voice input" where={`On ${desktop}`} first onBack={onClose}>
      {!may ? <Note>{accessWords(desktop)}</Note>
        : read?.ok ? <Set d={read.state} desktop={desktop} others={desk.computers().length > 1} />
        : busy ? <Note say>{`Asking ${desktop}…`}</Note>
        : read?.why === "old" ? <Note>{oldWords(desktop)}</Note>
        : read?.why === "access" ? <Note>{accessWords(desktop)}</Note>
        : <Again onPress={look}>{read?.why === "failed" ? `${desktop} couldn’t say how voice input is set.` : `${desktop} doesn’t answer now.`}</Again>}
    </Page>
  );
}
