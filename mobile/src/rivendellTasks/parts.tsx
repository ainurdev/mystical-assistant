/* The small pieces of the Rivendell tasks: a note, a fact, somebody's words, steps to follow, a page over the panel. */
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, IconButton, Txt, useLook } from "../sidebar";

export const TAP = 48;

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "care" | "bad"; say?: boolean }) {
  const { c } = useLook();
  return (
    <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined}
      accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>
  );
}
/** `copy`: it can be selected. An address is text here, never a link. */
export function Fact({ name, value, mono, copy }: { name: string; value: string; mono?: boolean; copy?: boolean }) {
  const { c } = useLook();
  return <View accessible={!copy} style={{ gap: 2 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt selectable={copy} size={mono ? 13.5 : 15.5} w={mono ? "400" : "600"} mono={mono} lead={1.4} color={c.txb}>{value}</Txt></View>;
}
/** Somebody's words, set off from the app's own. */
export function Quote({ children }: { children: string }) {
  const { c } = useLook();
  return <View style={{ borderLeftWidth: 2, borderLeftColor: c.acc, paddingLeft: 11 }}><Txt selectable size={14.5} lead={1.45} color={c.tx}>{children}</Txt></View>;
}
export function Steps({ of }: { of: string[] }) {
  const { c } = useLook();
  return <View style={{ gap: 6 }}>{of.map((s, i) => <Txt key={s} size={15} lead={1.4} color={c.tx}>{`${i + 1}. ${s}`}</Txt>)}</View>;
}
export function Head({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt size={13.5} w="700" color={c.txm} accessibilityRole="header">{children}</Txt>;
}
/** A press that makes the desktop fetch something, always under the words that say what. They stay together in the
 *  scrolled text, so at any text size a person comes past them to the button. */
export function Told({ says, label, busy, disabled, primary, onPress }: { says: string[]; label: string; busy?: string; disabled: boolean; primary?: boolean; onPress: () => void }) {
  return <View style={{ gap: 9 }}>{says.map((s) => <Note key={s} tone="care">{s}</Note>)}<Button label={busy ?? label} primary={primary} disabled={disabled} onPress={onPress} /></View>;
}
/** One step of the full screen: a way back, a title and a body. What can be done stands in the body, after what it is about. */
export function Page({ title, sub, back, onBack, children }: { title: string; sub?: string; back: string; onBack: () => void; children: ReactNode }) {
  const { c } = useLook(), inset = useSafeAreaInsets();
  return (
    <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 4, paddingRight: 14, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
        <IconButton icon="chevron-left" label={back} onPress={onBack} />
        <View style={{ flex: 1 }}>
          <Txt size={16.5} w="700" color={c.txb} lines={2} accessibilityRole="header" accessibilityLabel={title}>{title}</Txt>
          {!!sub && <Txt size={12.5} color={c.txm} lines={2} accessibilityLabel={sub}>{sub}</Txt>}
        </View>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", padding: 16, paddingBottom: inset.bottom + 24, gap: 15 }}>{children}</ScrollView>
    </View>
  );
}
