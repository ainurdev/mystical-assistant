/* What these screens share: the page they are on, a row that leads on, a fact, and one read. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, KeyboardAvoidingView, Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import { sayManageProblem, type Block, type ManageProblem, type ManageResult } from "../../../shared/chatManagement/index.ts";
import { Note } from "../projects/parts";
import { Button, Icon, IconButton, Tap, Txt, useLook, type IconName } from "../sidebar";
import type { Management } from "./manage";

export interface Asked<T> { value: T | null; problem: ManageProblem | null; loading: boolean; again: () => void }

/** Reads for `id`, and when told to. An answer for an earlier id or an earlier try is dropped. */
export function useAsked<T>(id: string, read: () => Promise<ManageResult<T>>): Asked<T> {
  const [got, setGot] = useState<{ id: string; value: T | null; problem: ManageProblem | null; loading: boolean }>({ id, value: null, problem: null, loading: true });
  const latest = useRef(read), turn = useRef(0);
  useEffect(() => { latest.current = read; });
  const again = useCallback(() => {
    const mine = ++turn.current;
    setGot((g) => (g.id === id ? { ...g, loading: true } : { id, value: null, problem: null, loading: true }));
    void latest.current().then((r) => {
      if (mine === turn.current) setGot(r.ok ? { id, value: r.value, problem: null, loading: false } : { id, value: null, problem: r.problem, loading: false });
    });
  }, [id]);
  useEffect(() => { again(); return () => { turn.current++; }; }, [again]);
  return got.id === id ? { ...got, again } : { value: null, problem: null, loading: true, again };
}

/** Wraps what a page hands on, such as "open that chat": once the page is gone, a press kept from it does nothing. */
export function useHere(): <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => void {
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return (f) => (...a) => { if (here.current) f(...a); };
}

/** Leaving the app makes every open review stale, here and in the manager. `back` runs on the return. */
export function useAway(manage: Management, left: () => void, back: () => void): void {
  const act = useRef({ left, back });
  useEffect(() => { act.current = { left, back }; });
  useEffect(() => {
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") { away = true; manage.suspend(); act.current.left(); }
      if (s === "active" && away) { away = false; act.current.back(); }
    });
    return () => sub.remove();
  }, [manage]);
}

/** A page over everything. Android's Back goes one step back, the cross closes it. Neither does while a
 *  change is on its way: what became of it would be lost. `scroll` false for a list with its own. */
export function Page({ open, title, on, busy, scroll = true, top, onBack, onClose, children }: {
  open: boolean; title: string; on: string; busy?: boolean; scroll?: boolean;
  /** Back at the top when this changes. */
  top?: string;
  /** Left out: there is no step to go back to. */
  onBack?: () => void; onClose: () => void; children: ReactNode;
}) {
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  const held = (f: () => void) => () => { if (!busy) f(); };
  useHold(open);
  return (
    <Modal visible={open} animationType={still ? "none" : "slide"} onRequestClose={held(onBack ?? onClose)} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: onBack ? 4 : 18, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: c.line }}>
          {onBack && <IconButton icon="chevron-left" label="Back" onPress={held(onBack)} />}
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Txt size={17} w="700" color={c.txb} accessibilityRole="header" accessibilityLiveRegion="polite">{title}</Txt>
            <Txt size={13} color={c.info}>{on}</Txt>
          </View>
          <IconButton icon="x" label="Close" onPress={held(onClose)} />
        </View>
        {scroll ? (
          <ScrollView key={top} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ flex: 1 }}
            contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24 }}>{children}</ScrollView>
        ) : children}
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A row that opens the next step. */
export function Go({ label, sub, spoken, icon, first, disabled, onPress }: { label: string; sub?: string; spoken?: string; icon?: IconName; first?: boolean; disabled?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={spoken ?? (sub ? `${label}, ${sub}` : label)} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      {icon && <Icon name={icon} size={19} color={disabled ? c.txd : c.txm} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt w="500" color={disabled ? c.txd : c.txh}>{label}</Txt>
        {!!sub && <Txt size={13} lead={1.4} color={c.txd}>{sub}</Txt>}
      </View>
      <Icon name="chevron-right" size={18} color={c.txd} />
    </Tap>
  );
}

export function Fact({ name, first, children }: { name: string; first?: boolean; children: string }) {
  const { c } = useLook();
  return (
    <View accessible style={{ gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txd}>{name}</Txt><Txt color={c.txh}>{children}</Txt>
    </View>
  );
}

/** Why it didn't happen. Looking again is offered only where a second look can tell something new. */
export function Trouble({ problem, desktop, onAgain }: { problem: ManageProblem; desktop: string; onAgain?: () => void }) {
  const lines: Block[] | null = problem.kind === "blocked" ? problem.blocks : null;
  const again = onAgain && !["access", "unavailable", "refused", "not_paired"].includes(problem.kind);
  return (
    <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
      {lines ? <Note say tone="care">This chat stays as it is. Nothing was sent.</Note> : <Note say tone="bad">{sayManageProblem(problem as Exclude<ManageProblem, { kind: "blocked" }>, desktop)}</Note>}
      {lines?.map((b) => <Note key={b.message}>{b.message}</Note>)}
      {again && <Button label="Look again" onPress={onAgain} />}
    </View>
  );
}
