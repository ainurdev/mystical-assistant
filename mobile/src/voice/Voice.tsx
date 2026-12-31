/* The microphone button and the strip that says what it is doing, for the message box and for cards.
   The gesture is Telegram's voice button (shared/dictation/gesture.ts): hold, let go; up keeps it
   recording, left throws it away. TalkBack and VoiceOver start it with their own press, which locks
   it at once, and so does "Record without holding" after a tap. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Animated, AppState, PanResponder, Platform, useWindowDimensions, View } from "react-native";
import { pull, type Mic } from "../../../shared/dictation/index.ts";
import { fade, mix } from "../../../shared/themes";
import type { ChatSession } from "../../../shared/sessions/index.ts";
import { TAP } from "../sessions/glyph";
import { Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import type { BoxPlace, BoxVoice } from "./box.ts";
import type { VoiceDesk } from "./desk.ts";
import { clock, stripOf, type Act } from "./words.ts";

/** `onSettings`: the page that says how voice input is set on that desktop. */
export interface VoiceOf { desk: VoiceDesk; onSettings(nodeId: string): void }
const Ctx = createContext<VoiceOf | null>(null);
export const VoiceProvider = Ctx.Provider;
/** Null: an app or a build without a microphone. Then nothing of this is drawn. */
export const useVoice = () => useContext(Ctx);

const nothing = () => () => {}, zero = () => 0;
/** Draws again when what a desktop says of voice input changes. */
export function useVoiceSettings(nodeId: string) {
  const v = useVoice();
  useSyncExternalStore(v?.desk.subscribe ?? nothing, v?.desk.version ?? zero);
  return v?.desk.settings(nodeId) ?? null;
}
export const useMic = (mic: Mic) => { useSyncExternalStore(mic.subscribe, mic.version); return mic; };

/** The app went off the screen, or a card's answer can't be seen any more. */
export function useLeft(gone: () => void) {
  const now = useRef(gone);
  useEffect(() => { now.current = gone; });
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s === "background") now.current(); }); return () => sub.remove(); }, []);
}

/** The voice of this chat's message box, or null where there is none. */
export function useBoxVoice(session: ChatSession, nodeId: string, chatId: string, online: boolean, place: BoxPlace): BoxVoice | null {
  const v = useVoice(), on = !!useVoiceSettings(nodeId), desk = v?.desk;
  useEffect(() => { if (online) void desk?.look(nodeId); }, [desk, nodeId, online]);
  // Kept while something of it goes on, also when voice input was switched off meanwhile: Cancel and Try again have to stay.
  const box = useMemo(() => desk?.box(nodeId, chatId, session) ?? null, [desk, nodeId, chatId, session]);
  useEffect(() => box?.open(session), [box, session]);
  useEffect(() => { if (box) box.place = place; });
  useLeft(() => box?.away());
  const slow = useSlow();
  useEffect(() => { if (box) box.slow = slow; }, [box, slow]);
  useSyncExternalStore(box?.subscribe ?? nothing, box?.version ?? zero);
  return box && (on || box.mic.rec) ? box : null;
}

/** `sends`: finishing sends the message. `off`: why it can't be used now. `lift`: room above it for the lock. */
export function MicButton({ mic, what, sends = false, off, lift = false }: { mic: Mic; what: string; sends?: boolean; off?: string; lift?: boolean }) {
  useMic(mic);
  const { c, theme, still } = useLook(), at = mic.hold.at, held = at === "holding" || at === "pressed", locked = at === "locked";
  const { lock, cancel } = pull(mic.hold), dead = !!off || mic.asking;
  const now = useRef({ mic, dead });
  useEffect(() => { now.current = { mic, dead }; });
  /** The finger that is down began the recording: letting go of it once locked finishes nothing. */
  const began = useRef(false);
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !now.current.dead,
    onPanResponderGrant: () => {
      const { mic } = now.current;
      began.current = mic.hold.at !== "locked";
      if (began.current) mic.do({ t: "press", by: "pointer", x: 0, y: 0 });
    },
    onPanResponderMove: (_, g) => { const { mic } = now.current; if (mic.hold.at === "holding" || mic.hold.at === "pressed") mic.do({ t: "move", x: g.dx, y: g.dy }); },
    onPanResponderRelease: (_, g) => {
      const { mic } = now.current;
      if (began.current) { if (mic.hold.at === "holding" || mic.hold.at === "pressed") mic.do({ t: "release" }); } else if (Math.abs(g.dx) < TAP && Math.abs(g.dy) < TAP) mic.finish();
    },
    // Nobody takes the finger away from it: not the page's own swipe, nor the scroll it stands in.
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderTerminate: () => now.current.mic.lost(),
  }));
  const [grow] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (still) { grow.setValue(1); return; }
    const a = Animated.timing(grow, { toValue: at === "holding" ? 1.18 : 1, duration: 120, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [at, still, grow]);
  const finish = sends ? "Finish and send" : "Finish";
  return (
    <View>
      {lift && at === "holding" && (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", bottom: TAP + 14 + (still ? 0 : lock * 8), alignSelf: "center", width: 36, paddingVertical: 8, gap: 2, alignItems: "center", borderRadius: 18, borderWidth: 1, borderColor: lock > 0.6 ? c.acc : c.line2, backgroundColor: c.panel }}>
          <Icon name="lock" size={16} color={lock > 0.6 ? c.acc : c.txm} />
          <View style={{ transform: [{ rotate: "180deg" }] }}><Icon name="chevron-down" size={14} color={lock > 0.6 ? c.acc : c.txm} /></View>
        </View>
      )}
      <Animated.View {...pan.panHandlers} testID="mic" accessible accessibilityRole="button" accessibilityState={{ disabled: dead, busy: mic.asking }}
        accessibilityLabel={locked ? finish : `Record ${what} by voice`} accessibilityHint={dead ? off : locked ? undefined : "Starts recording. Press again to finish. The sound goes to ElevenLabs."}
        accessibilityActions={[{ name: "activate" }]} onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === "activate" && !dead) mic.do({ t: "activate" }); }}
        style={{
          minWidth: TAP, height: TAP, flexDirection: "row", gap: 7, paddingHorizontal: locked ? 14 : 0, alignItems: "center", justifyContent: "center", borderRadius: held ? TAP / 2 : theme.radius.m, opacity: dead ? 0.5 : 1,
          backgroundColor: locked ? c.acc : at === "holding" ? (cancel > 0.6 ? c.err : c.acc) : held ? c.sel : "transparent",
          transform: [{ translateX: still ? 0 : -cancel * 24 }, { scale: grow }],
        }}>
        {locked ? <><Icon name="check" size={18} color={c["acc-on"]} /><Txt size={14} w="600" color={c["acc-on"]}>{finish}</Txt></>
          : <Icon name={cancel > 0.6 && at === "holding" ? "x" : "mic"} size={21} color={at === "holding" ? c["acc-on"] : c.txm} />}
      </Animated.View>
    </View>
  );
}

