/* One chat, below its header: the transcript, the card that waits, and the composer. It goes in
   the shell's `slots.chat`. It pads itself for the keyboard and the bottom inset.

   Every rule about what may be sent, and when, is in shared/sessions; this file only shows it. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Keyboard, Platform, ScrollView, TextInput, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { firstReview, receivedWords, sayElsewhere, sayMode, sayPlace, sayProblem, type ChatSession, type QueuePut, type Snapshot } from "../../../shared/sessions/index.ts";
import type { Picture, Place } from "../../../shared/gallery/index.ts";
import { mix } from "../../../shared/themes";
import { useSuggestBox, type SuggestBox } from "../composerSuggestions";
import { guarded } from "../screenRecovery";
import { Button, IconButton, Tap, Txt, useLook } from "../sidebar";
import { askFirst } from "./askFirst";
import { CardDock as Dock, Held } from "./Cards";
import { cramped, shortRoom, type ShortRoom } from "./cardRoom";
import { useChatSession, useSessions } from "./context";
import { Glyph, TAP } from "./glyph";
import { ActivityGone, BetweenTurns, useActivity, type ActivityFrom } from "../butlerActivity";
import type { EventRowViewProps } from "../eventRows";
import { Plain } from "../themeEffects/stage";
import { MicButton, useBoxVoice, useVoice, VoiceStrip } from "../voice";
import { Transcript } from "./Transcript";

/** A card that can't be drawn is said to be there, and the next one is drawn anew. */
const CardDock = guarded("card", Dock, (p) => [p.now.nodeId, p.now.chatId, p.now.cards[0]?.key ?? p.now.asked?.key], (p) => p.desktop);

/** What another part of the app adds to the composer. What isn't given isn't drawn. */
export interface ChatExtras {
  /** What other parts draw of the chat's events. Made once, outside render. A helper's chat opens through `onOpenChat`
   *  of this view, unless this has one of its own. */
  events?: Pick<EventRowViewProps, "slots" | "onOpenChat" | "detail" | "under">;
  /** Model, permissions, attachments: at the left of the composer's bar, in place of the mode's
   *  name. After a change call `session.open()`, which reads the chat again.
   *  A change to Bypass while a turn runs also allows the cards that wait (`now.cards`): ask first. */
  options?: (now: Snapshot, session: ChatSession) => ReactNode;
  /** One write to the desktop's queue. The session guards it: see ChatSession.queue. */
  queue?: QueuePut;
  /** Whether that queue can take one for this chat at all: true, or why not, "" while that isn't known. The button is there only on true, and the reason in its place. Without it the session alone decides. Null: no queue. */
  queueFits?: (now: Snapshot) => { get(): true | string; subscribe(changed: () => void): () => void } | null;
  /** A line of its own over the composer, about the chat. */
  above?: (now: Snapshot) => ReactNode;
  /** That line has a usage limit in it, so the turn's own end gives no advice about it. */
  limitRow?: boolean;
  /** Commands, paths and names for the word at the caret, over the field. It puts text in the draft and sends nothing. */
  suggest?: (now: Snapshot, session: ChatSession, box: SuggestBox) => ReactNode;
  /** A press on this chat's Stop. It calls `plain`, which stops the turn of `now` and no later one, or leads to where it is looked at first. */
  stop?: (now: Snapshot, plain: () => Promise<void> | void) => Promise<void>;
  /** Inside the message box, above its words: pictures that are in them or on their way there. */
  field?: (now: Snapshot, session: ChatSession, caret: CaretAt) => ReactNode;
  /** Round the text field, always the same element: a Paste of a picture there. `on`: whether it can be written in. */
  box?: (now: Snapshot, field: ReactNode, on: boolean) => ReactNode;
  /** Something is on its way into this chat's message: nothing is sent before it is there. */
  waits?: (nodeId: string, chatId: string) => { get(): boolean; subscribe(changed: () => void): () => void };
  /** The chat's pictures, with this phone's own copies where it has them. Made once, outside render. */
  local?: (at: Place, all: readonly Picture[]) => readonly Picture[];
  /** In the chat's place, when it is a teammate's device run. */
  hosted?: (now: Snapshot) => ReactNode;
}
/** Where the caret stands in the message box. `get` null: it was never there. */
/** What the chat's own row says. The folder is `queueFits`' part. */
const NO_QUEUE_IN = {
  other_machine: "This chat's work runs on another machine.",
  returned: "This chat has worked on another machine before, and a queued prompt doesn't say which one it is for.",
  unclear: "It isn't clear which machine this chat works on.",
};
export interface CaretAt { get(): { start: number; end: number } | null; put(at: number): void }
const ANY = { get: () => true as const, subscribe: () => () => {} }, NO_QUEUE = { get: () => "", subscribe: () => () => {} };
const NO_WAIT = { get: () => false, subscribe: () => () => {} };
/** `project` and `title` are empty where only the id is known: a helper's chat, opened from a record of it. */
export interface OpenedChat { nodeId: string; chatId: string; project: string; title: string }
export interface ChatBodyProps {
  nodeId: string;
  chatId: string;
  /** The desktop's name as this phone saved it, for before it has answered. */
  machineName?: string;
  /** This chat's desktop and the chats, as the app's lists have them: what a Butler's cards may show and lead to. */
  lists: Pick<ActivityFrom, "seen" | "listed">;
  /** A prompt went to a new chat instead, or somebody opens the chat of a Butler's agent. */
  onOpenChat?: (chat: OpenedChat) => void;
  extras?: ChatExtras;
}

