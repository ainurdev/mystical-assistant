/* One terminal over the whole phone. Leaving it, Back, another app and a lost link all let go of it
   and no more: the shell goes on at the desktop. Only End, and a yes, ends it. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, KeyboardAvoidingView, Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { createAttached, markOf, sayPhase, type Size, type Terminal, type TerminalsClient, type TerminalStreams } from "../../../shared/terminals/index.ts";
import { Button, IconButton, Tap, Txt, useLook } from "../sidebar";
import { Grid } from "./Grid";
import { Keys } from "./Keys";
import type { Cover, Shield } from "./Protected";
import { Buttons, Care, EndIt, Note } from "./parts";

export interface Opened { terminal: Pick<Terminal, "nodeId" | "id" | "cols" | "rows" | "where">; name: string; /** Another window showed it when it was opened here. */ shared: boolean; doubt: string | null }

const SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20] as const;
export const BASE_SIZE = 12;

export function TerminalPage({ client, streams, desktop, at, name, where, shield, onClose }: {
  client: TerminalsClient; streams: TerminalStreams; desktop: string; at: Opened;
  /** As the list calls it now, and where its shell is now. */
  name: string; where: string;
  shield?: Shield;
  onClose: () => void;
}) {
  useHold(true);
  const { c, still, scale, height } = useLook(), inset = useSafeAreaInsets();
  const [to] = useState(() => createAttached(streams, at.terminal, { fit: !at.shared })), state = useSyncExternalStore(to.subscribe, to.get);
  const [doubt, setDoubt] = useState(at.doubt), [ending, setEnding] = useState(false), [step, setStep] = useState<number>(SIZES.indexOf(BASE_SIZE));
  const { phase } = state, live = phase.k === "live", over = phase.k === "ended", strip = sayPhase(phase, desktop);

  // This page is a window of its own on Android, and takes over the app's cover only when it is made.
  // So it asks for the cover first, and is made again once it is there (`hardwareAccelerated` does that
  // and changes nothing else). It stays until the page is left: what was printed is still above.
  const [guarded, setGuarded] = useState(false), [cover, setCover] = useState<Cover>(shield ? "wait" : "no");
  useEffect(() => {
    if (!guarded || !shield) return;
    let mine = true;
    const lift = shield((ok) => { if (mine) setCover(ok ? "yes" : "no"); });
    return () => { mine = false; lift(); };
  }, [guarded, shield]);

  // Attached once its room is known, so a new shell draws its first prompt at the right width.
  const started = useRef(false), held = useRef(at.doubt !== null), later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const room = useCallback((s: Size) => {
    if (!started.current) { started.current = true; to.room(s); if (AppState.currentState === "active" && !held.current) to.attach(); return; }
    // The keyboard slides, and each size makes the shell draw again: only the last one goes.
    clearTimeout(later.current);
    later.current = setTimeout(() => to.room(s), 200);
  }, [to]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") to.detach(); else if (s === "active" && started.current && !held.current && to.get().phase.k === "off") to.attach(); });
    return () => { sub.remove(); clearTimeout(later.current); to.detach(); started.current = false; };
  }, [to]);

  // Not the place that was asked for: it isn't even looked into before a person says so.
  const goOn = () => { held.current = false; setDoubt(null); if (started.current) to.attach(); };
  const back = () => (ending ? setEnding(false) : onClose());
  const foot = ((): ReactNode => {
    if (ending) return <EndIt client={client} desktop={desktop} terminal={{ ...at.terminal, where }} name={name} onKeep={() => setEnding(false)} onOver={onClose} />;
    if (over) return <Buttons><Button primary label="Back to the list" onPress={onClose} /></Buttons>;
    if (doubt) return <Care title="Look where this is"><Note say tone="care">{doubt}</Note><Note>{`${desktop} lists it as ${markOf(at.terminal)}, in ${where}. This phone typed nothing into it. You can leave it, or end just this one.`}</Note><Buttons><Button label="End it…" onPress={() => setEnding(true)} /><Button primary label="Go on here" onPress={goOn} /></Buttons></Care>;
    return (
      <>
        {live && state.unsure && <Care title="Did that arrive?"><Note say tone="care">The connection dropped right after you typed. It wasn't sent again. Look above before you do.</Note><Buttons><Button label="I looked" onPress={to.seen} /></Buttons></Care>}
        <Keys client={client} to={to} live={live} link={state.link} desktop={desktop} name={name} cover={cover} onProtected={() => setGuarded(true)} />
      </>
    );
  })();

  return (
    <Modal visible hardwareAccelerated={cover === "yes"} animationType={still || cover === "yes" ? "none" : "slide"} onRequestClose={back} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 4, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="chevron-left" label="Leave. The terminal goes on" onPress={onClose} />
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={16} w="700" color={c.txb} lines={1} accessibilityRole="header">{name}</Txt>
            <Txt size={13} color={c.info} lines={scale > 1.3 ? 2 : 1}>{`${desktop} / ${where}`}</Txt>
          </View>
          <Tap label="Smaller text" disabled={step === 0} onPress={() => setStep(step - 1)} style={{ minWidth: 44, height: 48, alignItems: "center", justifyContent: "center" }}><Txt size={13} w="600" color={step === 0 ? c.txl : c.txm} allowFontScaling={false}>A−</Txt></Tap>
          <Tap label="Larger text" disabled={step === SIZES.length - 1} onPress={() => setStep(step + 1)} style={{ minWidth: 44, height: 48, alignItems: "center", justifyContent: "center" }}><Txt size={17} w="600" color={step === SIZES.length - 1 ? c.txl : c.txm} allowFontScaling={false}>A+</Txt></Tap>
          {!over && !ending && <Tap label={`End ${name}, asks first`} onPress={() => setEnding(true)} style={{ minWidth: 48, height: 48, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" }}><Txt size={14} w="600" color={c.err}>End…</Txt></Tap>}
        </View>
        {strip && (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.line, backgroundColor: c.panel2 }}>
            <Txt size={13.5} color={strip.bad ? c.err : c.txm} style={{ flex: 1, minWidth: 180 }}>{strip.text}</Txt>
            {(phase.k === "lost" || phase.k === "refused" || phase.k === "waiting") && <Button label="Connect again" onPress={to.attach} />}
          </View>
        )}
        {live && !state.fit && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.line }}>
            <Txt size={13.5} color={c.txm} style={{ flex: 1, minWidth: 180 }}>{`Another window shows it too, so it keeps its size: ${state.size.cols} by ${state.size.rows}.`}</Txt>
            <Button label="Fit to this phone" onPress={() => to.setFit(true)} />
          </View>
        )}
        <Grid state={state} size={Math.round(SIZES[step]! * scale)} live={live} onRoom={room} />
        {/* With large text or a short screen the foot scrolls and leaves the output its place. */}
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1, maxHeight: height * 0.5, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel3 }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: inset.bottom + 8, gap: 8 }}>{foot}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
