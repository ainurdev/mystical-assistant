/* What is said of a recording, and what can be done about it, for the strip above the words. Apart
   from the drawing, so it can be checked. */
import { inSettings, type Mic } from "../../../shared/dictation/index.ts";

export type Act = "dontSend" | "cancel" | "skip" | "retry" | "note" | "settings";
export interface Strip {
  k: "sending" | "on" | "after" | "stuck" | "note";
  text: string;
  tone: "quiet" | "care" | "bad";
  /** For a screen reader, once when it changes. */
  spoken: string;
  /** Under it, small: how much is used, whose key. */
  under: string[];
  acts: { do: Act; label: string }[];
  dismiss?: boolean;
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const BOUND: Record<string, string> = { daily: "of today’s limit", monthly: "of this month’s limit" };

/** `card`: on a card, where nothing is sent and no limits are told. Null: nothing is going on. */
export function stripOf(mic: Mic, { sending = null, card = false }: { sending?: { more: boolean } | null; card?: boolean } = {}): Strip | null {
  const { rec, note, hold } = mic, stage = mic.stage();
  if (sending) {
    return { k: "sending", text: sending.more ? "Sending, with the text that was already here…" : "Sending…", tone: "quiet", spoken: "Sending in a moment. Don’t send is a button here.", under: [], acts: [{ do: "dontSend", label: "Don’t send" }] };
  }
  if (stage === "on" && hold.at !== "pressed") {
    const left = rec?.left ?? null, locked = hold.at === "locked", usage = rec?.usage ?? mic.state?.usage;
    const near = usage && !card ? (["today", "month"] as const).find((k) => usage[k].warn) : undefined, spent = near && usage?.[near];
    return {
      k: "on", tone: left !== null && left <= 30 ? "care" : "quiet",
      text: left !== null && left <= 30 ? `${Math.max(0, Math.ceil(left))} s left ${BOUND[rec!.boundBy] ?? "for one recording"}` : locked ? "Recording until you finish" : "Let go to finish · ↑ keep recording · ← cancel",
      spoken: locked ? "Recording" : "",      // held, a voice would be recorded along
      under: [spent ? `${Math.floor(spent.seconds / 60)} of ${Math.round((spent.cap_seconds ?? 0) / 60)} min used ${near === "today" ? "today" : "this month"}` : "", rec?.where ? `On ${rec.where}’s key` : rec?.note ?? ""].filter(Boolean),
      acts: locked ? [{ do: "cancel", label: "Cancel" }] : [],
    };
  }
  if (stage === "after") {
    const text = mic.away ? "Writing out your last recording. Its words go behind what is here." : rec?.phase === "cleaning" ? "Cleaning up what you said…"
      : rec?.phase === "writing" ? `Writing out ${rec.cleanUp ? "and cleaning up " : ""}what you said…` : "Getting the last words…";
    return { k: "after", text, tone: "quiet", spoken: rec?.phase === "cleaning" ? "Cleaning up your words" : "Writing out your words", under: [], acts: [rec?.phase === "cleaning" ? { do: "skip", label: "Keep it as I said it" } : { do: "cancel", label: "Cancel" }] };
  }
  if (stage === "stuck") {
    const text = `${rec?.message ?? ""} The recording is still here.`.trim();
    return { k: "stuck", text, tone: "bad", spoken: text, under: [], acts: [{ do: "retry", label: "Try again" }, { do: "cancel", label: "Discard" }, ...(inSettings(rec?.code) ? [{ do: "settings" as const, label: "Voice settings" }] : [])] };
  }
  if (note) {
    return { k: "note", text: note.text, tone: note.tone === "err" ? "bad" : "quiet", spoken: note.text, under: [], dismiss: true,
      acts: [...(note.act ? [{ do: "note" as const, label: note.act.label }] : []), ...(note.settings ? [{ do: "settings" as const, label: "Voice settings" }] : [])] };
  }
  return null;
}