const BARS = [0.5, 0.85, 1, 0.7, 0.45];
function Level({ of }: { of: number }) {
  const { c, still } = useLook();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", alignItems: "center", gap: 2, height: 18 }}>
      {BARS.map((b, i) => <View key={i} style={{ width: 3, height: still ? 8 : 4 + 14 * Math.min(1, of * b * 1.4), borderRadius: 2, backgroundColor: c.err }} />)}
    </View>
  );
}

/** What is going on, above the words. Nothing while nothing is. */
export function VoiceStrip({ mic, sending = null, card = false, onDontSend, onSettings }: { mic: Mic; sending?: { more: boolean } | null; card?: boolean; onDontSend?: () => void; onSettings?: () => void }) {
  useMic(mic);
  const { c } = useLook(), { fontScale } = useWindowDimensions(), s = stripOf(mic, { sending, card }), spoken = s?.spoken ?? "";
  // Android reads a live region by itself; an iPhone has to be told.
  useEffect(() => { if (spoken && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(spoken); }, [spoken]);
  if (!s) return null;
  const act = (a: Act) => {
    const run = mic.note?.act?.run;
    if (a === "dontSend") onDontSend?.();
    else if (a === "cancel") mic.cancel();
    else if (a === "skip") mic.skip();
    else if (a === "retry") mic.retry();
    else { mic.say(""); if (a === "note") run?.(); else onSettings?.(); }
  };
  const ink = s.tone === "bad" ? c.err : s.tone === "care" ? c.warn : c.txm;
  return (
    <View testID="voice-strip" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 9, paddingLeft: card ? 0 : 14, paddingRight: 4, minHeight: TAP, borderBottomWidth: card ? 0 : 1, borderBottomColor: s.k === "on" ? mix(c.err, 0.4, c.line) : c.line }}>
      {s.k === "on" && <>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.err }} />
        <Txt size={14} w="600" mono color={c.txb} accessible={false} accessibilityElementsHidden importantForAccessibility="no">{clock(mic.rec?.seconds ?? 0)}</Txt>
        <Level of={mic.rec?.level ?? 0} />
      </>}
      <View accessible accessibilityLiveRegion={s.tone === "bad" ? "assertive" : "polite"} accessibilityLabel={spoken || undefined} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: Math.min(260, 120 * fontScale), paddingVertical: 8 }}>
        <Txt size={13.5} lead={1.4} color={ink} w={s.k === "on" || s.tone !== "quiet" ? "600" : "400"}>{s.text}</Txt>
        {s.under.map((u) => <Txt key={u} size={12.5} lead={1.35} color={c.txd}>{u}</Txt>)}
      </View>
      {s.acts.map((a) => (
        <Tap key={a.do} label={a.label} onPress={() => act(a.do)} style={{ minHeight: TAP, justifyContent: "center", paddingHorizontal: 10, borderRadius: 8 }} down={{ backgroundColor: fade(c.acc, 0.16) }}>
          <Txt size={14} w="600" color={a.do === "cancel" ? c.err : c.acc}>{a.label}</Txt>
        </Tap>
      ))}
      {s.dismiss && <IconButton icon="x" size={17} label="Dismiss" onPress={() => mic.say("")} />}
    </View>
  );
}

/** A screen reader is on, so a second is too short to stop anything. */
export function useSlow(): boolean {
  const [slow, set] = useState(false);
  useEffect(() => {
    let on = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((x) => { if (on) set(x); });
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", set);
    return () => { on = false; sub.remove(); };
  }, []);
  return slow;
}
