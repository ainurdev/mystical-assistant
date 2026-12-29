/* What the panel and the file page share: reading, a few glyphs, notes, a field, a full page. */
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, TextInput, View, type TextInputProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import Svg, { Path as Line } from "react-native-svg";
import { sayFilesProblem, type Edit, type Edits, type FilesProblem, type FilesResult } from "../../../shared/files/index.ts";
import { Button, IconButton, Tap, Txt, useLook } from "../sidebar";

/** lucide 1.21 (ISC licence), as sidebar/icons.ts: the ones it doesn't have. */
const GLYPHS = {
  file: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M10 9H8", "M16 13H8", "M16 17H8"],
  folder: ["M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"],
  again: ["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"],
} as const;
export function Glyph({ name, size = 18, color }: { name: keyof typeof GLYPHS; size?: number; color?: string }) {
  const { c } = useLook();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? c.txm} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {GLYPHS[name].map((d) => <Line key={d} d={d} />)}
    </Svg>
  );
}

export interface Reading<T> { value: T | null; problem: FilesProblem | null; loading: boolean; at: Date | null; reload: () => void }
/** Reads once for the screen's life, and on `reload`. Mount anew for something else: an answer never lands under another name. */
export function useRead<T>(read: () => Promise<FilesResult<T>>): Reading<T> {
  const [got, setGot] = useState<Omit<Reading<T>, "reload">>({ value: null, problem: null, loading: true, at: null });
  const latest = useRef(read), turn = useRef(0);
  useEffect(() => { latest.current = read; });
  const reload = useCallback(() => {
    const mine = ++turn.current;
    setGot((g) => ({ ...g, loading: true }));
    void latest.current().then((r) => { if (mine === turn.current) setGot({ value: r.ok ? r.value : null, problem: r.ok ? null : r.problem, loading: false, at: new Date() }); });
  }, []);
  useEffect(() => { reload(); return () => { turn.current++; }; }, [reload]);
  return { ...got, reload };
}
/** Draws again when an edit, or any of them, changes. */
export function useHeard(of: Pick<Edit | Edits, "subscribe"> | null): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (!of) return; bump(); return of.subscribe(bump); }, [of]);
}

export const sizeOf = (n: number): string => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1000).toFixed(1)} KB` : `${(n / 1e6).toFixed(1)} MB`);

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
}
export function Trouble({ problem, desktop, onRetry }: { problem: FilesProblem; desktop: string; onRetry: () => void }) {
  // What this phone may not do, or the desktop hasn't got, a second try won't change.
  const again = problem.kind !== "access" && problem.kind !== "unavailable" && problem.kind !== "refused";
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayFilesProblem(problem, desktop)}</Note>{again && <Button label="Look again" onPress={onRetry} />}</View>;
}

/** Text as it is: nothing corrected, capitalised or swapped for another mark. */
export const PLAIN = { autoCapitalize: "none", autoCorrect: false, autoComplete: "off", spellCheck: false, smartInsertDelete: false } as const satisfies TextInputProps;

export function SearchField({ label, hint, value, onChange, onSubmit }: { label: string; hint: string; value: string; onChange: (s: string) => void; onSubmit: () => void }) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
      <TextInput {...PLAIN} value={value} onChangeText={onChange} onSubmitEditing={onSubmit} returnKeyType="search" placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel={label}
        onFocus={() => setOn(true)} onBlur={() => setOn(false)} selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ flex: 1, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, color: c.txb, fontSize: 16 }, face("400")]} />
      {!!value && <IconButton icon="x" size={18} label="Clear the search" onPress={() => onChange("")} />}
    </View>
  );
}

export function Segments<K extends string>({ label, on, of, onPick }: { label: string; on: K; of: readonly (readonly [K, string])[]; onPick: (k: K) => void }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", padding: 3, gap: 3, borderRadius: theme.radius.m, backgroundColor: c.well }}>
      {of.map(([k, name]) => (
        <Tap key={k} role="radio" state={{ checked: on === k }} label={name} onPress={() => onPick(k)}
          style={{ flex: 1, minHeight: 48, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.s, backgroundColor: on === k ? c.sel : "transparent" }}>
          <Txt size={14} w="600" color={on === k ? c.txb : c.txm}>{name}</Txt>
        </Tap>
      ))}
    </View>
  );
}

/** A page over everything: a head that says which file this is and where, its body, and a foot that stays above the keyboard. */
export function Page({ title, where, onClose, foot, children }: { title: string; where: string; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  useHold(true);
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 16, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={16} w="700" color={c.txb} lines={2} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info} lines={3}>{where}</Txt>
          </View>
          <IconButton icon="x" label="Close the file" onPress={onClose} />
        </View>
        <View style={{ flex: 1 }}>{children}</View>
        {foot && <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: inset.bottom + 8, gap: 6, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel3 }}>{foot}</View>}
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>{children}</View>;
}
