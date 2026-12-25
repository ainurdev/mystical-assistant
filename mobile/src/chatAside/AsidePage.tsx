/* The page over the chat: pick a part, pick the words, look at all that would go out, then the answer.

   React Native doesn't say what is selected in a text, so the words are picked by a tap on the first and the
   last one, and by buttons that move either edge by a word or a letter. The buttons do everything the taps do,
   for a keyboard and a screen reader. No text of the chat is put in a label: it is read where it is drawn. */
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Modal, ScrollView, Text, View, type HostInstance, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { costOf, countOf, doing, keptOf, LANGUAGES, lengthOf, move, sayWhy, spanning, unseenIn, wholeOf, wordsOf, type By, type Edge, type Part, type Proposal, type Range, type Ready } from "../../../shared/chatAside/index.ts";
import { useHold } from "../chatLinks/holds";
import { Button, Group, Icon, IconButton, Label, PickRow, Tap, Txt, useLook } from "../sidebar";
import type { Pick, Step } from "./ChatAsideHost";

export interface AsidePageProps {
  step: Step; pick: Pick; desktop: string; chat: string; online: boolean;
  /** The app isn't in front: the page stands and shows nothing. */
  hidden: boolean;
  onPick: (p: Partial<Pick>) => void; onReview: () => void; onConfirm: () => void; onAgain: () => void; onBack: () => void; onClose: () => void;
}

const titleOf = (step: Step, pick: Pick): string => {
  switch (step.k) {
    case "looking": return "Explain or translate";
    case "pick": return pick.part === null ? "Which part of the answer?" : "Which words?";
    case "review": return "Send this?";
    case "asked": return "Waiting for the answer";
    case "said": return step.reply.action === "explain" ? "Explanation" : "Translation";
    case "why": return "No answer";
  }
};

export function AsidePage(p: AsidePageProps) {
  const { step, pick, desktop, onBack, onClose } = p, { c, still } = useLook(), inset = useSafeAreaInsets();
  const head = useRef<HostInstance>(null), body = useRef<ScrollViewInstance>(null), title = titleOf(step, pick), canBack = step.k === "review" || (step.k === "pick" && pick.part !== null && step.ready.parts.length > 1);
  useHold(true);
  const focus = () => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); };
  // Each step starts at its top, and a screen reader hears its name.
  useEffect(() => { body.current?.scrollTo({ y: 0, animated: false }); focus(); }, [title]);
  return (
    <Modal visible animationType={still ? "none" : "slide"} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]} onRequestClose={onBack} onShow={focus}>
      <View testID="chat-aside" accessibilityViewIsModal onAccessibilityEscape={onBack} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: canBack ? 4 : 16, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {canBack && <IconButton icon="chevron-left" label="Back" onPress={onBack} />}
          <Txt ref={head} size={16} w="700" color={c.txb} accessibilityRole="header" style={{ flex: 1, paddingVertical: 6 }}>{title}</Txt>
          <IconButton icon="x" label="Close, back to the chat" onPress={onClose} />
        </View>
        {!p.hidden && (
          <ScrollView ref={body} style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 16, paddingBottom: inset.bottom + 24 }}>
            {step.k === "looking" ? <Line text={`Asking ${desktop} if it can…`} />
              : step.k === "pick" ? (pick.part === null ? <Parts ready={step.ready} onPick={p.onPick} /> : <Words {...p} ready={step.ready} part={step.ready.parts[pick.part]} trouble={step.trouble ? sayWhy(step.trouble, desktop, pick.action).text : ""} />)
                : step.k === "review" ? <Review {...p} proposal={step.proposal} trouble={step.trouble ? sayWhy(step.trouble, desktop, step.proposal.action).text : ""} />
                  : step.k === "asked" ? <><Line text={`${desktop} is working on it. This can take a minute.`} /><Txt size={13.5} lead={1.45} color={c.txm}>{`Closing this page doesn't stop ${desktop}. Its answer isn't shown then, and the call still counts.`}</Txt></>
                    : step.k === "said" ? <Said {...p} proposal={step.proposal} text={step.reply.text} from={step.reply.from} cut={step.reply.cut} />
                      : <Refused {...p} text={sayWhy(step.why, desktop, step.action)} />}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

function Line({ text }: { text: string }) {
  const { c } = useLook();
  return <Txt color={c.txm} lead={1.45} accessibilityLiveRegion="polite">{text}</Txt>;
}
function Trouble({ text }: { text: string }) {
  const { c } = useLook();
  return text ? <Txt testID="chat-aside-trouble" color={c.warn} lead={1.45} accessibilityLiveRegion="polite">{text}</Txt> : null;
}
function Box({ children }: { children: ReactNode }) {
  const { c, theme } = useLook();
  return <View style={{ padding: 14, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel2 }}>{children}</View>;
}

