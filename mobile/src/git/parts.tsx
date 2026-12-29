/* What the Git screens share: reading, one act at a time, rows, a diff, the yes before a write. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { diffLines, plural, sayGitProblem, type GitProblem, type GitResult, type Said } from "../../../shared/git/index.ts";
import { fade } from "../../../shared/themes";
import { Button, Icon, IconButton, Tap, Txt, useLook, type IconName } from "../sidebar";

export interface Reading<T> { value: T | null; problem: GitProblem | null; loading: boolean; /** When it was read, ms. */ at: number; reload: () => Promise<void> }

/** Reads when `id` changes. An answer for an earlier id, or an earlier reload, is dropped. Null: don't read. */
export function useRead<T>(id: string | null, read: () => Promise<GitResult<T>>): Reading<T> {
  const none = { value: null, problem: null, at: 0 };
  const [got, setGot] = useState<{ id: string | null; value: T | null; problem: GitProblem | null; loading: boolean; at: number }>({ ...none, id: null, loading: true });
  const latest = useRef(read), turn = useRef(0);
  useEffect(() => { latest.current = read; });
  const reload = useCallback(async () => {
    if (id === null) return;
    const mine = ++turn.current;
    setGot((g) => (g.id === id ? { ...g, loading: true } : { ...none, id, loading: true }));
    const r = await latest.current();
    if (mine === turn.current) setGot({ id, loading: false, at: Date.now(), value: r.ok ? r.value : null, problem: r.ok ? null : r.problem });
  }, [id]);
  useEffect(() => { void reload(); return () => { turn.current++; }; }, [reload]);
  return got.id === id ? { ...got, reload } : { ...none, loading: id !== null, reload };
}

/** One request at a time, for one tap: a second tap in the same frame does nothing. `then` is skipped once the screen is gone. */
export function useAct(): { busy: boolean; run: <T>(act: () => Promise<T>, then: (value: T) => void) => void } {
  const [busy, setBusy] = useState(false), on = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return { busy, run: (act, then) => {
    if (on.current) return;
    on.current = true; setBusy(true);
    void act().then((v) => { on.current = false; if (here.current) { setBusy(false); then(v); } }, () => { on.current = false; if (here.current) setBusy(false); });
  } };
}

export type Tone = "quiet" | "bad" | "care" | "ok";
export const useTone = (t: Tone): string => { const { c } = useLook(); return { quiet: c.txm, bad: c.err, care: c.warn, ok: c.ok }[t]; };

export function Note({ children, tone = "quiet", say }: { children: string; tone?: Tone; say?: boolean }) {
  const color = useTone(tone);
  return <Txt size={14} lead={1.45} color={color} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "assertive" : "none"} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>{children}</Txt>;
}

export function Trouble({ problem, desktop, onRetry }: { problem: GitProblem; desktop: string; onRetry?: () => void }) {
  // What this phone may not do, or the desktop hasn't got, a second try won't change.
  const again = onRetry && !["access", "unavailable", "refused", "off"].includes(problem.kind);
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayGitProblem(problem, desktop)}</Note>{again && <Button label="Look again" onPress={onRetry} />}</View>;
}

export function Path({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt mono size={12.5} lead={1.45} color={c.txm} selectable>{children}</Txt>;
}
export const Acts = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 6 }}>{children}</View>;

/** A row in a Group. With `open` it folds out what is inside it. It is said as it is read; `also` is said after that, never instead,
    or somebody who presses by voice can't name what they see. */
export function Row({ icon, title, sub, end, tone, first, open, also, mono, disabled, onPress, children }: {
  icon?: IconName; title: string; sub?: string; end?: string; tone?: Tone; first?: boolean; open?: boolean; also?: string; mono?: boolean; disabled?: boolean; onPress?: () => void; children?: ReactNode;
}) {
  const { c, scale } = useLook(), endColor = useTone(tone ?? "quiet"), tall = scale > 1.3;
  const inside = (
    <>
      {icon && <Icon name={icon} size={18} color={tone && !end ? endColor : undefined} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" size={mono ? 13.5 : 15} mono={mono} color={disabled ? c.txd : c.txh}>{title}</Txt>
        {!!sub && <Txt size={13} color={c.txd}>{sub}</Txt>}
        {tall && !!end && <Txt size={13} color={endColor}>{end}</Txt>}
      </View>
      {!tall && !!end && <Txt size={13} color={endColor}>{end}</Txt>}
      {onPress && <Icon name={open ? "chevron-down" : "chevron-right"} size={18} />}
    </>
  );
  const style = { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8 } as const, label = [title, sub, end, also].filter(Boolean).join(", ");
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {onPress ? <Tap label={label} state={open === undefined ? undefined : { expanded: open }} disabled={disabled} onPress={onPress} style={style}>{inside}</Tap>
        : <View accessible accessibilityLabel={label} style={style}>{inside}</View>}
      {open && <View style={{ gap: 4, paddingHorizontal: 12, paddingBottom: 12 }}>{children}</View>}
    </View>
  );
}

