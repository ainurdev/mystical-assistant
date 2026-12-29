/* The small pieces of the docs: a note, a fact, a field, steps to follow, a page over the panel. */
import type { ReactNode } from "react";
import { KeyboardAvoidingView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IconButton, Tap, Txt, useLook } from "../sidebar";

/** From here on text is large enough that things stand under each other. */
export const LARGE = 1.3;
export const TAP = 48;

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "care" | "bad"; say?: boolean }) {
  const { c } = useLook();
  return (
    <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined}
      accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>
  );
}
export function Fact({ name, value, mono }: { name: string; value: string; mono?: boolean }) {
  const { c } = useLook();
  return <View accessible style={{ gap: 2 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt size={mono ? 13.5 : 15.5} w={mono ? "400" : "600"} mono={mono} lead={1.4} color={c.txb}>{value}</Txt></View>;
}
/** Somebody's words, set off from the app's own. */
export function Quote({ children, lines }: { children: string; lines?: number }) {
  const { c } = useLook();
  return <View style={{ borderLeftWidth: 2, borderLeftColor: c.acc, paddingLeft: 11 }}><Txt size={14.5} lead={1.45} color={c.txm} lines={lines}>{children}</Txt></View>;
}
export function Field({ label, value, onChange, most, focus, line }: { label: string; value: string; onChange: (s: string) => void; most: number; focus?: boolean; line?: boolean }) {
  const { c, theme, face } = useLook();
  return (
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={c.txd} value={value} onChangeText={onChange} maxLength={most} multiline={!line} autoFocus={focus} textAlignVertical={line ? "center" : "top"}
      autoCapitalize={line ? "none" : "sentences"} autoCorrect={!line} returnKeyType={line ? "search" : undefined}
      style={[{ minHeight: line ? TAP : 128, padding: 12, fontSize: 16, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }, line ? null : { lineHeight: 23 }, face("400")]} />
  );
}
export function Steps({ of }: { of: string[] }) {
  const { c } = useLook();
  return <View style={{ gap: 6 }}>{of.map((s, i) => <Txt key={s} size={15} lead={1.4} color={c.tx}>{`${i + 1}. ${s}`}</Txt>)}</View>;
}
/** Choices that wrap instead of scrolling out of sight. */
export function Chips<K extends string>({ label, on, of, onPick }: { label: string; on: K; of: readonly { id: K; label: string; count?: number }[]; onPick: (k: K) => void }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {of.map((x) => (
        <Tap key={x.id} role="radio" state={{ checked: on === x.id }} label={x.count === undefined ? x.label : `${x.label}, ${x.count}`} onPress={() => onPick(x.id)}
          style={{ flexDirection: "row", gap: 6, minHeight: TAP, paddingHorizontal: 13, paddingVertical: 8, alignItems: "center", borderRadius: theme.radius.m, borderWidth: 1, borderColor: on === x.id ? c.acc : c.line2, backgroundColor: on === x.id ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === x.id ? c.txb : c.txm}>{x.label}</Txt>{x.count !== undefined && <Txt mono size={12.5} color={c.txm}>{String(x.count)}</Txt>}
        </Tap>
      ))}
    </View>
  );
}
/** One step of the full screen: a way back, a title, a body and what can be done. */
export function Page({ title, sub, back, icon = "chevron-left", onBack, foot, children }: { title: string; sub?: string; back: string; icon?: "chevron-left" | "x"; onBack: () => void; foot?: ReactNode; children: ReactNode }) {
  const { c } = useLook(), inset = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas }}>
      <View style={{ flex: 1, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 4, paddingRight: 14, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon={icon} label={back} onPress={onBack} />
          <View style={{ flex: 1 }}>
            <Txt size={16.5} w="700" color={c.txb} lines={2} accessibilityRole="header" accessibilityLabel={title}>{title}</Txt>
            {!!sub && <Txt size={12.5} color={c.txm} lines={2} accessibilityLabel={sub}>{sub}</Txt>}
          </View>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
        <View style={{ paddingHorizontal: 14, paddingTop: foot ? 8 : 0, paddingBottom: inset.bottom + (foot ? 8 : 0), flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, borderTopWidth: foot ? 1 : 0, borderTopColor: c.line, backgroundColor: c.panel3 }}>{foot}</View>
      </View>
    </KeyboardAvoidingView>
  );
}