function Parts({ ready, onPick }: { ready: Ready; onPick: AsidePageProps["onPick"] }) {
  const { c } = useLook();
  // No label of its own: the words are read as they stand.
  return ready.parts.map((x, i) => (
    <Tap key={i} hint="Opens this part, to pick words in it" onPress={() => onPick({ part: i, range: null })}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line }}>
      <Txt mono={x.kind === "code"} size={14.5} lead={1.45} lines={4} color={c.txh} style={{ flex: 1 }}>{x.text}</Txt><Icon name="chevron-right" size={16} />
    </Tap>
  ));
}

/** The text of one part, with each word to tap and what is picked marked by more than a colour. */
const Pickable = memo(function Pickable({ part, range, onWord }: { part: Part; range: Range | null; onWord: (w: Range) => void }) {
  const { c } = useLook();
  const pieces = useMemo(() => {
    const out: { text: string; on: boolean; word: Range | null }[] = [];
    const add = (start: number, end: number, word: Range | null) => {
      const cuts = [start, ...(range ? [range.start, range.end].filter((x) => x > start && x < end) : []), end];
      for (let i = 0; i + 1 < cuts.length; i++) if (cuts[i]! < cuts[i + 1]!) out.push({ text: part.text.slice(cuts[i], cuts[i + 1]), on: !!range && cuts[i]! >= range.start && cuts[i + 1]! <= range.end, word });
    };
    let at = 0;
    for (const w of wordsOf(part.text)) { add(at, w.start, null); add(w.start, w.end, w); at = w.end; }
    add(at, part.text.length, null);
    return out;
  }, [part, range]);
  return (
    <Txt testID="chat-aside-words" mono={part.kind === "code"} size={16} lead={1.9} color={c.tx} accessibilityHint="Use the buttons below to pick words">
      {pieces.map((x, i) => <Text key={i} onPress={x.word ? () => onWord(x.word!) : undefined} suppressHighlighting style={x.on && { backgroundColor: c.sel, color: c.txb, textDecorationLine: "underline" }}>{x.text}</Text>)}
    </Txt>
  );
});

function EdgeRow({ edge, part, range, onRange }: { edge: Edge; part: Part; range: Range; onRange: (r: Range) => void }) {
  const { c, theme } = useLook(), name = edge === "start" ? "Start" : "End";
  const step = (by: By, to: -1 | 1) => {
    const next = move(part.text, range, edge, by, to), off = next === range, text = `${to < 0 ? "−" : "+"} ${by}`;
    return (
      <Tap key={`${by}${to}`} label={`${name} one ${by} ${to < 0 ? "earlier" : "later"}`} disabled={off} onPress={() => onRange(next)}
        style={{ minWidth: 72, minHeight: 48, flexGrow: 1, paddingHorizontal: 10, paddingVertical: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, borderStyle: off ? "dashed" : "solid", borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: off ? "transparent" : c.panel }}>
        <Txt size={14} w="600" color={off ? c.txd : c.txb}>{text}</Txt>
      </Tap>
    );
  };
  return (
    <View style={{ gap: 6 }}>
      <Txt size={13} color={c.txm}>{edge === "start" ? "Move the start" : "Move the end"}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{step("word", -1)}{step("letter", -1)}{step("letter", 1)}{step("word", 1)}</View>
    </View>
  );
}