const STEP = 200;
/** A patch, wrapped to the screen. Said in words too, so colour isn't the only sign. */
export function Diff({ text, empty }: { text: string; empty: string }) {
  const { c, theme } = useLook(), [shown, setShown] = useState(STEP), lines = diffLines(text);
  if (!lines.length) return <Note>{empty}</Note>;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.s, overflow: "hidden", backgroundColor: c.canvas, paddingVertical: 4 }}>
        {lines.slice(0, shown).map((l, i) => (
          <Txt key={i} mono size={12} lead={1.5} color={l.kind === "add" || l.kind === "del" ? c.txh : l.kind === "same" ? c.tx : c.txd}
            accessibilityLabel={l.kind === "add" ? `Added: ${l.text.slice(1)}` : l.kind === "del" ? `Removed: ${l.text.slice(1)}` : l.text}
            style={{ paddingHorizontal: 8, backgroundColor: l.kind === "add" ? fade(c.ok, 0.16) : l.kind === "del" ? fade(c.err, 0.16) : "transparent" }}>{l.text || " "}</Txt>
        ))}
      </View>
      {lines.length > shown && <Acts><Button label={`Show ${Math.min(STEP * 2, lines.length - shown)} more of ${plural(lines.length - shown, "line")}`} onPress={() => setShown(shown + STEP * 2)} /></Acts>}
    </View>
  );
}

export function Field({ label, value, onChange, hint, many, disabled, max }: { label: string; value: string; onChange: (s: string) => void; hint?: string; many?: boolean; disabled?: boolean; max?: number }) {
  const { c, theme, face, scale } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6, paddingTop: 12 }}>
      <Txt size={13} w="600" color={c.txm}>{label}</Txt>
      <TextInput value={value} onChangeText={onChange} placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel={label} editable={!disabled} multiline={many} maxLength={max}
        onFocus={() => setOn(true)} onBlur={() => setOn(false)} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ minHeight: many ? Math.round(84 * scale) : 48, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16, textAlignVertical: many ? "top" : "center" }, face("400")]} />
    </View>
  );
}

/** What is about to happen, where, and the two ways on. Leaving it any other way is a no. */
export function Confirm({ said, onYes, onNo }: { said: Said | null; onYes: () => void; onNo: () => void }) {
  const { c, theme, still } = useLook(), inset = useSafeAreaInsets();
  const up = !!said;
  useHold(up);
  return (
    <Modal visible={up} transparent animationType={still ? "none" : "fade"} onRequestClose={onNo} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable accessible={false} importantForAccessibility="no" onPress={onNo} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.scrim }} />
        {said && (
          <View accessibilityViewIsModal style={{ maxHeight: "88%", width: "100%", maxWidth: 640, alignSelf: "center", backgroundColor: c.panel, borderTopLeftRadius: theme.radius.l, borderTopRightRadius: theme.radius.l, borderWidth: 1, borderColor: c.line2 }}>
            <ScrollView contentContainerStyle={{ gap: 8, padding: 18, paddingLeft: 18 + inset.left, paddingRight: 18 + inset.right, paddingBottom: inset.bottom + 18 }}>
              <Txt size={18} w="700" color={c.txb} accessibilityRole="header">{said.title}</Txt>
              {said.lines.map((l) => <Note key={l}>{l}</Note>)}
              {said.cares.map((l) => <Note key={l} tone="care">{l}</Note>)}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 8 }}>
                <Button grow label="Cancel" onPress={onNo} />
                <Button grow primary label={said.yes} onPress={onYes} />
              </View>
            </ScrollView>
          </View>
        )}
      </View>
    </Modal>
  );
}

/** A page over everything, with its own scroll and room for the keyboard. */
export function Page({ open, title, on, onClose, children }: { open: boolean; title: string; on: string; onClose: () => void; children: ReactNode }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  useHold(open);
  return (
    <Modal visible={open} animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 18, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={17} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info}>{on}</Txt>
          </View>
          <IconButton icon="x" label="Close" onPress={onClose} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 12, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const two = (n: number) => String(n).padStart(2, "0"), MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A moment in the phone's own time: "14:05" today, else "24 Dec, 14:05". */
export function when(ms: number): string {
  const d = new Date(ms), now = new Date(), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? time : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? "" : ` ${d.getFullYear()}`}, ${time}`;
}
