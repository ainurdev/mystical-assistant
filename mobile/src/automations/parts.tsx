/* What the panel and its page share: reading, notes, fields, a choice that folds, a full page. */
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, KeyboardAvoidingView, Modal, ScrollView, TextInput, View, type HostInstance, type TextInputProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { sayProblem, type AutoProblem, type AutoResult, type Desk } from "../../../shared/automations/index.ts";
import { Button, Group, Icon, IconButton, PickRow, Tap, Txt, useLook, type Machine } from "../sidebar";

/** After these, what was read before isn't this phone's to show. */
const LOCKED: readonly string[] = ["access", "refused", "not_paired", "wrong_machine", "address"];
export interface Reading<T> { value: T | null; problem: AutoProblem | null; loading: boolean; reload: () => void; put: (v: T) => void }
/** Reads when mounted and on `reload`, keeping what it had when a later read fails, unless the desktop doesn't let this phone in any more. An answer that was overtaken is dropped. */
export function useRead<T>(read: (had: T | null) => Promise<AutoResult<T>>): Reading<T> {
  const [got, setGot] = useState<{ value: T | null; problem: AutoProblem | null; loading: boolean }>({ value: null, problem: null, loading: true });
  const latest = useRef({ read, had: got.value }), turn = useRef(0);
  useEffect(() => { latest.current = { read, had: got.value }; });
  const reload = useCallback(() => {
    const mine = ++turn.current;
    setGot((g) => ({ ...g, loading: true }));
    void latest.current.read(latest.current.had).then((r) => { if (mine === turn.current) setGot((g) => (r.ok ? { value: r.value, problem: null, loading: false } : { value: LOCKED.includes(r.problem.kind) ? null : g.value, problem: r.problem, loading: false })); });
  }, []);
  const put = useCallback((value: T) => { turn.current++; setGot({ value, problem: null, loading: false }); }, []);
  useEffect(() => { reload(); return () => { turn.current++; }; }, [reload]);
  return { ...got, reload, put };
}
/** Draws again whenever the desk changes. */
export function useDesk(desk: Desk): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { bump(); return desk.subscribe(bump); }, [desk]);
}

/** Two desktops can share a name. The start of the id tells them apart, as the review does. */
export const machineWords = (m: Machine): string => `${m.name} (${m.id.slice(0, 6)})`;

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
}
export function Trouble({ problem, desktop, onRetry }: { problem: AutoProblem; desktop: string; onRetry: () => void }) {
  // What this phone may not do, or the desktop hasn't got, a second try won't change.
  const again = !["access", "unavailable", "refused", "not_paired"].includes(problem.kind);
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayProblem(problem, desktop)}</Note>{again && <Button label="Look again" onPress={onRetry} />}</View>;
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

const PLAIN = { autoCapitalize: "none", autoCorrect: false, autoComplete: "off", spellCheck: false, smartInsertDelete: false } as const satisfies TextInputProps;
export function Field({ label, hint, value, onChange, plain, tall, wrong, ...rest }: { label: string; hint?: string; value: string; onChange: (s: string) => void; /** A path, a time, a command: nothing corrected. */ plain?: boolean; tall?: boolean; wrong?: string | null } & Pick<TextInputProps, "keyboardType" | "maxLength">) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6, flexGrow: 1 }}>
      <Txt size={13.5} w="600" color={c.txm}>{label}</Txt>
      <TextInput {...(plain ? PLAIN : null)} {...rest} value={value} onChangeText={onChange} multiline={tall} placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel={label}
        onFocus={() => setOn(true)} onBlur={() => setOn(false)} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"} textAlignVertical={tall ? "top" : "center"}
        style={[{ minHeight: tall ? 112 : 48, minWidth: 96, paddingHorizontal: 12, paddingVertical: 10, color: c.txb, fontSize: 16, borderWidth: 1, borderColor: wrong ? c.err : on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }, face("400", plain)]} />
      {!!wrong && <Note say tone="bad">{wrong}</Note>}
    </View>
  );
}

export function Segments<K extends string>({ label, on, of, onPick }: { label: string; on: K; of: readonly (readonly [K, string])[]; onPick: (k: K) => void }) {
  const { c, theme, scale, width } = useLook(), stack = scale > 1.4 && of.length > 2 && width < 480;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: stack ? "column" : "row", padding: 3, gap: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {of.map(([k, name]) => (
        <Tap key={k} role="radio" state={{ checked: on === k }} label={name} onPress={() => onPick(k)}
          style={{ flexGrow: 1, flexBasis: stack ? "auto" : 0, minHeight: 48, paddingHorizontal: 6, paddingVertical: 6, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, backgroundColor: on === k ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === k ? c.txb : c.txm} style={{ textAlign: "center" }}>{name}</Txt>
        </Tap>
      ))}
    </View>
  );
}

