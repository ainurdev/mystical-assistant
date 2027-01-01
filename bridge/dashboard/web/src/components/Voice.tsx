import { useEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties, type MouseEvent, type PointerEvent as RPointer } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronUp, Lock, Mic as MicIcon, SendHorizontal, X } from "lucide-react";
import { Mic, watchPermission, type MicTarget } from "../lib/mic";
import { browserDeps, sweep } from "../lib/micdeps";
import { inSettings } from "../../../../../shared/dictation/recorder.ts";
import { pull, talkPressed, talkReleased } from "../lib/holdgesture";
import { chord } from "../lib/chord";
import { capsOf, inTerminal, isMac, pressed } from "../lib/shortcuts";
import { openSettings } from "../lib/opensettings";
import { queryClient, settings } from "../lib/queries";
import "../voice.css";

/* The microphone's button and the strip that says what it is doing. The gesture is Telegram's
   voice button (lib/holdgesture); lib/mic does the work, so the message box and the cards share it. */

/** Voice settings as the bridge has them; undefined while loading, or on a bridge without them. */
export function useDictation() {
  return useQuery({ ...settings.dictation(), retry: false }).data;
}

let once = false;

/** One microphone for `to`. It lives as long as the component, and lets go with it. */
export function useMic(to: MicTarget, { stopsAway = false, clean = false, edit = false, session = null as string | null } = {}): Mic {
  const mic = useMemo(() => new Mic(to, browserDeps), []);   // eslint-disable-line react-hooks/exhaustive-deps
  mic.to = to;
  mic.stopsAway = stopsAway;
  mic.clean = clean;
  mic.edit = edit;
  mic.session = session;
  mic.state = useDictation() ?? null;
  useEffect(() => {
    if (!once) { once = true; void watchPermission(); void sweep(); }
    // The release can't be seen from another window or tab: a held recording locks and goes on there.
    // A card's stops instead.
    const lost = () => { if (mic.stopsAway && mic.hold.at === "locked") mic.stop(); else mic.lost(); };
    const hidden = () => { if (document.hidden) lost(); };
    window.addEventListener("blur", lost);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", mic.close);
    return () => {
      window.removeEventListener("blur", lost);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", mic.close);
      if (!mic.away) mic.close();
    };
  }, [mic]);
  const stage = useMicStage(mic);
  // The title says so while you're elsewhere: a tab, and the app windows' own title and task bar.
  // Told by the sound that comes in, so a hidden page's slow timers don't stop the clock.
  useEffect(() => {
    if (stage !== "on") return;
    let base = document.title;
    const show = () => {
      if (!document.title.startsWith("● ")) base = document.title;
      if (mic.hold.at === "pressed") return;
      const t = `● ${clock(mic.rec?.seconds ?? 0)} recording · ${base}`;
      if (document.title !== t) document.title = t;
    };
    show();
    const off = mic.subscribe(show);
    return () => { off(); if (document.title.startsWith("● ")) document.title = base; };
  }, [mic, stage]);
  // Spent time and what is left of a cap move with each recording.
  useEffect(() => { if (stage === "off") void queryClient.invalidateQueries({ queryKey: settings.dictation().queryKey }); }, [stage]);
  // Escape throws it away. While held, wherever the focus is; a locked one only from its own box or
  // from nowhere, so closing a menu elsewhere can't cost you the recording. One that waits for Try again
  // only goes by its Discard: the way to Settings is right beside it, and Escape is how you close those.
  useEffect(() => {
    if (stage === "off") return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || mic.stage() === "stuck") return;
      const t = e.target as Element | null;
      if (mic.hold.at !== "holding" && mic.hold.at !== "pressed" && t !== document.body && !t?.closest?.("[data-voice-home]")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      mic.cancel();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [mic, stage]);
  return mic;
}

export const useMicStage = (mic: Mic) => useSyncExternalStore(mic.subscribe, mic.stage);
const useMicAll = (mic: Mic) => { useSyncExternalStore(mic.subscribe, mic.version); return mic; };

/** The push-to-talk keys, for the message box only: a card never hears them. */
export function usePushToTalk(mic: Mic, keys: string | null | undefined) {
  useEffect(() => {
    if (!keys) return;
    let down = false;
    const take = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const press = (e: KeyboardEvent) => {
      const byKey = mic.hold.at !== "idle" && mic.hold.at !== "locked" && mic.hold.by === "key";
      if (byKey && e.key === "ArrowUp") { take(e); mic.do({ t: "lock" }); return; }
      if (down && e.repeat && pressed(chord(e), keys)) { take(e); return; }     // typed into nothing
      if (!talkPressed(e, keys) || inTerminal(e.target) || document.querySelector("[aria-modal='true'], [data-keycapture]")) return;
      take(e);
      down = true;
      mic.do({ t: "press", by: "key" });
    };
    const release = (e: KeyboardEvent) => {
      if (!down || !talkReleased(e, keys)) return;
      down = false;
      if (mic.hold.at !== "locked") mic.do({ t: "release" });
    };
    window.addEventListener("keydown", press, true);
    window.addEventListener("keyup", release, true);
    return () => { window.removeEventListener("keydown", press, true); window.removeEventListener("keyup", release, true); };
  }, [mic, keys]);
}

/** `sends`: finishing sends the message (auto-send), which the button then says. `off`: why it can't be used here. */
export function MicButton({ mic, sends = false, off, what = "your message", keys }: { mic: Mic; sends?: boolean; off?: string; what?: string; keys?: string | null }) {
  useMicAll(mic);
  const at = mic.hold.at, held = at === "holding" || at === "pressed";
  const mine = useRef(false);     // the pointer that is down began the recording: its click finishes nothing
  const { lock, cancel } = pull(mic.hold);
  const down = (e: RPointer<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    mine.current = at !== "locked";
    if (!mine.current || off) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    mic.do({ t: "press", by: "pointer", x: e.clientX, y: e.clientY });
  };
  const click = (e: MouseEvent) => {
    // detail 0: Enter, Space or a screen reader, which can't hold. It records locked, and again finishes.
    if (e.detail === 0) mic.do({ t: "activate" });
    else if (mic.hold.at === "locked" && !mine.current) mic.finish();
  };
  const finishWord = sends ? "Finish and send" : "Finish";
  const cap = keys ? capsOf(keys, isMac())[0].join("+") : "";
  return (
    <span className="vc-mic" data-locked={at === "locked" ? "" : undefined} style={{ "--lock": lock, "--cancel": cancel } as CSSProperties}>
      {at === "holding" && mic.hold.at === "holding" && mic.hold.by === "pointer" && (
        <span className="vc-lock" data-near={lock > 0.6 ? "" : undefined} aria-hidden><Lock size={13} strokeWidth={2} /><ChevronUp size={13} strokeWidth={2} /></span>
      )}
      <button type="button" className={at === "locked" ? "act-pri vc-btn" : "act-glyph vc-btn"} data-at={at} data-notip={held ? "" : undefined} disabled={!!off || mic.asking}
        aria-label={at === "locked" ? finishWord : `Record ${what} by voice. Press Enter to start, and again to finish`}
        title={held ? undefined : off ?? (at === "locked" ? `${finishWord} (Enter)` : `Hold to talk${cap ? ` (or hold ${cap})` : ""}. Drag up to keep recording, left to cancel. The sound goes to ElevenLabs.`)}
        // Held, not clicked: the editor keeps the focus and nothing on the page gets selected.
        onMouseDown={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}
        onPointerDown={down} onPointerMove={(e) => { if (held) mic.do({ t: "move", x: e.clientX, y: e.clientY }); }}
        onPointerUp={() => { if (mic.hold.at === "holding" || mic.hold.at === "pressed") mic.do({ t: "release" }); }}
        onPointerCancel={mic.lost} onLostPointerCapture={mic.lost}
        onClick={click}>
        {at === "locked" ? <>{finishWord} {sends ? <SendHorizontal size={13} strokeWidth={1.8} aria-hidden /> : <Check size={13} strokeWidth={2} aria-hidden />}</>
          : <MicIcon size={14} strokeWidth={1.8} aria-hidden />}
      </button>
    </span>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const BOUND: Record<string, string> = { daily: "of today's limit", monthly: "of this month's limit" };

/** What is going on, above the text. Nothing while nothing is. `sending`: the moment before auto-send. */
export function VoiceStrip({ mic, sending, onStopSending, card = false }: {
  mic: Mic; sending?: { more: boolean } | null; onStopSending?: () => void; card?: boolean;
}) {
  useMicAll(mic);
  const { rec, note, hold } = mic, stage = mic.stage();
  const on = stage === "on" && hold.at !== "pressed";
  const left = rec?.left ?? null;
  const usage = rec?.usage ?? mic.state?.usage;     // of the machine whose key it is
  const near = usage && !card ? ([["today", "today"], ["month", "this month"]] as const).find(([k]) => usage[k].warn) : undefined;
  const spent = near && usage?.[near[0]];
  const spoken = sending ? "Sending. Press Escape to stop it." : on ? (hold.at === "locked" ? "Recording. Enter on Finish ends it, Escape cancels." : "Recording") : stage === "after" ? (rec?.phase === "cleaning" ? "Cleaning up your words" : "Writing out your words")
    : stage === "stuck" ? rec?.message ?? "" : note?.text ?? "";
  let body = null;
  if (sending) {
    body = (<>
      <span className="vc-say"><b>Sending…</b>{sending.more && <span> with the text that was already in the box</span>}</span>
      <button type="button" className="vc-act" onClick={onStopSending}>Don't send <kbd>Esc</kbd></button>
      <i className="vc-fuse" aria-hidden />
    </>);
  } else if (on) {
    body = (<>
      <span className="vc-dot" aria-hidden /><span className="vc-clock" aria-hidden>{clock(rec?.seconds ?? 0)}</span>
      <span className="vc-level" style={{ "--level": rec?.level ?? 0 } as CSSProperties} aria-hidden><i /><i /><i /><i /><i /></span>
      {left !== null && left <= 30 ? <span className="vc-say warn">{Math.max(0, Math.ceil(left))} s left {BOUND[rec!.boundBy] ?? "for one recording"}</span>
        : hold.at === "locked" ? <span className="vc-say">Recording. It goes on until you finish it.</span>
        : hold.at === "holding" && hold.by === "key" ? <span className="vc-say">Let go to finish<i>·</i><kbd>↑</kbd> keep recording<i>·</i><kbd>Esc</kbd> cancel</span>
        : <span className="vc-say vc-slide">Let go to finish<i>·</i>↑ keep recording<i>·</i>← cancel</span>}
      {spent && <span className="vc-near">{Math.floor(spent.seconds / 60)} of {Math.round((spent.cap_seconds ?? 0) / 60)} min used {near![1]}</span>}
      {rec?.where ? <span className="vc-key">on {rec.where}'s key</span> : rec?.note ? <span className="vc-key">{rec.note}</span> : null}
      {hold.at === "locked" && <button type="button" className="vc-act" onClick={mic.cancel}>Cancel <kbd>Esc</kbd></button>}
    </>);
  } else if (stage === "after") {
    body = (<>
      <span className="vc-dot wait" aria-hidden />
      <span className="vc-say">{mic.away ? "Writing out the recording from the other chat. Its words go in that chat's draft." : rec?.phase === "cleaning" ? "Cleaning up what you said…" : rec?.phase === "writing" ? `Writing out ${rec.cleanUp ? "and cleaning up " : ""}${clock(rec.seconds)} of speech…` : "Getting the last words…"}</span>
      {rec?.phase === "cleaning" ? <button type="button" className="vc-act" onClick={mic.skip}>Keep it as I said it</button>
        : <button type="button" className="vc-act" onClick={mic.cancel}>Cancel</button>}
    </>);
  } else if (stage === "stuck") {
    body = (<>
      <span className="vc-say err">{rec?.message} The recording is still here{mic.away ? ", for the other chat" : ""}.</span>
      <button type="button" className="vc-act" onClick={mic.retry}>Try again</button>
      <button type="button" className="vc-act" onClick={mic.cancel}>Discard</button>
      {inSettings(rec?.code) && <button type="button" className="vc-act" onClick={() => openSettings("voice")}>Open voice settings</button>}
    </>);
  } else if (note) {
    body = (<>
      <span className={`vc-say ${note.tone}`}>{note.text}</span>
      {note.act && <button type="button" className="vc-act" onClick={() => { const { run } = note.act!; mic.say(""); run(); }}>{note.act.label}</button>}
      {note.settings && <button type="button" className="vc-act" onClick={() => { mic.say(""); openSettings("voice"); }}>Open voice settings</button>}
      <button type="button" className="vc-x" onClick={() => mic.say("")} aria-label="Dismiss"><X size={12} aria-hidden /></button>
    </>);
  }
  return (
    <>
      <span className="sr-only" role={stage === "stuck" || note?.tone === "err" ? "alert" : "status"}>{spoken}</span>
      {body && <div className="vc-strip" data-voice={sending ? "sending" : on ? hold.at : stage === "off" ? "note" : stage}>{body}</div>}
    </>
  );
}
