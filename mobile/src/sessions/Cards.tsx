/* The card above the composer: an approval or a question, whole, with its buttons always in
   reach. A card shown anew has a new key, so its buttons start over, dead for a moment: a tap
   meant for the card before it must not land on this one. What you ticked and typed on a
   question is on it again if it is the very same one: whoever holds the card keeps that. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Keyboard, ScrollView, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { asksForSecret, denyComputer, guidanceOf, refuseText } from "../../../shared/cardDetails/index.ts";
import { helperCard, placeName, placeNote, UNKNOWN_PLACE, type HelperCard, type Place } from "../../../shared/node/index.ts";
import { asking, firstReview, NOTHING, type Asked, type CardView, type ChatSession, type Snapshot } from "../../../shared/sessions/index.ts";
import { asksPermission, behind, questionAnswer } from "../../../shared/dictation/index.ts";
import { fade, mix } from "../../../shared/themes";
import { DetailsBody, DetailsFoot, Special, useCardDetails, useWords, type Words } from "../cardDetails";
import { SendRunNote } from "../deviceRuns";
import { Button, IconButton, LaneDot, Tap, Txt, useLook } from "../sidebar";
import { PermissionVoice, QuestionVoice } from "../voice";
import { askFirst } from "./askFirst";
import { choiceWidth, cramped, fitsHead, low } from "./cardRoom";
import { TAP } from "./glyph";
import { Markdown } from "./Markdown";
import { clockOf } from "./rows";

const ARM_MS = 600;

function AskButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const { c, theme } = useLook();
  return (
    <Tap label={label} disabled={disabled} onPress={onPress} down={{ opacity: 0.8 }}
      style={{ minHeight: TAP, flexGrow: 1, flexShrink: 1, paddingHorizontal: 16, paddingVertical: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m,
        borderWidth: 1, borderStyle: disabled ? "dashed" : "solid", borderColor: disabled ? c.line2 : c.ask, backgroundColor: disabled ? "transparent" : c.ask }}>
      <Txt w="600" color={disabled ? c.txd : c.canvas} style={{ textAlign: "center" }}>{label}</Txt>
    </Tap>
  );
}

function Shell({ kind, view, count, folded, tall, typing = false, title, ask, loose = false, room, children, foot, onSeen, onFold }: {
  /** What the card can have where the screen is short. */
  room?: number;
  /** What is asked, where it is short enough to stand beside the fold: `children` don't say it then. */
  ask?: string;
  /** Where there is little room the buttons scroll with the rest. Not for an approval: its buttons stay in reach. */
  loose?: boolean;
  /** Folded by hand while its own field was typed in. It stays folded when the keyboard goes. */
  onFold?: () => void;
  kind: string; view: CardView; count: number; folded: boolean; title: string; children: ReactNode; foot: ReactNode;
  /** It has a screen to itself: no composer or transcript under it. */
  tall?: boolean;
  /** The keyboard is up for a field of this card. */
  typing?: boolean;
  /** All of `children` was on the screen, in one look or by scrolling to its end. */
  onSeen?: () => void;
}) {
  const { c, theme, height, scale } = useLook();
  const [mine, setMine] = useState<boolean | null>(null);
  const shut = mine ?? (folded && !typing), along = loose && !tall && (cramped(height, scale) || low(room));
  // The frame shows `box` of the text from `top` on, and what is asked is `need` long.
  const extent = useRef({ top: 0, box: -1, need: 0 });
  // At large text an approval's buttons alone can be higher than the card, and nothing of what they allow was left. Once that is
  // seen to be so, the two share what there is. Before that the text gives way alone, so the buttons stand whole where they can.
  const share = !loose && !tall && cramped(height, scale), [tight, setTight] = useState(false);
  useEffect(() => setTight(false), [folded, height, scale]);
  const look = (p: Partial<typeof extent.current>) => {
    const s = Object.assign(extent.current, p);
    if (share && s.box >= 0 && s.need > 0 && s.box < Math.min(s.need, TAP * scale)) setTight(true);
    if (s.box > 0 && s.need > 0 && s.top + s.box >= s.need - 2) onSeen?.();
  };
  // A short way to the end can be over between two events: where it stopped counts as well.
  const moved = (e: NativeSyntheticEvent<NativeScrollEvent>) => look({ top: e.nativeEvent.contentOffset.y });
  // What is asked comes before what happened to it, so the note never pushes the command away from Allow.
  // Typing folds it; once the keyboard goes, it is as you left it.
  const stays = useRef(false);
  useEffect(() => { if (!stays.current) setMine(null); stays.current = false; }, [folded]);
  useEffect(() => { if (shut) extent.current = { top: 0, box: -1, need: 0 }; }, [shut]); // unfolded, it starts at its top again
  const at = view.ref.card.at ? `, asked at ${clockOf(view.ref.card.at)}` : "";
  return (
    <View accessibilityLabel="Needs you" style={{ flexShrink: 1, overflow: "hidden", maxHeight: tall ? undefined : height * Math.min(0.72, 0.54 * Math.max(1, scale)), marginHorizontal: 10, borderWidth: 1, borderBottomWidth: tall ? 1 : 0, borderTopWidth: 3, borderColor: mix(c.ask, 0.55, c.line2), borderTopColor: c.ask,
      borderTopLeftRadius: theme.radius.l, borderTopRightRadius: theme.radius.l, backgroundColor: c.panel }}>
      <View accessibilityLiveRegion="assertive" style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: TAP, paddingLeft: 14 }}>
        <LaneDot lane="ask" />
        <View style={{ flex: 1, paddingVertical: ask && !shut ? 4 : 0 }}>
          <Txt size={13} w="700" color={c.ask} lines={2}>{shut ? title : `${kind}${count > 1 ? `, 1 of ${count}` : ""}${at}`}</Txt>
          {!!ask && !shut && <Txt size={16} w="700" color={c.txb} lead={1.35}>{ask}</Txt>}
        </View>
        <IconButton icon={shut ? "chevron-right" : "chevron-down"} label={shut ? "Show the whole card" : "Fold the card"} onPress={() => { if (!shut && folded && typing && onFold) { stays.current = true; onFold(); } setMine(!shut); }} />
      </View>
      {!shut && (
        <View style={{ flexShrink: 1 }}>
          {/* The text gives way, and the buttons only once they are higher than all there is: then they scroll too. Not by sharing
              what is missing: Yoga counts that wrong once the text has nothing left, and both came out of the card, over the message box. */}
          <ScrollView testID="card-text" persistentScrollbar style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: along ? 13 : 4, gap: 8 }}
            scrollEventThrottle={16} onScroll={moved} onScrollEndDrag={moved} onMomentumScrollEnd={moved} onLayout={(e) => look({ box: e.nativeEvent.layout.height })}>
            <View style={{ gap: 8 }} onLayout={(e) => look({ need: e.nativeEvent.layout.y + e.nativeEvent.layout.height })}>{children}</View>
            {!!view.note && <Txt size={13.5} lead={1.4} color={c.warn}>{view.note}</Txt>}
            {along && foot}
          </ScrollView>
          {!!foot && !along && <View style={share && tight ? { flexShrink: 2, minHeight: TAP } : { maxHeight: "100%" }}><ScrollView testID="card-foot" style={{ flexGrow: 0, maxHeight: room === undefined ? undefined : Math.max(TAP, room - 72 - TAP) }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 14, paddingTop: ask ? 6 : 10, paddingBottom: ask ? 8 : 13 }}>{foot}</ScrollView></View>}
        </View>
      )}
    </View>
  );
}

