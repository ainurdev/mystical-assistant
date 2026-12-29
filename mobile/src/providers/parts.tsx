/* What the pages here share. The page, notes and rows are drawn as in ../settings. */
import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Modal, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";

export type Tone = "ok" | "care" | "bad" | "quiet";
export function useTone(): (t: Tone) => string {
  const { c } = useLook();
  return (t) => (t === "ok" ? c.ok : t === "care" ? c.warn : t === "bad" ? c.err : c.txm);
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
/** A row that opens something, or only says something. `value` stands at its end, or under it in large text. */
export function Row({ title, sub, value, tone = "quiet", onPress, first, hint }: { title: string; sub?: string; value?: string; tone?: Tone; onPress?: () => void; first?: boolean; hint?: string }) {
  const { c, scale } = useLook(), of = useTone(), under = scale > 1.3;
  const box = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const end = !!value && <Txt size={14} w="600" color={of(tone)} style={under ? undefined : { maxWidth: "45%", textAlign: "right" }}>{value}</Txt>;
  const inner = <><View style={{ flex: 1, gap: 3 }}><Txt w="500" color={c.txh}>{title}</Txt>{!!sub && <Txt size={13} lead={1.4} color={c.txm}>{sub}</Txt>}{under && end}</View>{!under && end}{onPress && <Icon name="chevron-right" size={17} />}</>;
  // In the order it stands on the screen, for who speaks what they see.
  const label = [title, sub, value].filter(Boolean).join(", ");
  return onPress ? <Tap label={label} hint={hint} onPress={onPress} style={box}>{inner}</Tap> : <View accessible accessibilityLabel={label} style={box}>{inner}</View>;
}
export function Fact({ name, children, first, strong }: { name: string; children: string; first?: boolean; strong?: boolean }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={`${name}: ${children}`} style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txm}>{name}</Txt><Txt w={strong ? "700" : "500"} lead={1.4} color={strong ? c.txb : c.txh}>{children}</Txt>
    </View>
  );
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}
export function Again({ children, onPress, show = true }: { children: string; onPress: () => void; show?: boolean }) {
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{children}</Note>{show && <Button label="Look again" onPress={onPress} />}</View>;
}

/** A page over everything: what it is about and where, its body, and a foot. Android's Back is `onBack`. */
export function Page({ step, title, where, first, onBack, foot, children }: { /** Another step starts at its top, with a screen reader on its title. */ step: string; title: string; where: string; first: boolean; onBack: () => void;
  /** It stands after the text, so it is reached through it, on a hardware keyboard too. */ foot?: ReactNode; children: ReactNode }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useHold(true);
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
