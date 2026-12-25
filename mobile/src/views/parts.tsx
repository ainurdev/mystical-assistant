/* The small pieces of the views: a note, a switch, a search field, a page over the chat.
   Colour never says anything alone: a series, a state and a change are always named as well. */
import { useState, type ReactNode } from "react";
import { TextInput, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colorOf } from "../../../shared/views/index.ts";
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
  const { c, theme, scale } = useLook(), stack = scale > LARGE && of.length > 2;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: stack ? "column" : "row", padding: 3, gap: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {of.map(([k, name]) => (
        <Tap key={k} role="radio" state={{ checked: on === k }} label={name} onPress={() => onPick(k)}
          style={{ flex: stack ? undefined : 1, minHeight: TAP, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, backgroundColor: on === k ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === k ? c.txb : c.txm} style={{ textAlign: "center" }}>{name}</Txt>
        </Tap>
      ))}
    </View>
  );
}

/** `beside`: it shares its row with a button. */
export function Search({ label, value, onChange, beside }: { label: string; value: string; onChange: (q: string) => void; beside?: boolean }) {
  const { c, theme, face, scale } = useLook();
  return (
    <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={c.txd} value={value} onChangeText={onChange} maxLength={200} autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
      style={[beside && { flexGrow: 1, flexShrink: 1, flexBasis: 160 * Math.min(scale, 1.6) }, { minHeight: TAP, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }, face("400")]} />
  );
}

/** A series' colour beside its name. */
export function Swatch({ i, dashed }: { i: number; dashed?: boolean }) {
  const { theme } = useLook(), color = colorOf(theme.light, i);
  return dashed ? <View style={{ flexDirection: "row", gap: 3 }}>{[0, 1].map((k) => <View key={k} style={{ width: 6, height: 3, backgroundColor: color }} />)}</View>
    : <View style={{ width: 11, height: 11, borderRadius: 3, backgroundColor: color }} />;
}

/** A name and its value, which drops under the name when they don't fit beside each other. */
export function Pair({ name, value, lead, strong }: { name: string; value: string; lead?: ReactNode; strong?: boolean }) {
  const { c } = useLook();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 1 }}>{lead}<Txt size={14} color={c.txm} style={{ flexShrink: 1 }}>{name}</Txt></View>
      <Txt size={14} w={strong ? "700" : "600"} color={c.txb} style={{ flexShrink: 1, fontVariant: ["tabular-nums"] }}>{value}</Txt>
    </View>
  );
}

export function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [w, set] = useState(0);
  return [w, (e) => set(Math.floor(e.nativeEvent.layout.width))];
}

/** One step of the full screen: a way back, a title, a body and what can be done. */
export function Page({ title, sub, back, icon = "chevron-left", onBack, foot, children }: { title: string; sub?: string; back: string; icon?: "chevron-left" | "x"; onBack: () => void; foot?: ReactNode; children: ReactNode }) {
  const { c } = useLook(), inset = useSafeAreaInsets();
  return (
    <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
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
  );
}