/** How much of this view the keyboard covers. Measured, since a header stands above it and
 *  Android may already have made the window smaller. */
function useKeyboardOver(ref: { current: HostInstance | null }): number {
  const [over, setOver] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", (e) => {
      ref.current?.measureInWindow((_x, y, _w, h) => setOver(Math.max(0, Math.round(y + h - e.endCoordinates.screenY))));
    });
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setOver(0));
    return () => { show.remove(); hide.remove(); };
  }, [ref]);
  return over;
}

function Line({ now, session, desktop }: { now: Snapshot; session: ChatSession; desktop: string }) {
  const { c, height } = useLook();
  if (!now.notice) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
      {/* A long one scrolls, so at large text it can't push a waiting card's buttons away. */}
      <ScrollView persistentScrollbar style={{ flex: 1, maxHeight: height * (now.cards.length ? 0.2 : 0.4) }}>
        <Txt size={13.5} lead={1.4} color={{ plain: c.txm, warn: c.warn, bad: c.err }[now.notice.tone]} style={{ paddingVertical: 8 }}>{now.notice.text}</Txt>
      </ScrollView>
      <IconButton icon="x" size={18} label={`Dismiss this note about ${desktop}`} onPress={session.dismissNotice} />
    </View>
  );
}

/** In place of the composer: why this phone can't write here. */
function ReadOnly({ now, desktop, bottom }: { now: Snapshot; desktop: string; bottom: number }) {
  const { c, theme } = useLook();
  const text = now.received ? receivedWords(now.received, desktop) : now.access === "mirror" ? `Read only. This is a copy of another machine's chat. Continue it from that machine.`
    : now.access === "read" ? `Read only. This phone may read ${desktop}'s chats, not write in them. To change that, raise its access on ${desktop}, under Settings, Nodes.`
      : `This phone's access on ${desktop} doesn't include this chat, or the chat is gone.`;
  return (
    <View testID="read-only" accessible style={{ flexDirection: "row", gap: 12, marginHorizontal: 10, marginTop: 8, marginBottom: bottom + 10, padding: 14, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, backgroundColor: c.panel2 }}>
      <Glyph name="lock" color={c.txm} />
      <Txt size={14} lead={1.4} color={c.txm} style={{ flex: 1 }}>{text}</Txt>
    </View>
  );
}

/** It may wait in a queue that starts it by itself, so no button sends the same words again. */
const inLine = ({ draft: { unsure } }: Snapshot): boolean => !!unsure?.queue && !!unsure.held;

/** What the draft's own state asks you to know before you send it. */
function draftNote(now: Snapshot, desktop: string): string {
  const { draft, desktop: at } = now;
  if (inLine(now)) return `${desktop} may have queued this. Look at its queue and at the chat. It isn't sent again from here. To write another message, change the words.`;
  if (draft.unsure?.queue) return `${desktop} may have queued this. Look at its queue first. If you send it now, it could run twice.`;
  if (draft.unsure?.steer) return "It isn't known whether the turn took this. Look at the chat. It isn't sent again from here. To write another message, change the words.";
  if (draft.unsure) return `This may not have been sent. Sending again looks for it on ${desktop} first.${at?.features.has("run_key") ? "" : " If it still arrives later, it could run twice."}`;
  if (now.link !== "online" && now.link !== "opening" && draft.text.trim()) return "Your draft is only on this phone. It isn't sent until you send it.";
  return "";
}

