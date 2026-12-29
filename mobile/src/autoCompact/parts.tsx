/* What the automatic compaction page is made of. Drawn as in ../projects and #117. */
import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { IconButton, Txt, useLook } from "../sidebar";

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
}
/** What a person has to see before going on. */
export function Cares({ of }: { of: readonly string[] }) {
  const { c, theme } = useLook();
  return !of.length ? null : (
    <View style={{ gap: 8, padding: 12, borderWidth: 1, borderColor: c.warn, borderRadius: theme.radius.m }}>
      {of.map((x) => <Txt key={x} size={14.5} lead={1.45} color={c.warn}>{x}</Txt>)}
    </View>
  );
}
/** One name and what it is. Read as one by a screen reader. */
export function Fact({ name, value, strong, first }: { name: string; value: string; strong?: boolean; first?: boolean }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={`${name}: ${value}`} style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txd}>{name}</Txt><Txt w={strong ? "700" : "500"} lead={1.4} color={strong ? c.txb : c.txh}>{value}</Txt>
    </View>
  );
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>{children}</View>;
}

/** A page over everything. `step`: another one starts at its top, with a screen reader on its title. Android's Back is `onBack`; without it Back waits. */
export function Page({ step, title, where, first, onBack, children }: { step: string; title: string; where: string; first: boolean; onBack?: () => void; children: ReactNode }) {
  useHold(true);
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, [step]);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={() => onBack?.()} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {onBack ? <IconButton icon={first ? "x" : "chevron-left"} label={first ? "Close" : "Back"} onPress={onBack} /> : <View style={{ width: 48, height: 48 }} />}
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info}>{where}</Txt>
          </View>
        </View>
        <ScrollView key={step} style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 12, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}
