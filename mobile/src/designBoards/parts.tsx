/* The small pieces of the boards: a note, a switch, a field, steps to follow, a page over the chat. */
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

export function Segments<K extends string>({ label, on, of, onPick }: { label: string; on: K; of: readonly (readonly [K, string])[]; onPick: (k: K) => void }) {
  const { c, theme, scale } = useLook(), stack = scale > LARGE;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: stack ? "column" : "row", padding: 3, gap: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {of.map(([k, name]) => (
        <Tap key={k} role="radio" state={{ checked: on === k }} label={`${label}: ${name}`} onPress={() => onPick(k)}
          style={{ flex: stack ? undefined : 1, minHeight: TAP, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, backgroundColor: on === k ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === k ? c.txb : c.txm} style={{ textAlign: "center" }}>{name}</Txt>
        </Tap>
      ))}
    </View>
  );
}

export function Field({ label, value, onChange, most, focus }: { label: string; value: string; onChange: (s: string) => void; most: number; focus?: boolean }) {
  const { c, theme, face } = useLook();
  return (
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={c.txd} value={value} onChangeText={onChange} maxLength={most} multiline autoFocus={focus} textAlignVertical="top"
      style={[{ minHeight: 112, padding: 12, fontSize: 16, lineHeight: 23, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }, face("400")]} />
  );
}

export function Fact({ name, value }: { name: string; value: string }) {
  const { c } = useLook();
  return <View accessible style={{ gap: 2 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt size={16} w="600" lead={1.35} color={c.txb}>{value}</Txt></View>;
}

/** What to do at the desktop, in order. */
export function Steps({ of }: { of: string[] }) {
  const { c } = useLook();
  return <View style={{ gap: 6 }}>{of.map((s, i) => <Txt key={s} size={15} lead={1.4} color={c.tx}>{`${i + 1}. ${s}`}</Txt>)}</View>;
}

/** One step of the full screen: a way back, a title, a body and what can be done. */
export function Page({ title, sub, back, icon = "chevron-left", onBack, foot, children }: { title: string; sub?: string; back: string; icon?: "chevron-left" | "x"; onBack: () => void; foot?: ReactNode; children: ReactNode }) {
  const { c } = useLook(), inset = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas }}>
      <View accessibilityViewIsModal style={{ flex: 1, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 4, paddingRight: 14, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon={icon} label={back} onPress={onBack} />
          <View style={{ flex: 1 }}>
            <Txt size={16.5} w="700" color={c.txb} lines={2} accessibilityRole="header" accessibilityLabel={title}>{title}</Txt>
            {!!sub && <Txt size={12.5} color={c.txm} lines={2}>{sub}</Txt>}
          </View>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
        <View style={{ paddingHorizontal: 14, paddingTop: foot ? 8 : 0, paddingBottom: inset.bottom + (foot ? 8 : 0), flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, borderTopWidth: foot ? 1 : 0, borderTopColor: c.line, backgroundColor: c.panel3 }}>{foot}</View>
      </View>
    </KeyboardAvoidingView>
  );
}
