/* What the project screens share: reading a list, one act at a time, a field, a full-screen page. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { sayProjectProblem, type ProjectProblem, type ProjectResult } from "../../../shared/projects/index.ts";
import { Button, IconButton, Txt, useLook } from "../sidebar";

export interface Reading<T> { value: T | null; problem: ProjectProblem | null; loading: boolean; reload: () => Promise<void> }

/** Reads when `id` changes. An answer for an earlier id, or an earlier reload, is dropped. Null: don't read. */
export function useRead<T>(id: string | null, read: () => Promise<ProjectResult<T>>): Reading<T> {
  const [got, setGot] = useState<{ id: string | null; value: T | null; problem: ProjectProblem | null; loading: boolean }>({ id: null, value: null, problem: null, loading: true });
  const latest = useRef(read), turn = useRef(0);
  useEffect(() => { latest.current = read; });
  const reload = useCallback(async () => {
    if (id === null) return;
    const mine = ++turn.current;
    setGot((g) => (g.id === id ? { ...g, loading: true } : { id, value: null, problem: null, loading: true }));
    const r = await latest.current();
    if (mine === turn.current) setGot(r.ok ? { id, value: r.value, problem: null, loading: false } : { id, value: null, problem: r.problem, loading: false });
  }, [id]);
  useEffect(() => { void reload(); return () => { turn.current++; }; }, [reload]);
  return got.id === id ? { ...got, reload } : { value: null, problem: null, loading: id !== null, reload };
}

/** One write at a time, for one tap: a second tap in the same frame does nothing. `then` is skipped once the screen is gone. */
export function useAct(): { busy: boolean; run: <T>(act: () => Promise<T>, then: (value: T) => void) => void } {
  const [busy, setBusy] = useState(false), on = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return { busy, run: (act, then) => {
    if (on.current) return;
    on.current = true; setBusy(true);
    void act().then((v) => { if (here.current) then(v); }).finally(() => { on.current = false; if (here.current) setBusy(false); });
  } };
}

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "assertive" : "none"} style={{ paddingVertical: 4, paddingHorizontal: 2 }}>{children}</Txt>;
}

export function Trouble({ problem, desktop, onRetry }: { problem: ProjectProblem; desktop: string; onRetry?: () => void }) {
  // What this phone may not do, or the desktop hasn't got, a second try won't change.
  const again = onRetry && problem.kind !== "access" && problem.kind !== "unavailable" && problem.kind !== "refused";
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayProjectProblem(problem, desktop)}</Note>{again && <Button label="Look again" onPress={onRetry} />}</View>;
}

export function Path({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt mono size={12.5} lead={1.45} color={c.txm} selectable>{children}</Txt>;
}

export function Field({ label, value, onChange, hint, code, disabled }: { label: string; value: string; onChange: (s: string) => void; hint?: string; code?: boolean; disabled?: boolean }) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6, paddingTop: 14 }}>
      <Txt size={13} w="600" color={c.txm}>{label}</Txt>
      <TextInput value={value} onChangeText={onChange} placeholder={hint} placeholderTextColor={c.txd} accessibilityLabel={label} editable={!disabled}
        autoCapitalize={code ? "none" : "sentences"} autoCorrect={!code} spellCheck={!code} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
        selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16 }, face("400", code)]} />
    </View>
  );
}

/** What is about to change, on which desktop, and the two ways on. */
export function Confirm({ title, children, yes, no, busy, onYes, onNo }: { title: string; children: ReactNode; yes: string; no: string; busy: boolean; onYes: () => void; onNo: () => void }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 8, padding: 14, marginTop: 10, borderWidth: 1, borderColor: c.warn, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
      {children}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
        <Button label={no} disabled={busy} onPress={onNo} />
        <Button primary label={busy ? "Asking the desktop…" : yes} disabled={busy} onPress={onYes} />
      </View>
    </View>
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
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flex: 1 }}
          contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