export interface Option<K> { key: K; label: string; sub?: string }
/** One of several. It shows the pick, and the rest when pressed, so a long form stays short. */
export function Choice<K extends string>({ label, on, of, wrong, onPick }: { label: string; on: K; of: readonly Option<K>[]; wrong?: string | null; onPick: (k: K) => void }) {
  const { c } = useLook(), [open, setOpen] = useState(false), now = of.find((o) => o.key === on);
  return (
    <View style={{ gap: 6 }}>
      <Txt size={13.5} w="600" color={c.txm}>{label}</Txt>
      <Group radio={open} label={label}>
        {open ? of.map((o, i) => <PickRow key={o.key} first={!i} label={o.label} sub={o.sub} on={o.key === on} onPress={() => { onPick(o.key); setOpen(false); }} />)
          : (
            <Tap label={`${label}: ${now?.label ?? (on || "nothing picked")}`} hint="Shows the other choices" state={{ expanded: false }} onPress={() => setOpen(true)} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8 }}>
              <View style={{ flex: 1, gap: 2 }}><Txt w="500" color={now ? c.txh : c.txd}>{now?.label ?? (on || "Pick one")}</Txt>{!!now?.sub && <Txt size={13} lead={1.4} color={c.txd}>{now.sub}</Txt>}</View>
              <Icon name="chevron-down" size={18} />
            </Tap>
          )}
      </Group>
      {!!wrong && <Note say tone="bad">{wrong}</Note>}
    </View>
  );
}

export function Row({ title, sub, tone, onPress, first, trail }: { title: string; sub: string; tone?: "care" | "bad" | "ok"; onPress?: () => void; first?: boolean; trail?: ReactNode }) {
  const { c } = useLook(), color = tone === "care" ? c.warn : tone === "bad" ? c.err : tone === "ok" ? c.ok : c.txd;
  const box = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const inner = <><View style={{ flex: 1, gap: 3 }}><Txt w="500" color={c.txh} lines={3}>{title}</Txt><Txt size={13} lead={1.4} color={color}>{sub}</Txt></View>{trail}{onPress && <Icon name="chevron-right" size={17} />}</>;
  return onPress ? <Tap label={`${title}, ${sub}`} onPress={onPress} style={box}>{inner}</Tap> : <View accessible style={box}>{inner}</View>;
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}
/** For what can't be undone: the words and the line in the theme's red. */
export function Danger({ label, onPress }: { label: string; onPress: () => void }) {
  const { c, theme } = useLook();
  return <Tap label={label} onPress={onPress} style={{ minHeight: 48, flexGrow: 1, flexShrink: 1, paddingHorizontal: 16, paddingVertical: 8, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.err, borderRadius: theme.radius.m }}><Txt w="600" color={c.err} style={{ textAlign: "center" }}>{label}</Txt></Tap>;
}

/** A page over everything: what it is about and on which desktop, its body, and a foot above the keyboard. Android's Back is `onBack`. */
export function Page({ step, title, where, first, onBack, foot, children }: { /** Another step starts at its top, with a screen reader on its title. */ step: string; title: string; where: string; first: boolean; onBack: () => void; foot?: ReactNode; children: ReactNode }) {
  useHold(true);
  const { c, still, height, scale } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 350);
    return () => clearTimeout(t);
  }, [step]);
  const low = height < 560 || scale > 1.6;            // no room for a foot that stays: it goes last in the text
  const feet = foot && <View style={{ paddingHorizontal: low ? 0 : 16, paddingTop: 10, paddingBottom: low ? 0 : inset.bottom + 10, gap: 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: low ? "transparent" : c.panel3 }}>{foot}</View>;
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onBack} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, padding: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon={first ? "x" : "chevron-left"} label={first ? "Close" : "Back"} onPress={onBack} />
          <View style={{ flex: 1, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Txt ref={head} size={16} w="700" color={c.txb} lines={2} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={2}>{where}</Txt>
          </View>
        </View>
        <ScrollView key={step} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 16, paddingBottom: 24 + (low || !foot ? inset.bottom : 0) }}>
          {children}
          {low && feet}
        </ScrollView>
        {!low && feet}
      </KeyboardAvoidingView>
    </Modal>
  );
}
