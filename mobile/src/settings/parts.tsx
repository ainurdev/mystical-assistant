/* What the pages here share. Notes, fields and the page itself are drawn as in ../automations. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, KeyboardAvoidingView, Modal, ScrollView, TextInput, View, type HostInstance, type TextInputProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import { Plain } from "../themeEffects/stage";

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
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

export function Field({ label, value, onChange, wrong, ...rest }: { label: string; value: string; onChange: (s: string) => void; wrong?: string | null } & Pick<TextInputProps, "keyboardType" | "maxLength" | "editable">) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6, flexGrow: 1, flexShrink: 1, minWidth: 120, maxWidth: "100%" }}>
      <Txt size={13.5} w="600" color={c.txm}>{label}</Txt>
      <TextInput {...rest} value={value} onChangeText={onChange} accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false}
        onFocus={() => setOn(true)} onBlur={() => setOn(false)} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, color: c.txb, fontSize: 16, borderWidth: 1, borderColor: wrong ? c.err : on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }, face("400", true)]} />
      {!!wrong && <Note say tone="bad">{wrong}</Note>}
    </View>
  );
}

/** A row that opens something, or only says something. `value` stands at its end, or under it in large text. */
export function Row({ title, sub, value, tone, onPress, first, lead, hint }: { title: string; sub?: string; value?: string; tone?: "care" | "bad" | "ok"; onPress?: () => void; first?: boolean; lead?: ReactNode; hint?: string }) {
  const { c, scale } = useLook(), color = tone === "care" ? c.warn : tone === "bad" ? c.err : tone === "ok" ? c.ok : c.txd, under = scale > 1.3;
  const box = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const end = !!value && <Txt size={14} w="600" color={c.txm}>{value}</Txt>;
  const inner = <>{lead}<View style={{ flex: 1, gap: 3 }}><Txt w="500" color={c.txh}>{title}</Txt>{!!sub && <Txt size={13} lead={1.4} color={color}>{sub}</Txt>}{under && end}</View>{!under && end}{onPress && <Icon name="chevron-right" size={17} />}</>;
  // In the order it stands on the screen, for who speaks what they see.
  const label = [title, sub, value].filter(Boolean).join(", ");
  return onPress ? <Tap label={label} hint={hint} onPress={onPress} style={box}>{inner}</Tap> : <View accessible accessibilityLabel={label} style={box}>{inner}</View>;
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}
export function Again({ children, onPress, show = true }: { children: string; onPress: () => void; show?: boolean }) {
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{children}</Note>{show && <Button label="Look again" onPress={onPress} />}</View>;
}

/** A page over everything: what it is about and where, its body, and a foot above the keyboard. Android's Back is `onBack`. */
export function Page({ step, title, where, first, onBack, foot, after, children }: { /** Another step starts at its top, with a screen reader on its title. */ step: string; title: string; where: string; first: boolean; onBack: () => void; foot?: ReactNode;
  /** The foot stands after the text, so it is reached through it: for a page that is only read. React Native
      gives an iPhone's keyboard no stop on plain text, so beside a foot that stays, no stop would move the page. */ after?: boolean; children: ReactNode }) {
  useHold(true);
  const { c, still, height, scale } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, [step]);
  const low = after || height < 560 || scale > 1.6;            // no room for a foot that stays: it goes last in the text
  const feet = foot && <View style={{ paddingHorizontal: low ? 0 : 16, paddingTop: 10, paddingBottom: low ? 0 : inset.bottom + 10, gap: 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: low ? "transparent" : c.panel3 }}>{foot}</View>;
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onBack} statusBarTranslucent navigationBarTranslucent>
      <Plain why="page" />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon={first ? "x" : "chevron-left"} label={first ? "Close" : "Back"} onPress={onBack} />
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} lines={2} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={2}>{where}</Txt>
          </View>
        </View>
        <ScrollView key={step} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 12, paddingBottom: 24 + (low || !foot ? inset.bottom : 0) }}>
          {children}
          {low && feet}
        </ScrollView>
        {!low && feet}
      </KeyboardAvoidingView>
    </Modal>
  );
}
