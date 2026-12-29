/* A line, a heading, a fact, a page, and the time. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import type { Tone } from "../../../shared/deviceRuns/index.ts";
import { IconButton, Txt, useLook } from "../sidebar";

export function useTone(): (t: Tone) => string {
  const { c } = useLook();
  return (t) => ({ quiet: c.txm, ok: c.ok, care: c.warn, bad: c.err, info: c.info })[t];
}
/** `say`: read out when it changes. */
export function Note({ children, tone = "quiet", say }: { children: string; tone?: Tone; say?: boolean }) {
  return <Txt size={14} lead={1.45} color={useTone()(tone)} accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>;
}
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 7 }}><Txt size={12.5} w="600" color={c.txd} accessibilityRole="header">{title}</Txt>{children}</View>;
}
/** The name over its value, so neither is cut at large text. Read as one. */
export function Fact({ name, value }: { name: string; value: string }) {
  const { c } = useLook();
  return <View accessible accessibilityLabel={`${name}: ${value}`} style={{ gap: 1, paddingVertical: 4 }}><Txt size={13} color={c.txd}>{name}</Txt><Txt lead={1.4} color={c.txh}>{value}</Txt></View>;
}

/** Epoch seconds, every half minute. In the background it stands still, and is right again on return. */
export function useSeconds(): number {
  const [now, set] = useState(() => Date.now() / 1000);
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    const tick = () => set(Date.now() / 1000);
    const go = (on: boolean) => { clearInterval(t); t = undefined; if (on) { tick(); t = setInterval(tick, 30_000); } };
    go(AppState.currentState !== "background");
    const sub = AppState.addEventListener("change", (s) => go(s !== "background"));
    return () => { clearInterval(t); sub.remove(); };
  }, []);
  return now;
}

/** Over everything. Android's Back, the gesture of a screen reader and the button are all `onClose`. */
export function Page({ title, where, onClose, children }: { title: string; where: string; onClose: () => void; children: ReactNode }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, []);
  useHold(true);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="chevron-left" label="Back to the chat" onPress={onClose} />
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info}>{where}</Txt>
          </View>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 20, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
