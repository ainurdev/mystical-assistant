/* The pieces the three pairing screens share: a field, a step list, an outcome, a fact. */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, AppState, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, Tap, Txt, useLook, type IconName } from "../sidebar";
import type { Words } from "./words";

const Inside = createContext(false);
/** For a page that scrolls already: what is in it brings no scroller of its own. */
export function InScroller({ children }: { children: ReactNode }) { return <Inside.Provider value>{children}</Inside.Provider>; }
/** The body of a sheet that scrolls by itself, clear of the bottom edge and any keyboard. */
export function Body({ children }: { children: ReactNode }) {
  const inside = useContext(Inside);
  const inset = useSafeAreaInsets();
  if (inside) return <View>{children}</View>;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
  );
}

export function Note({ children }: { children: ReactNode }) {
  const { c } = useLook();
  return <Txt size={13.5} color={c.txm} lead={1.45} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{children}</Txt>;
}

export function Steps({ steps }: { steps: string[] }) {
  const { c, scale } = useLook();
  return (
    <View style={{ gap: 7, paddingTop: 8, paddingHorizontal: 2 }}>
      {steps.map((s, i) => (
        <View key={s} accessible accessibilityLabel={`${i + 1}. ${s}`} style={{ flexDirection: "row", gap: 8 }}>
          <Txt size={13.5} w="600" color={c.txd} lead={1.45} style={{ width: 16 * scale }}>{`${i + 1}.`}</Txt>
          <Txt size={13.5} color={c.txm} lead={1.45} style={{ flex: 1 }}>{s}</Txt>
        </View>
      ))}
    </View>
  );
}

/** Buttons under what they are about; they wrap when text is large. */
export function Acts({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, paddingTop: 14 }}>{children}</View>;
}

const TONE = { err: "err", warn: "warn", ok: "ok" } as const;
const MARK: Partial<Record<keyof typeof TONE, IconName>> = { err: "x", ok: "check" };

/** How something ended. It is read out when it comes: iPhone has no live regions, so there by hand. */
export function Outcome({ tone, words, children }: { tone: keyof typeof TONE; words: Words; children?: ReactNode }) {
  const { c, theme } = useLook();
  const said = `${words.title}. ${words.body}`, mark = MARK[tone], color = c[TONE[tone]];
  useEffect(() => { if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(said); }, [said]);
  return (
    <View style={{ marginTop: 14, padding: 14, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.l, backgroundColor: c.panel3 }}>
      <View accessible accessibilityLiveRegion={tone === "err" ? "assertive" : "polite"} accessibilityLabel={said} style={{ flexDirection: "row", gap: 10 }}>
        {mark ? <View style={{ paddingTop: 1 }}><Icon name={mark} size={18} color={color} /></View> : (
          <View style={{ width: 18, height: 18, marginTop: 1, borderRadius: 9, borderWidth: 1.5, borderColor: color, alignItems: "center", justifyContent: "center" }}>
            <Txt size={11} w="700" lead={1.2} color={color} allowFontScaling={false}>!</Txt>
          </View>
        )}
        <View style={{ flex: 1, gap: 5 }}>
          <Txt w="600" color={c.txb}>{words.title}</Txt>
          <Txt size={13.5} color={c.txm} lead={1.45}>{words.body}</Txt>
        </View>
      </View>
      {!!words.steps && <Steps steps={words.steps} />}
      {children}
    </View>
  );
}

/** One thing that is so, with its name over it. */
export function Fact({ name, value, sub, first }: { name: string; value: string; sub?: string; first?: boolean }) {
  const { c } = useLook();
  return (
    <View accessible accessibilityLabel={[name, value, sub].filter(Boolean).join(". ")} style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txd}>{name}</Txt>
      <Txt w="500" color={c.txh}>{value}</Txt>
      {!!sub && <Txt size={13} color={c.txd} lead={1.4}>{sub}</Txt>}
    </View>
  );
}

/** False from the moment the app isn't in front: the system pictures it for its app switcher. */
function useInFront(): boolean {
  const [on, setOn] = useState(AppState.currentState !== "background");
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => setOn(s === "active")); return () => sub.remove(); }, []);
  return on;
}

/** Hides the screen from screenshots and the app switcher while `on`, where the app can (index.ts).
 *  It covers the app's own window. On Android a Modal is a window of its own, covered only when it is
 *  made after `ready(true)`: see terminals/TerminalPage. `ready(false)`: the phone refused. */
export type Shield = (ready?: (ok: boolean) => void) => () => void;
export function useShield(shield: Shield | undefined, on: boolean): void {
  useEffect(() => (shield && on ? shield() : undefined), [shield, on]);
}

/**
 * One line to type or paste in. The keyboard is told to learn and suggest nothing. `secret`: drawn
 * as dots until you ask, for a Cloudflare address. Every field turns to dots when the app leaves
 * the front. The app itself never reads or writes the clipboard.
 */
export function Field({ label, hint, value, onChange, wrong, secret, code, disabled, placeholder, onDone }: {
  label: string; hint?: string; value: string; onChange: (s: string) => void; wrong?: string;
  secret?: boolean; code?: boolean; disabled?: boolean; placeholder?: string; onDone?: () => void;
}) {
  const { c, face, theme } = useLook();
  const [shown, setShown] = useState(false), front = useInFront();
  if (shown && (!secret || !value)) setShown(false);           // the next address starts as dots again
  const dots = !front || (!!secret && !shown);
  return (
    <View style={{ paddingTop: 16 }}>
      <Txt size={14} w="600" color={c.txh} style={{ paddingHorizontal: 2 }}>{label}</Txt>
      {!!hint && <Txt size={13} color={c.txd} lead={1.4} style={{ paddingTop: 2, paddingHorizontal: 2 }}>{hint}</Txt>}
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 7, borderWidth: 1, borderColor: wrong ? c.err : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
        <TextInput value={value} onChangeText={onChange} editable={!disabled} secureTextEntry={dots} placeholder={placeholder} placeholderTextColor={c.txd}
          accessibilityLabel={label} accessibilityHint={wrong ?? hint} onSubmitEditing={onDone} returnKeyType={onDone ? "done" : "next"}
          autoCapitalize={code ? "characters" : "none"} autoCorrect={false} spellCheck={false} autoComplete="off" textContentType="none" importantForAutofill="no"
          selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
          style={[{ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 12, fontSize: 16, color: disabled ? c.txd : c.txb }, face("400", code), Platform.OS === "web" && ({ outlineStyle: "none" } as object)]} />
        {secret && !!value && (
          <Tap label={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`} onPress={() => setShown(!shown)} style={{ minHeight: 48, minWidth: 48, paddingHorizontal: 12, justifyContent: "center", alignItems: "center", borderRadius: theme.radius.m }}>
            <Txt size={13.5} w="600" color={c.acc}>{shown ? "Hide" : "Show"}</Txt>
          </Tap>
        )}
      </View>
      {!!wrong && <Txt size={13} color={c.err} accessibilityRole="alert" accessibilityLiveRegion="assertive" lead={1.4} style={{ paddingTop: 6, paddingHorizontal: 2 }}>{wrong}</Txt>}
    </View>
  );
}
