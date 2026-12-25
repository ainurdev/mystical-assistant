/* What the row and the page share. The page, notes and rows are drawn as in ../providers. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import type { Tone } from "../../../shared/limitRecovery/index.ts";
import { Icon, IconButton, Tap, Txt, useLook } from "../sidebar";

export function useTone(): (t: Tone) => string {
  const { c } = useLook();
  return (t) => (t === "ok" ? c.ok : t === "care" ? c.warn : t === "bad" ? c.err : c.txm);
}
/** For the times on screen only: nothing is asked when it ticks. */
export function useNow(): number {
  const [now, set] = useState(Date.now);
  useEffect(() => { const i = setInterval(() => set(Date.now()), 30_000); return () => clearInterval(i); }, []);
  return now;
}
/** The time, with the day where that isn't today. */
export function clock(ms: number): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? time : `${two(d.getDate())}-${two(d.getMonth() + 1)} ${time}`;
}

export function Note({ children, tone = "quiet", say }: { children: string; tone?: Tone; say?: boolean }) {
  const of = useTone();
  return <Txt size={14} lead={1.45} color={of(tone)} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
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
export function Row({ title, sub, onPress, first }: { title: string; sub: string; onPress: () => void; first?: boolean }) {
  const { c } = useLook();
  return (
    <Tap label={`${title}, ${sub}`} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 3 }}><Txt w="500" color={c.txh}>{title}</Txt><Txt size={13} lead={1.4} color={c.txm}>{sub}</Txt></View>
      <Icon name="chevron-right" size={17} />
    </Tap>
  );
}
export function Fact({ name, children, first, strong }: { name?: string; children: string; first?: boolean; strong?: boolean }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={name ? `${name}: ${children}` : children} style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {name && <Txt size={13} color={c.txm}>{name}</Txt>}<Txt w={strong ? "700" : "400"} lead={1.45} color={strong ? c.txb : c.txh}>{children}</Txt>
    </View>
  );
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

/** A page over everything: what it is about and where, its body, and a foot. Android's Back is `onBack`. */
export function Page({ step, title, where, first, onBack, foot, children }: { /** Another step starts at its top, with a screen reader on its title. */ step: string; title: string; where: string; first: boolean; onBack: () => void;
  /** It stands after the text, so it is reached through it, on a hardware keyboard too. */ foot?: ReactNode; children: ReactNode }) {
  useHold(true);
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, [step]);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onBack} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon={first ? "x" : "chevron-left"} label={first ? "Close" : "Back"} onPress={onBack} />
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} lines={2} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={2}>{where}</Txt>
          </View>
        </View>
        <ScrollView key={step} style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 12, paddingBottom: 24 + inset.bottom }}>
          {children}
          {foot && <View style={{ paddingTop: 12, gap: 8, borderTopWidth: 1, borderTopColor: c.line }}>{foot}</View>}
        </ScrollView>
      </View>
    </Modal>
  );
}