function Composer({ session, now, desktop, bottom, extras, onSend, keys, away, onFocus, room }: { /** On a short screen, beside a card: what it may take. */ room: ShortRoom | null; /** How much the keyboard covers. */ keys: number; /** Another field is typed in and there is no room for this one: it is as it was once the keyboard goes. */ away: boolean; onFocus: () => void; onSend: () => void; session: ChatSession; now: Snapshot; desktop: string; bottom: number; extras?: ChatExtras }) {
  const { c, theme, face, scale, height } = useLook(), voices = useVoice();
  const [focus, setFocus] = useState(false), [asking, setAsking] = useState(false);
  const live = now.turn.state === "live", adding = live && !now.turn.lingering, text = now.draft.text, box = useSuggestBox(text);
  const [sel, setSel] = useState<{ start: number; end: number } | undefined>(undefined), at = useRef<{ start: number; end: number } | null>(null);
  // One caret for the pictures and the suggestions: a suggestion moves it before the field says so, and a picture's address changes the words without a letter typed.
  const caret = useMemo<CaretAt>(() => {
    const words = () => session.getSnapshot().draft.text;
    return { get: () => { const b = box.get(); return b && b.text === words() ? { start: b.start, end: b.end } : at.current; }, put(n) { at.current = { start: n, end: n }; box.put(words(), n); setSel(at.current); } };
  }, [box, session]);
  const { waits } = extras ?? {}, wait = useMemo(() => waits?.(now.nodeId, now.chatId) ?? NO_WAIT, [waits, now.nodeId, now.chatId]), waiting = useSyncExternalStore(wait.subscribe, wait.get);
  const online = now.link === "online", docked = now.cards.length > 0, note = docked && now.notice ? "" : draftNote(now, desktop); // over a card there is room for one of the two, and the notice says it first
  const ready = online && !!text.trim() && (!waiting || !!now.draft.unsure) && !now.busy && now.turn.state !== "unclear" && !inLine(now);
  // One queue for the chat as long as it is open, whichever reading of its row asks.
  const { queueFits } = extras ?? {}, known = !!now.chat, fit = useMemo(() => (queueFits ? queueFits(session.getSnapshot()) ?? NO_QUEUE : ANY), [queueFits, session, known]), fits = useSyncExternalStore(fit.subscribe, fit.get);
  const queue = fits === true ? extras?.queue : undefined, noQueue = !adding || docked || !extras?.queue || now.noQueue === "level" || now.noQueue === "not_ready" ? "" : now.noQueue ? NO_QUEUE_IN[now.noQueue] : fits === true ? "" : fits, queueing = now.busy === "queue";
  const edge = docked ? mix(c.ask, 0.55, c.line2) : focus ? c.acc : c.line2;
  const mode = sayMode(now.mode.id, desktop, now.mode);
  const unsure = mode.tone === "unknown" || mode.tone === "unread", first = online && !!now.chat && now.access === "drive" && now.mode.now && (now.turn.state === "none" || unsure);
  const active = now.elsewhere ? sayElsewhere(now.elsewhere, desktop) : "";
  const place = now.place?.state === "known" ? now.place.key : null, where = now.place && !adding ? sayPlace(now.place, desktop) : "";
  const shown = now.mode.key, go = () => void (adding ? session.add({ shown }) : session.send({ shown, place }));
  const stop = () => {
    const { id } = now.turn, plain = () => (session.getSnapshot().turn.id === id ? session.stop() : undefined);
    if (!extras?.stop) return void plain();
    setAsking(true);
    void extras.stop(now, plain).finally(() => setAsking(false));
  };
  // Words spoken go behind what is in the box. While they come, Send ends the recording instead, and nothing leaves before they are all there.
  const waitsForYou = docked || !!now.asked || !!now.held;
  const send0 = useRef(() => {});
  const voice = useBoxVoice(session, now.nodeId, now.chatId, online, { asked: () => waitsForYou, ready: () => ready, send: () => send0.current() }), speaks = !!voice && voice.mic.stage() !== "off" && voice.mic.stage() !== "stuck";
  useEffect(() => { if (waitsForYou) voice?.dontSend(); }, [waitsForYou, voice]);
  // A mode nobody can name needs its own yes, and so does an editor at the chat: not only a line above the field.
  const send = () => { if (voice?.speaking()) return; voice?.dontSend(); const words = firstReview(now, desktop), leave = () => { onSend(); go(); }; if (words) askFirst(desktop, words, leave); else leave(); };
  useEffect(() => { send0.current = send; });
  const how = [now.chat?.model, now.mode.now || !now.mode.id ? mode.label : `Started in ${mode.label}`].filter(Boolean).join(", ");
  const writable = now.busy !== "send" && now.busy !== "add" && !queueing;
  const field = (
    <TextInput ref={box.field} testID="composer" value={text} multiline selection={sel} onSelectionChange={(e) => { at.current = e.nativeEvent.selection; box.moved(e); if (sel) setSel(undefined); }} editable={writable}
      onChangeText={(t) => { box.typed(t); setSel(undefined); session.setDraft(t); }} onFocus={() => { setFocus(true); onFocus(); }} onBlur={() => setFocus(false)}
      placeholder={adding ? "Add to the work" : now.rows.length ? "Reply" : "What should it do?"} placeholderTextColor={c.txd} accessibilityLabel={`Message to ${desktop}`}
      style={[{ flexShrink: 1, minHeight: 46, maxHeight: room?.line ?? (docked && !keys && cramped(height, scale) ? 46 * scale : 128 * Math.min(scale, 1.5)), paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6, fontSize: 16, color: c.txb, textAlignVertical: "top" }, face("400")]} />
  );
  return (
    // Where it can't all fit, a card gives way first and then the field, which scrolls. Never the buttons.
    <View testID="message-box" style={{ display: away ? "none" : "flex", flexShrink: 0.01, paddingHorizontal: 10, paddingBottom: bottom + (room ? room.under : docked ? 8 : 10), paddingTop: docked ? 0 : 6 }}>
      {/* These scroll, so at large text they can't push the field and Send off the screen. What matters most is asked again before it leaves. */}
      {(!!active || !!where || !!noQueue || first || (!!note && !docked)) && <ScrollView persistentScrollbar keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1, maxHeight: height * (docked ? 0.2 : 0.3) }}>
      {!!active && <Txt testID="editor-activity" size={13} lead={1.4} color={c.warn} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4, paddingBottom: 8 }}>{active}</Txt>}
      {!!where && <Txt testID="send-place" size={13} lead={1.4} color={now.place?.state === "refused" ? c.warn : c.txm} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4, paddingBottom: 8 }}>{where}</Txt>}
      {!!noQueue && <Txt testID="no-queue" size={13} lead={1.4} color={c.txm} style={{ paddingHorizontal: 4, paddingBottom: 8 }}>{`No Queue here. ${noQueue} Add it to the turn, or send it when the turn has ended.`}</Txt>}
      {first && (
        <Txt testID="first-mode" size={13} lead={1.4} color={mode.tone === "asks" ? c.txm : c.warn} style={{ paddingHorizontal: 4, paddingBottom: 8 }}>
          {`${mode.label}. ${mode.text}${text.trim() && !now.draft.unsure && !now.busy ? " Your message isn't sent yet." : ""}`}
        </Txt>
      )}
      {!!note && !docked && <Txt size={13} lead={1.35} color={now.draft.unsure ? c.warn : c.txm} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 4, paddingBottom: 8 }}>{note}</Txt>}
      </ScrollView>}
      {extras?.suggest?.(now, session, box)}
      <View style={{ flexShrink: 1, borderWidth: 1, borderColor: edge, borderTopColor: docked ? c.line : edge, borderRadius: theme.radius.l, ...(docked ? { borderTopLeftRadius: 0, borderTopRightRadius: 0 } : {}), backgroundColor: c.panel }}>
        {!!note && docked && <Txt size={13} lead={1.35} color={now.draft.unsure ? c.warn : c.txm} style={{ paddingHorizontal: 14, paddingTop: 9 }}>{note}</Txt>}
        {voice && <VoiceStrip mic={voice.mic} sending={voice.sending} onDontSend={voice.dontSend} onSettings={() => voices?.onSettings(now.nodeId)} />}
        {extras?.field?.(now, session, caret)}
        {extras?.box ? extras.box(now, field, writable) : field}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 6, paddingHorizontal: 4, paddingBottom: 4 }}>
          {/* Beside Stop and Queue too little is left for what waits: at large text it once pushed Stop off the screen. */}
          {/* In large text on a small screen what is told there took all of it. There it scrolls, as the notes above the field do. */}
          <ScrollView testID="message-options" persistentScrollbar keyboardShouldPersistTaps="handled" style={{ ...(live && extras?.options ? { width: "100%", flexGrow: 0 } : { flexGrow: 1, flexShrink: 1, flexBasis: 90 }), ...(room && !room.notes ? { display: "none" } : {}), maxHeight: room ? room.notes : cramped(height - keys, scale) ? (keys ? TAP : height * (docked ? 0.2 : 0.3)) : undefined }} contentContainerStyle={{ paddingLeft: extras?.options ? 0 : 10 }}>
            {extras?.options ? extras.options(now, session) : !!now.chat && <Txt mono size={12} color={c.txd} lines={1}>{how}</Txt>}
          </ScrollView>
          {live && (
            <Tap label={now.turn.stopping ? "Asked to stop" : `Stop the work on ${desktop}`} disabled={!online || !!now.busy || now.turn.stopping || asking} onPress={stop}
              style={{ flexDirection: "row", alignItems: "center", gap: 7, minHeight: TAP, paddingHorizontal: 13, borderWidth: 1, borderColor: mix(c.err, 0.45, c.line2), borderRadius: theme.radius.m, opacity: online ? 1 : 0.6 }}>
              <Glyph name="square" size={15} color={c.err} /><Txt size={14} w="600" color={c.err}>{now.turn.stopping ? "Stopping…" : "Stop"}</Txt>
            </Tap>
          )}
          {live && queue && !now.noQueue && <Button label={queueing ? "Queueing…" : "Queue"} disabled={!ready || speaks || !!now.draft.unsure} onPress={() => void session.queue(queue, { shown: now.mode.key })} />}
          {voice && <MicButton lift mic={voice.mic} what="your message" sends={!!voices?.desk.settings(now.nodeId)?.auto_send && !waitsForYou} off={writable ? undefined : "Your message is on its way."} />}
          <Tap label={now.busy === "send" || now.busy === "add" ? `Sending to ${desktop}` : now.draft.unsure ? `Look for it on ${desktop}${now.draft.unsure.steer ? "" : ", then send"}` : adding ? `Add to the work on ${desktop}` : `Send to ${desktop}`}
            disabled={!ready || speaks} onPress={send} down={{ opacity: 0.8 }}
            style={{ width: TAP, height: TAP, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m, borderWidth: ready && !speaks ? 0 : 1, borderColor: c.line2, backgroundColor: ready && !speaks ? c.acc : "transparent" }}>
            <Glyph name="arrow-up" size={21} color={ready && !speaks ? c["acc-on"] : c.txd} />
          </Tap>
        </View>
      </View>
    </View>
  );
}

