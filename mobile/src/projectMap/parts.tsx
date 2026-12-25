/* What the panel and its pages share. */
import { useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { Icon, IconButton, Tap, Txt, useLook } from "../sidebar";

export const COLUMN = { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16 } as const;

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>;
}

/** One line of a list. Its second line and its mark are in what a screen reader says. */
export function Row({ name, sub, mono, first, icon = "chevron-right", state, disabled, onPress }: {
  name: string; sub?: string; mono?: boolean; first?: boolean; icon?: "chevron-right" | "check" | null; state?: { checked: boolean }; disabled?: boolean; onPress?: () => void;
}) {
  const { c } = useLook();
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}><Txt mono={mono} size={mono ? 14 : 15} w="500" color={disabled ? c.txd : c.txh}>{name}</Txt>{!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}</View>
      {icon && <View style={{ width: 18 }}>{(icon !== "check" || state?.checked) && <Icon name={icon} size={18} color={icon === "check" ? c.acc : c.txd} />}</View>}
    </>
  );
  const style = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const label = sub ? `${name}, ${sub}` : name;
  return onPress ? <Tap label={label} role={state ? "radio" : "button"} state={state} disabled={disabled} onPress={onPress} style={style}>{body}</Tap> : <View accessible accessibilityLabel={label} style={style}>{body}</View>;
}

export function Field({ label, hint, value, onChange, onSubmit }: { label: string; hint: string; value: string; onChange: (s: string) => void; onSubmit?: () => void }) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
      <TextInput value={value} onChangeText={onChange} onSubmitEditing={onSubmit} returnKeyType="search" placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel={label}
        autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
        selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ flex: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, color: c.txb, fontSize: 16 }, face("400")]} />
      {!!value && <IconButton icon="x" size={18} label="Clear" onPress={() => onChange("")} />}
    </View>
  );
}

export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

/** A page over everything. Android's Back and the arrow go one page back, the cross leaves the map. */
export function Page({ title, where, onBack, onClose, children }: { title: string; where: string; onBack: () => void; onClose: () => void; children: ReactNode }) {
  useHold(true);
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onBack} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="chevron-left" label="Back" onPress={onBack} />
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={16} w="700" color={c.txb} lines={3} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={2}>{where}</Txt>
          </View>
          <IconButton icon="x" label="Close the map" onPress={onClose} />
        </View>
        <View style={{ flex: 1 }}>{children}</View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