function Words({ pick, ready, part, trouble, desktop, onPick, onReview }: AsidePageProps & { ready: Ready; part: Part | undefined; trouble: string }) {
  const { c } = useLook(), { range, action, around, language } = pick;
  /** The word a second tap reaches from. Null: the next tap starts anew. */
  const [from, setFrom] = useState<Range | null>(null), [choosing, setChoosing] = useState(false);
  if (!part) return null;
  const text = range ? part.text.slice(range.start, range.end) : "", set = (r: Range | null) => { setFrom(null); onPick({ range: r }); };
  const word = (w: Range) => { if (from) set(spanning(from, w)); else { setFrom(w); onPick({ range: w }); } };
  return (
    <>
      <Txt size={13.5} lead={1.45} color={c.txm}>Tap the first word, then the last.</Txt>
      <Pickable part={part} range={range} onWord={word} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button label="All of it" onPress={() => set(wholeOf(part.text))} />
        <Button label="First word" onPress={() => set(wordsOf(part.text)[0] ?? null)} />
        {range && <Button label="Clear" onPress={() => set(null)} />}
      </View>
      {range && (
        <>
          <EdgeRow edge="start" part={part} range={range} onRange={set} />
          <EdgeRow edge="end" part={part} range={range} onRange={set} />
          <View style={{ gap: 6 }}>
            <Txt size={13} color={c.txm} accessibilityLiveRegion="polite">{`Picked, ${countOf(lengthOf(text))}`}</Txt>
            <Box><Txt testID="chat-aside-picked" mono={part.kind === "code"} lead={1.5} color={c.txb}>{text}</Txt></Box>
          </View>
        </>
      )}
      <View>
        <Label>What to do with it</Label>
        <Group radio label="What to do with it">
          {(["explain", "translate"] as const).map((a, i) => (
            <PickRow key={a} first={!i} label={a === "explain" ? "Explain" : "Translate"} sub={ready.on[a] ? undefined : `Off on ${desktop}, under Settings, AI`} on={action === a} disabled={!ready.on[a]} onPress={() => onPick({ action: a })} />
          ))}
        </Group>
        {action === "translate" && (
          <>
            <Label>Into</Label>
            <Group radio={choosing} label="Into which language">
              {!choosing ? <PickRow first label={language.name} sub="Press to pick another language" lead={null} trail={<Icon name="chevron-down" size={18} />} on onPress={() => setChoosing(true)} />
                : LANGUAGES.map((l, i) => <PickRow key={l.code} first={!i} label={l.name} on={l.code === language.code} onPress={() => { onPick({ language: l }); setChoosing(false); }} />)}
            </Group>
          </>
        )}
        <Label>Also send</Label>
        <Group><PickRow first kind="switch" label="The text around it" sub="From this part of the answer only. It helps to tell what the words mean." on={around} onPress={() => onPick({ around: !around })} /></Group>
      </View>
      <Trouble text={trouble} />
      <View style={{ flexDirection: "row" }}><Button primary label="Look at what is sent" disabled={!range} onPress={onReview} /></View>
    </>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  const { c } = useLook();
  return <View accessible style={{ gap: 1 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt lead={1.4} color={c.txh}>{value}</Txt></View>;
}

function Review({ proposal, desktop, chat, online, trouble, onConfirm }: AsidePageProps & { proposal: Proposal; trouble: string }) {
  const { c } = useLook(), { text, around } = proposal, unseen = unseenIn(text) + unseenIn(around);
  return (
    <>
      <Fact name="Desktop" value={desktop} />
      <Fact name="Chat" value={chat} />
      <Fact name="To do" value={doing(proposal)} />
      <View style={{ gap: 6 }}><Txt size={13} color={c.txm}>{`The words, ${countOf(lengthOf(text))}`}</Txt><Box><Txt testID="chat-aside-text" lead={1.5} color={c.txb}>{text}</Txt></Box></View>
      <View style={{ gap: 6 }}>
        <Txt size={13} color={c.txm}>{around ? `The text around them, ${countOf(lengthOf(around))}, also sent` : "Nothing else of the chat is sent."}</Txt>
        {!!around && <Box><Txt testID="chat-aside-around" size={14} lead={1.5} color={c.txm}>{around}</Txt></Box>}
      </View>
      {unseen > 0 && <Txt lead={1.45} color={c.warn}>{`This holds ${unseen === 1 ? "1 sign" : `${unseen} signs`} that can't be seen, such as one that turns the reading direction.`}</Txt>}
      <View style={{ gap: 10, borderLeftWidth: 3, borderLeftColor: c.warn, paddingLeft: 11 }}>
        <Txt testID="chat-aside-cost" size={13.5} lead={1.45} color={c.txm}>{costOf(desktop)}</Txt>
        <Txt testID="chat-aside-kept" size={13.5} lead={1.45} color={c.txm}>{keptOf(desktop)}</Txt>
      </View>
      <Trouble text={trouble || (online ? "" : `${desktop} isn't connected now.`)} />
      <View style={{ flexDirection: "row" }}><Button primary label={`${doing(proposal)} on ${desktop}`} disabled={!online} onPress={onConfirm} /></View>
    </>
  );
}

function Said({ proposal, text, from, cut, desktop, onClose }: AsidePageProps & { proposal: Proposal; text: string; from: string; cut: boolean }) {
  const { c } = useLook();
  return (
    <>
      <View style={{ gap: 6 }}><Txt size={13} color={c.txm}>{proposal.action === "explain" ? "The words" : `The words${from ? `, in ${from}` : ""}`}</Txt><Box><Txt size={14} lead={1.5} color={c.txm}>{proposal.text}</Txt></Box></View>
      <View style={{ gap: 6 }}>
        <Txt size={13} color={c.txm} accessibilityLiveRegion="polite">{doing(proposal)}</Txt>
        {/* Plain text: a link, a picture or HTML in it is only its letters. */}
        <Txt testID="chat-aside-reply" lead={1.55} color={c.txb}>{text}</Txt>
        {cut && <Txt size={13} color={c.warn}>The rest was too long to show.</Txt>}
      </View>
      <Txt size={13} lead={1.45} color={c.txd}>{`Written by Claude Haiku on ${desktop}. It can be wrong. It is gone when you close this page.`}</Txt>
      <View style={{ flexDirection: "row" }}><Button label="Back to the chat" onPress={onClose} /></View>
    </>
  );
}

function Refused({ text, online, onAgain, onClose }: AsidePageProps & { text: { text: string; again: boolean } }) {
  const { c } = useLook();
  return (
    <>
      <Txt testID="chat-aside-why" lead={1.45} color={c.warn} accessibilityLiveRegion="polite">{text.text}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{text.again && <Button label="Look again" disabled={!online} onPress={onAgain} />}<Button label="Back to the chat" onPress={onClose} /></View>
    </>
  );
}
