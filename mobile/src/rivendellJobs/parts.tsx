/* A row, a note, and the page of one job. */
import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Tone } from "../../../shared/rivendellJobs/index.ts";
import { useHold } from "../chatLinks/holds";
import { Icon, IconButton, Tap, Txt, useLook } from "../sidebar";

export function useTone(): (t: Tone) => string {
  const { c } = useLook();
  return (t) => (t === "care" ? c.warn : t === "bad" ? c.err : t === "ok" ? c.ok : c.txm);
}

export function Note({ children, tone = "quiet", say }: { children: string; tone?: Tone; say?: boolean }) {
  return <Txt size={14} lead={1.45} color={useTone()(tone)} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
}

/** `state` keeps its words beside its colour, so the colour never says it alone. */
export function Row({ title, state, tone, sub, first, onPress }: { title: string; state: string; tone: Tone; sub: string; first: boolean; onPress: () => void }) {
  const { c } = useLook(), color = useTone()(tone);
  return (
    <Tap label={`${title}. ${state}. ${sub}`} hint="Shows this job" onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 64, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt w="500" color={c.txh} lines={3}>{title}</Txt>
        <Txt size={13.5} w="500" lead={1.4} color={color}>{state}</Txt>
        <Txt size={13} lead={1.4} color={c.txd}>{sub}</Txt>
      </View>
      <Icon name="chevron-right" size={17} />
    </Tap>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 6 }}><Txt size={12.5} w="600" color={c.txd} accessibilityRole="header">{title}</Txt>{children}</View>;
}

/** Over everything. Android's Back and the button in its head are both `onClose`. */
export function Page({ title, where, onClose, children }: { title: string; where: string; onClose: () => void; children: ReactNode }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useHold(true);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, []);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="chevron-left" label="Back to the jobs" onPress={onClose} />
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} lines={2} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={2}>{where}</Txt>
          </View>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 20, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