/** What a card needs of whoever holds it: a chat's session, or a Butler's desk for one of its tasks. */
export interface CardHolder {
  answerPermission(key: string, choice: "allow" | "deny", scope?: "turn" | "chat", words?: string): Promise<unknown>;
  answerQuestion(key: string, answers: Parameters<ChatSession["answerQuestion"]>[1]): Promise<unknown>;
}
interface CardProps { view: CardView; session: CardHolder; now: { nodeId: string; link: string; busy: unknown }; /** What it can have on a short screen. */ room?: number; desktop: string; count: number; folded: boolean; words: Words; /** What was picked before on this very question, and where it is kept from now on. */ kept?: { picks: Pick[]; keep: (picks: Pick[]) => void }; tall?: boolean; /** Whether the question's own field is the one typed in, and who hears of it: it is until another one is, or the card is folded. */ answering?: boolean; onField?: (on: boolean) => void; /** Only Allow once: the wider ones belong where the turn is on screen. */ once?: boolean }

/** Whether the keyboard is up for a field of this card. The composer's folds the card, its own must not. */
function useTyping(folded: boolean): [boolean, () => void] {
  const [on, set] = useState(false);
  useEffect(() => { if (!folded) set(false); }, [folded]);
  return [on, () => set(true)];
}

function useArmed(): boolean {
  const [on, set] = useState(false);
  useEffect(() => { const t = setTimeout(() => set(true), ARM_MS); return () => clearTimeout(t); }, []);
  return on;
}
/** The buttons' own words while an answer is on its way. */
const busyWord = (v: CardView, desktop: string): string | null => (v.state === "sending" ? `Sending to ${desktop}…` : v.state === "checking" ? "Looking what became of it…" : null);

