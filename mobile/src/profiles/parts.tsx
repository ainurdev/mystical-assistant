/* What the two profile pages share. Nothing here has a fixed height or cuts a line off: at the
   largest text a row grows and the page scrolls. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, ScrollView, TextInput, View, type HostInstance, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import type { Asked, Line, Told } from "../../../shared/profiles/index.ts";
import { Button, Icon, IconButton, Tap, Txt, useLook } from "../sidebar";
import { focusOn } from "../sidebar/parts";

/** One act at a time: a second tap in the same frame does nothing. `then` is skipped once the page is gone. */
export function useAct(): { busy: boolean; run: <T>(act: () => Promise<T>, then: (value: T) => void) => void } {
  const [busy, setBusy] = useState(false), on = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return { busy, run: (act, then) => {
    if (on.current) return;
    on.current = true; setBusy(true);
    void act().then((v) => { if (here.current) then(v); }).finally(() => { on.current = false; if (here.current) setBusy(false); });
  } };
}

/** A page over everything. `step` names what it shows: a new one starts at its top, with the screen reader on its title. */
export function Page({ open, title, on, step, onBack, onClose, children }: {
  open: boolean; title: string; on: string; step: string; onBack?: () => void; onClose: () => void; children: ReactNode;
}) {
  const { c, still } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null), was = useRef(step), body = useRef<ScrollViewInstance>(null);
  // Moved, not made again: a form under its own review keeps what was filled in.
  useEffect(() => { if (was.current !== step) { was.current = step; body.current?.scrollTo({ y: 0, animated: false }); focusOn(head); } }, [step]);
  useHold(open);
  return (
    <Modal visible={open} animationType={still ? "none" : "slide"} onRequestClose={onBack ?? onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={["portrait", "landscape"]}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: onBack ? 2 : 18, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {onBack && <IconButton icon="chevron-left" label="Back" onPress={onBack} />}
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt ref={head} size={17} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
            <Txt size={13} color={c.info}>{on}</Txt>
          </View>
          <IconButton icon="x" label="Close" onPress={onClose} />
        </View>
        <ScrollView ref={body} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flex: 1 }}
          contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 8, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Note({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={c.txm} style={{ paddingVertical: 6, paddingHorizontal: 2 }}>{children}</Txt>;
}

/** A warning has a mark and says so aloud, so it isn't a colour alone. */
function Said({ line }: { line: Line }) {
  const { c, theme } = useLook(), care = line.tone === "warn";
  return (
    <View accessible accessibilityLabel={care ? `Careful: ${line.text}` : line.text}
      style={{ flexDirection: "row", gap: 10, paddingVertical: care ? 10 : 4, paddingHorizontal: care ? 12 : 2, borderRadius: theme.radius.m, borderWidth: care ? 1 : 0, borderColor: c.warn, backgroundColor: care ? c.panel : "transparent" }}>
      {care && <Txt w="700" lead={1.45} color={c.warn}>!</Txt>}
      <Txt size={15} lead={1.45} color={care ? c.txb : c.tx} style={{ flex: 1 }}>{line.text}</Txt>
    </View>
  );
}

/** What became of the last change. */
export function Outcome({ told, action }: { told: Told; action?: ReactNode }) {
  const { c, theme } = useLook(), ok = told.tone === "ok";
  return (
    <View style={{ gap: 8, marginTop: 8, padding: 14, borderWidth: 1, borderColor: ok ? c.ok : c.warn, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <View accessible accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ flexDirection: "row", gap: 10 }}>
        {ok ? <Icon name="check" size={18} color={c.ok} /> : <Txt w="700" color={c.warn}>!</Txt>}
        <View style={{ flex: 1, gap: 4 }}>
          <Txt w="700" color={c.txb}>{told.title}</Txt>
          {!!told.body && <Txt size={14} lead={1.45} color={c.txm}>{told.body}</Txt>}
        </View>
      </View>
      {action}
    </View>
  );
}

/** Everything the change does, then the ways on. Where there is something to be careful about, staying is the plain way out. */
export function Ask({ asked, more, busy, onYes, onMore, onNo }: { asked: Asked; more?: string | null; busy: boolean; onYes: () => void; onMore?: () => void; onNo: () => void }) {
  return (
    <View style={{ gap: 8, paddingTop: 4 }}>
      {asked.lines.map((l) => <Said key={l.text} line={l} />)}
      <View style={{ gap: 8, paddingTop: 8 }}>
        <Button primary={!asked.care} label={busy ? "Asking the desktop…" : asked.yes} disabled={busy} onPress={onYes} />
        {!!more && onMore && <Button label={more} disabled={busy} onPress={onMore} />}
        <Button primary={asked.care} label={asked.no} disabled={busy} onPress={onNo} />
      </View>
    </View>
  );
}

/** A row that opens something. */
export function LinkRow({ label, sub, mark, first, disabled, open, onPress }: { label: string; sub?: string; mark?: string; first?: boolean; disabled?: boolean; /** It unfolds in place. */ open?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={[label, sub, mark].filter(Boolean).join(", ")} state={open === undefined ? undefined : { expanded: open }} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" color={disabled ? c.txd : c.txh}>{label}</Txt>
        {!!sub && <Txt size={13} lead={1.4} color={c.txd}>{sub}</Txt>}
        {!!mark && <Txt size={13} w="600" color={c.acc}>{mark}</Txt>}
      </View>
      {!disabled && <Icon name={open === undefined ? "chevron-right" : "chevron-down"} size={18} color={c.txd} />}
    </Tap>
  );
}

export function Field({ label, value, onChange, error }: { label: string; value: string; onChange: (s: string) => void; error?: string | null }) {
  const { c, theme, face } = useLook(), [on, setOn] = useState(false);
  return (
    <View style={{ gap: 6, paddingTop: 14 }}>
      <Txt size={13} w="600" color={c.txm}>{label}</Txt>
      <TextInput value={value} onChangeText={onChange} accessibilityLabel={label} accessibilityHint={error ?? undefined} autoCorrect={false} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
        selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: error ? c.warn : on ? c.acc : c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16 }, face("400")]} />
      {!!error && <Txt size={13} color={c.warn}>{error}</Txt>}
    </View>
  );
}