export function ChatBody({ nodeId, chatId, machineName, lists, onOpenChat, extras }: ChatBodyProps) {
  const { c, height, scale } = useLook();
  const inset = useSafeAreaInsets(), sessions = useSessions();
  const box = useRef<HostInstance>(null), keys = useKeyboardOver(box);
  const at = useChatSession(nodeId, chatId);
  const activity = useActivity(at.session ? at : null, { ...lists, onOpen: onOpenChat });
  const [moving, setMoving] = useState(false), [trouble, setTrouble] = useState(""), [sends, setSends] = useState(0), [field, setField] = useState<string | null>(null), [column, setColumn] = useState(0);
  // One object for as long as the chat is open, or each event would draw every row again.
  const go = useRef(onOpenChat);
  useEffect(() => { go.current = onOpenChat; });
  const given = extras?.events, goes = !!onOpenChat;
  const events = useMemo(() => ({ ...(goes ? { onOpenChat: (id: string) => go.current?.({ nodeId, chatId: id, project: "", title: "" }) } : {}), ...given }), [nodeId, given, goes]);
  const own = extras?.local, local = useCallback((all: readonly Picture[]) => own?.({ nodeId, chatId }, all) ?? all, [own, nodeId, chatId]);
  if (!at.session) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 28 }}>
        <Txt color={c.txd} lead={1.45} style={{ textAlign: "center" }}>{at.failed ? "This phone couldn't read its own storage, so the chat stays closed. Close the app and open it again." : `Opening the chat on ${machineName ?? "the desktop"}…`}</Txt>
      </View>
    );
  }
  const { session, now } = at, desktop = now.desktop?.info.name ?? machineName ?? "the desktop", bottom = keys ? 0 : inset.bottom;
  // Not over once the keyboard goes: Android leaves the field its focus, and a tap brings the keyboard back without a word.
  const answering = !!field && field === now.cards[0]?.key, away = keys > 0 && answering && cramped(height - keys, scale);
  const room = now.cards.length ? shortRoom(column, keys, bottom, scale) : null;
  const elsewhere = async () => {
    if (!now.chat || moving) return;
    const text = now.draft.text;
    setMoving(true);
    setTrouble("");
    const got = await sessions.start({ nodeId, project: now.chat.project, text });
    setMoving(false);
    if (!got.ok) { setTrouble(got.message); return; }
    session.setDraft("");
    session.dismissHeld();
    onOpenChat?.({ nodeId, chatId: got.chatId, project: now.chat.project, title: text.split("\n")[0]?.slice(0, 80) ?? "" });
  };
  if (now.received === "device_run" && extras?.hosted) return <View testID="chat" style={{ flex: 1 }}>{extras.hosted(now)}</View>;
  if (now.received) {
    return (
      <View testID="chat" style={{ flex: 1, justifyContent: "flex-end" }}>
        {now.link === "offline" && now.problem && <Txt size={13.5} lead={1.4} color={c.txm} style={{ paddingHorizontal: 16 }}>{sayProblem(now.problem, desktop)}</Txt>}
        <ScrollView style={{ flexGrow: 0 }}><ReadOnly now={now} desktop={desktop} bottom={bottom} /></ScrollView>
      </View>
    );
  }
  // Silence is the header's to tell. Anything else needs its own words and a way on.
  const stuck = now.link === "offline" && now.problem && now.problem.kind !== "unreachable" && now.access !== "none";
  return (
    <View ref={box} testID="chat" onLayout={(e) => setColumn(Math.round(e.nativeEvent.layout.height))} style={{ flex: 1, paddingBottom: keys }}>
      {stuck && now.problem && (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line, backgroundColor: c.panel2 }}>
          <Txt size={13.5} lead={1.4} color={c.txm} style={{ flex: 1, minWidth: 180 }}>{sayProblem(now.problem, desktop)}</Txt>
          <Button label="Try again" onPress={() => void session.open()} />
        </View>
      )}
      <Transcript session={session} now={now} desktop={desktop} events={events} activity={activity} limitRow={extras?.limitRow} local={local} sends={sends} />
      {activity.gone && !stuck && now.link === "online" && <ActivityGone onRead={() => void session.open()} />}
      {!keys && <BetweenTurns session={session} between={sessions.between} activity={activity} />}
      <Line now={now} session={session} desktop={desktop} />
      {!now.cards.length && !keys && extras?.above?.(now)}
      {now.access === "read" || now.access === "mirror" || now.access === "none" ? <ReadOnly now={now} desktop={desktop} bottom={bottom} /> : (
        <>
          {!!trouble && !!now.held && <Txt size={13.5} lead={1.4} color={c.warn} accessibilityLiveRegion="polite" style={{ paddingHorizontal: 14, paddingVertical: 8 }}>{trouble}</Txt>}
          <Held session={session} now={now} desktop={desktop} busy={moving} onElsewhere={() => void elsewhere()} />
          {now.cards.length > 0 && <Plain why="card" />}
          <CardDock session={session} now={now} desktop={desktop} folded={keys > 0} answering={answering} room={room ? (away ? column - keys : room.card) : undefined} onField={(on) => setField(on ? now.cards[0]?.key ?? null : null)} />
          <Composer session={session} now={now} desktop={desktop} bottom={bottom} extras={extras} keys={keys} room={room} away={away} onFocus={() => setField(null)} onSend={() => setSends((n) => n + 1)} />
        </>
      )}
    </View>
  );
}