const HOW = { explicit: "The agent named this folder.", mapped: "It is set for this project there.", same: "It is the same place there." } as const;
/** What would start, as far as the card tells, and why it can only be denied here. */
function Helpers({ card, desktop, place }: { card: HelperCard; desktop: string; place: Place }) {
  const { c } = useLook(), { start } = card;
  const line = (name: string, value: string, mono = false) => (
    <View accessible accessibilityLabel={`${name}: ${value}`}><Txt size={13} color={c.txd}>{name}</Txt><Txt selectable mono={mono} size={mono ? 13 : 15} lead={1.45} color={c.txb}>{value}</Txt></View>
  );
  return (
    <View testID="helper-card" style={{ gap: 8 }}>
      <Txt size={13.5} lead={1.4} w="600" color={c.warn}>{`This starts helpers, and can only be denied on this phone: ${card.message}.`}</Txt>
      {start ? <>{line("Machine, as it is called", start.machine)}{line("Folder there", start.folder, true)}{line(start.label, `${HOW[start.how]} ${start.why}`)}{line("What is done with it", start.use)}</> : line("Would start on", card.bar === "local" ? `${placeName(place, desktop)}, in a folder the card doesn't name` : "Not certain from this card")}
      {card.tasks.map((t, i) => <View key={i}>{line(`${t.name}, ${t.writes ? "writes in a copy of its own" : "told to change nothing"}`, `${t.preview}${t.cut ? "… (there may be more)" : ""}`)}</View>)}
    </View>
  );
}

function Permission({ room, view, session, now, desktop, count, folded, words, tall, once }: CardProps) {
  const { c } = useLook(), [typing, type] = useTyping(folded), [seen, setSeen] = useState(false), onSeen = useCallback(() => setSeen(true), []);
  const armed = useArmed(), place = view.place ?? UNKNOWN_PLACE, a = asking(view.ref.card, desktop, place), wait = busyWord(view, desktop);
  const dead = !armed || now.link !== "online" || !!now.busy;
  // Helpers: what would start isn't all on the card, so no Allow is offered, in no scope. Deny is.
  const d = useCardDetails(view.ref.card, desktop, a, words, place), helpers = helperCard(view.ref.card), never = !!helpers || !!d.refuse || !!d.guidance;
  // With large text, a notice and a queue, little of the card is in view: a yes waits until all of it was.
  const unseen = never || seen ? null : "Scroll through what is asked before you allow it.";
  const scopes = never || once ? [] : view.ref.card.scopes ?? [], shut = dead || !!d.noAllow || !!unseen;
  // A voice may do what its button would now, and says why when that is nothing. Not for helpers or anything else no Allow is offered for.
  const mayBy = (which: "allow" | "deny"): { ok: true } | { ok: false; why: string } => {
    const why = dead ? "This card can’t be answered now." : which === "deny" ? (d.noDeny ? "Look at your words for the Deny first." : null) : d.noAllow ?? unseen;
    return why ? { ok: false, why } : { ok: true };
  };
  return (
    <Shell room={room} kind="Approval" view={view} count={count} folded={folded} tall={tall} typing={typing} title={helpers ? "Start helpers?" : d.title} onSeen={onSeen} foot={
      wait ? <Button label={wait} disabled grow onPress={() => {}} /> : (
        <View style={{ gap: 8 }}>
          <DetailsFoot parts={helpers ? { ...d, noAllow: null } : { ...d, noAllow: d.noAllow ?? unseen }} disabled={!!now.busy} onTyping={type} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button label={d.deny} grow disabled={dead || d.noDeny} onPress={() => void session.answerPermission(view.key, "deny", undefined, d.say)} />
            {!never && <AskButton label="Allow once" disabled={shut} onPress={() => void session.answerPermission(view.key, "allow")} />}
          </View>
          {scopes.length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {scopes.includes("turn") && <Button label="Allow for this turn" grow disabled={shut} onPress={() => void session.answerPermission(view.key, "allow", "turn")} />}
              {scopes.includes("chat") && <Button label="Allow in this chat" grow disabled={shut} onPress={() => void session.answerPermission(view.key, "allow", "chat")} />}
            </View>
          )}
          {!never && view.ref.card.tool_name !== "ExitPlanMode" && <PermissionVoice asks={`${view.ref.jobId}/${view.ref.card.request_id}`} id={JSON.stringify([view.key, view.ref.card])} nodeId={now.nodeId} chatId={view.ref.chatId} off={now.busy ? "An answer is on its way." : undefined} may={mayBy}
            act={(which) => void session.answerPermission(view.key, which, undefined, which === "deny" ? d.say : undefined)} />}
        </View>
      )}>
      <Txt size={16} w="700" color={c.txb} lead={1.35}>{helpers ? "Start helpers?" : d.title}</Txt>
      {/* A card for helpers names their machine itself, as far as that is known. */}
      {!helpers && !!a.where && <Txt testID="card-place" size={14} lead={1.4} w="600" color={c.warn}>{a.where}</Txt>}
      {helpers ? <Helpers card={helpers} desktop={desktop} place={place} /> : <DetailsBody parts={d} card={view.ref.card} asked={a} prose={(text) => <Markdown text={text} />} />}
      {/* In the part that has to be scrolled through before a yes. */}
      <SendRunNote card={view.ref.card} desktop={placeName(place, desktop)} />
    </Shell>
  );
}

export interface Pick { labels: string[]; notes: string }

function Questions({ room, view, session, now, desktop, count, folded, kept, tall, answering, onField }: CardProps) {
  const { c, theme, face, width, scale } = useLook(), [local, type] = useTyping(folded), typing = answering ?? local;
  const armed = useArmed(), wait = busyWord(view, desktop), questions = view.ref.card.questions ?? [];
  // Over the chat it is about, it takes no more of that than it needs. With a screen to itself there is room.
  const head = !tall && questions.length === 1 && fitsHead(questions[0]!.question, width, scale);
  const [picks, setPicks] = useState<Pick[]>(() => questions.map((_, i) => kept?.picks[i] ?? { labels: [], notes: "" }));
  const keep = kept?.keep;
  useEffect(() => { keep?.(picks); }, [keep, picks]);
  const set = (i: number, p: Partial<Pick>) => setPicks((all) => all.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const full = questions.length > 0 && picks.every((p) => p.labels.length || p.notes.trim()) && !picks.some((p) => p.notes.trim() && refuseText(p.notes));
  // One that gives a permission stays a tap, and so does all else on its card.
  const spoken = !questions.some(asksPermission);
  const hear = (i: number) => (text: string): string => {
    const q = questions[i]!, a = questionAnswer(text, q);
    if ("unclear" in a) return a.unclear;
    if ("text" in a) { setPicks((all) => all.map((x, k) => (k === i ? { ...x, notes: behind(x.notes, a.text) } : x))); return "It is in your own words. Read it, then send."; }
    setPicks((all) => all.map((x, k) => (k === i ? { ...x, labels: q.multiSelect ? [...new Set([...x.labels, ...a.pick])] : a.pick } : x)));
    return `Picked ${a.pick.join(", ")}. Press the button to answer.`;
  };
  const send = () => void session.answerQuestion(view.key, questions.map((q, i) => ({ header: q.header, labels: picks[i]?.labels ?? [], ...(picks[i]?.notes.trim() ? { notes: picks[i].notes.trim() } : {}) })));
  return (
    <Shell loose room={room} onFold={onField && (() => { Keyboard.dismiss(); onField(false); })} kind={tall ? "Question" : "Question waiting"} view={view} count={count} folded={folded} tall={tall} typing={typing} title={tall ? questions[0]?.question ?? "Question" : `Question waiting: ${questions[0]?.question ?? ""}`} ask={head ? questions[0]!.question : undefined} foot={
      <View style={{ flexDirection: "row" }}>
        <AskButton label={wait ?? (full ? "Send answer" : questions.length > 1 ? "Answer each one first" : "Pick one to answer")} disabled={!!wait || !full || !armed || now.link !== "online" || !!now.busy} onPress={send} />
      </View>}>
      {questions.map((q, i) => {
        const p = picks[i] ?? { labels: [], notes: "" }, key = asksForSecret(q), wrong = p.notes.trim() ? refuseText(p.notes) : null;
        return (
          <View key={i} accessibilityRole={q.multiSelect ? undefined : "radiogroup"} style={{ gap: 7, marginTop: i ? 10 : 0 }}>
            {!head && <Txt size={16} w="700" color={c.txb} lead={1.35}>{q.question}</Txt>}
            {q.multiSelect && <Txt size={13} color={c.txd}>Pick one or more.</Txt>}
            {q.options.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>{q.options.map((o) => {
              const on = p.labels.includes(o.label);
              return (
                <Tap key={o.label} role={q.multiSelect ? "checkbox" : "radio"} state={{ checked: on }} disabled={!!wait} label={o.description ? `${o.label}, ${o.description}` : o.label}
                  onPress={() => set(i, { labels: q.multiSelect ? (on ? p.labels.filter((l) => l !== o.label) : [...p.labels, o.label]) : [o.label] })}
                  style={{ flexBasis: tall ? "100%" : choiceWidth(q.options, scale), flexGrow: 1, flexShrink: 1, maxWidth: "100%", flexDirection: "row", gap: 12, minHeight: TAP, paddingHorizontal: 12, paddingVertical: tall ? 11 : 7, borderWidth: 1, borderColor: on ? c.ask : c.line2, borderRadius: theme.radius.s, backgroundColor: on ? mix(c.ask, 0.12, c.panel2) : c.panel2 }}>
                  <View style={{ width: 20, height: 20, borderRadius: q.multiSelect ? 5 : 10, borderWidth: on ? 6 : 2, borderColor: on ? c.ask : c.txl }} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt color={c.txb}>{o.label}</Txt>
                    {!!o.description && <Txt size={13} color={c.txm}>{o.description}</Txt>}
                    {!!o.preview && <Txt mono size={12} color={c.txm}>{o.preview}</Txt>}
                  </View>
                </Tap>
              );
            })}</View>}
            {key ? <Txt testID="no-keys" size={13.5} lead={1.4} color={c.txm}>{`Type a key only on ${desktop}. Pick a choice here, or answer there.`}</Txt> : <TextInput value={p.notes} editable={!wait} onFocus={() => { type(); onField?.(true); }} onChangeText={(notes) => set(i, { notes })} multiline placeholder="Or say it in your own words" placeholderTextColor={c.txd}
              accessibilityLabel={`Your own words for: ${q.question}`}
              style={[{ minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel2 }, face("400")]} />}
            {!!wrong && <Txt size={13} lead={1.4} color={c.err} accessibilityLiveRegion="polite">{wrong}</Txt>}
            {spoken && !key && <QuestionVoice asks={`${view.ref.jobId}/${view.ref.card.request_id}/${i}`} id={JSON.stringify([view.key, i, questions])} nodeId={now.nodeId} chatId={view.ref.chatId} off={wait ? "An answer is on its way." : undefined} onHeard={hear(i)} />}
          </View>
        );
      })}
    </Shell>
  );
}

/** A key request, computer use, or a kind newer than this app. It says where it can be answered; computer use can be denied here too. */
function Elsewhere({ room, view, session, now, desktop, count, folded, tall }: CardProps) {
  const { c } = useLook(), place = view.place ?? UNKNOWN_PLACE, armed = useArmed(), wait = busyWord(view, desktop), about = guidanceOf(view.ref.card, desktop, place), no = denyComputer(view.ref.card);
  const where = about?.kind === "computer" ? placeNote(place, desktop) : null;
  if (!about) return null;
  return (
    <Shell room={room} kind="Needs you" view={view} count={count} folded={folded} tall={tall} title={about.title} foot={no && (
      <Button label={wait ?? "Deny"} grow disabled={!!wait || !armed || now.link !== "online" || !!now.busy} onPress={() => void session.answerQuestion(view.key, no)} />
    )}>
      <Special about={about} />
      {!!where && <Txt testID="card-place" size={14} lead={1.4} w="600" color={c.warn}>{where}</Txt>}
    </Shell>
  );
}

function One({ view, ...p }: CardProps) {
  const Kind = view.ref.card.kind === "permission" ? Permission : view.ref.card.kind === "question" && !guidanceOf(view.ref.card, p.desktop) ? Questions : Elsewhere;
  return <Kind key={view.key} {...p} view={view} />;
}
/** The same card with its buttons and rules, for one that isn't in its chat. */
export function LiveCard({ words, ...p }: Omit<CardProps, "words"> & { /** Kept by whoever holds the card. Left out, they go with it. */ words?: Words }) {
  const own = useWords(p.now.nodeId, p.view.ref);
  return <One {...p} words={words ?? own} />;
}

/**
 * What the agent asked at the end of its answer, with the replies it seems to wait for. It isn't a card: a reply is an
 * ordinary message, so it has no Allow, no filled button, and says so. Your own words go in the box under it.
 */
function AskedInAnswer({ asked, session, now, desktop, folded }: { asked: Asked; session: ChatSession; now: Snapshot; desktop: string; folded: boolean }) {
  const { c, theme, height } = useLook(), armed = useArmed();
  const typed = !!now.draft.text.trim(), dead = !armed || now.link !== "online" || !!now.busy, choices = asked.options.filter((x) => x !== NOTHING);
  const { key: shown } = now.mode, place = now.place?.state === "known" ? now.place.key : null;
  const reply = (text: string) => {
    const go = () => void session.reply(asked.key, text, { shown, place }), words = firstReview(now, desktop);
    if (words) askFirst(desktop, words, go); else go();
  };
  return (
    <View testID="asked-in-answer" accessibilityLabel="Asked in the answer" style={{ flexShrink: 1, maxHeight: height * 0.4, marginHorizontal: 10, marginBottom: 8, borderWidth: 1, borderColor: c.line2, borderLeftWidth: 3, borderLeftColor: c.ask, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <ScrollView persistentScrollbar style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 11, gap: 8 }}>
        <Txt size={13} w="600" color={c.ask}>Asked in the answer</Txt>
        <Markdown text={asked.question} />
        {!folded && (
          <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {choices.map((x) => <Button key={x} label={x} grow disabled={dead || typed || (!!now.place && !place)} onPress={() => reply(x)} />)}
              <Button label={asked.options.includes(NOTHING) ? NOTHING : "Dismiss"} grow disabled={dead} onPress={() => void session.dropAsked(asked.key)} />
            </View>
            <Txt size={13} lead={1.4} color={c.txd}>{typed && choices.length ? "Send your own words below, or clear them to use a reply here." : `${choices.length ? "A reply is sent as a message. Or write your own below." : "Write your answer below."} ${asked.options.includes(NOTHING) ? "No" : "Dismiss"} only closes this.`}</Txt>
          </>
        )}
      </ScrollView>
    </View>
  );
}

export function CardDock(p: { room?: number; session: ChatSession; now: Snapshot; desktop: string; folded: boolean; answering?: boolean; onField?: (on: boolean) => void }) {
  // The words are kept here and not in the card: one that is shown anew after a lost answer finds them.
  const { cards } = p.now, view = cards[0], words = useWords(p.now.nodeId, view?.ref), { session } = p, key = view?.key ?? "";
  const kept = useMemo(() => ({ picks: session.answerOf(key) ?? [], keep: (picks: Pick[]) => session.keepAnswer(key, picks) }), [session, key]);
  return view ? <One {...p} words={words} kept={kept} view={view} count={cards.length} /> : p.now.asked && !p.now.held ? <AskedInAnswer key={p.now.asked.key} {...p} asked={p.now.asked} /> : null;
}

export function Held({ session, now, desktop, onElsewhere, busy }: { session: ChatSession; now: Snapshot; desktop: string; onElsewhere: () => void; busy: boolean }) {
  const { c, theme } = useLook();
  if (!now.held) return null;
  const dead = busy || !!now.busy || now.link !== "online", { key } = now.mode;
  // Its mode had its yes before the desktop held it. An editor at the chat may be news since then.
  const place = now.place?.state === "known" ? now.place.key : null, force = () => void session.send({ force: true, shown: key, place }), words = now.mode.editor && now.elsewhere ? firstReview(now, desktop) : null, go = () => (words ? askFirst(desktop, words, force) : force());
  return (
    <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 10, marginBottom: 8, padding: 14, gap: 10, borderWidth: 1, borderColor: fade(c.warn, 0.5), borderRadius: theme.radius.l, backgroundColor: c.panel }}>
      <Txt w="600" color={c.txb}>{`Not sent. ${desktop} thinks this belongs in a new chat.`}</Txt>
      {!!now.held.reason && <Txt size={13.5} lead={1.4} color={c.txm}>{now.held.reason}</Txt>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button label="Send it here" grow disabled={dead} onPress={go} />
        <Button label={busy ? "Starting…" : "Start a new chat"} primary grow disabled={dead} onPress={onElsewhere} />
      </View>
    </View>
  );
}
