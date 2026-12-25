/* What both pages are: a look that only reads, a yes that sends once, and what came of it. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, View } from "react-native";
import { modeOf, runsLine, saySetupProblem, type RunsOn, type SetupProblem, type SetupResult } from "../../../shared/butlerSetup/index.ts";
import { Note, Page } from "../projects/parts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import type { ButlerSetups } from "./setup";

type Step<R, O> = { k: "reading" } | { k: "look"; review: R } | { k: "sending"; review: R } | /** Shut out while the change was on its way: only how it ended is still told. */ { k: "waiting" } | { k: "stopped"; problem: SetupProblem } | { k: "after"; review: R; outcome: O };
export interface Steps<R, O> { step: Step<R, O>; look: () => void; yes: () => void }

/** After these only a person's press asks again, not coming back to the app. */
const SHUT = ["access", "refused", "not_paired", "wrong_machine", "address"];
/** `id` names what is looked at; null while the page is shut. Coming back to the app looks anew, but never over a write or its outcome. */
export function useSteps<R, O extends { state: string }>(setups: ButlerSetups, nodeId: string, id: string | null, read: () => Promise<SetupResult<R>>, send: (review: R) => Promise<SetupResult<O>>, sent: () => void): Steps<R, O> {
  const [got, set] = useState<{ id: string | null; step: Step<R, O> }>({ id: null, step: { k: "reading" } });
  const live = useRef({ read, send, sent }), turn = useRef(0), now = useRef<Step<R, O>>({ k: "reading" });
  useEffect(() => { live.current = { read, send, sent }; });
  const go = useCallback((step: Step<R, O>) => { now.current = step; set({ id, step }); }, [id]);
  const look = useCallback(() => {
    if (id === null || now.current.k === "sending" || now.current.k === "waiting") return;
    const mine = ++turn.current;
    go({ k: "reading" });
    void live.current.read().then((r) => { if (mine === turn.current) go(r.ok ? { k: "look", review: r.value } : { k: "stopped", problem: r.problem }); });
  }, [id, go]);
  const yes = useCallback(() => {
    const was = now.current;
    if (was.k !== "look") return;                            // two taps in one frame both see the same screen
    const mine = ++turn.current;
    go({ k: "sending", review: was.review });
    void live.current.send(was.review).then((r) => {
      live.current.sent();                                   // also after a problem: what the lists show may be old
      if (mine === turn.current) go(r.ok ? { k: "after", review: was.review, outcome: r.value } : { k: "stopped", problem: r.problem });
    });
  }, [go]);
  useEffect(() => {
    now.current = { k: "reading" };
    look();
    return () => { turn.current++; };
  }, [look]);
  // This phone was shut out there: what was shown goes at once, and a change that had left is waited for.
  const cut = useSyncExternalStore(setups.subscribe, () => setups.cut(nodeId)), had = useRef(cut);
  useEffect(() => {
    if (had.current === cut) return;
    had.current = cut;
    const was = now.current;
    if (id === null || !cut || (was.k === "after" && was.outcome.state === "unsure")) return;
    if (was.k === "sending" || was.k === "waiting") return go({ k: "waiting" });
    turn.current++;
    go({ k: "stopped", problem: cut.problem });
  }, [cut, id, go]);
  useEffect(() => {
    if (id === null) return;
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") { away = true; setups.suspend(); }
      if (s === "active" && away) { away = false; const was = now.current; if (was.k !== "after" && !(was.k === "stopped" && SHUT.includes(was.problem.kind))) look(); }
    });
    return () => sub.remove();
  }, [setups, id, look]);
  // Shut, it keeps what it showed while it slides away.
  return { step: id === null || got.id === id ? got.step : { k: "reading" }, look, yes };
}

export function Fact({ name, care, first, children }: { name: string; care?: boolean; first?: boolean; children: string }) {
  const { c } = useLook();
  return (
    <View accessible style={{ gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <Txt size={13} color={c.txd}>{name}</Txt><Txt lead={1.4} color={care ? c.warn : c.txh}>{children}</Txt>
    </View>
  );
}

/** Everything a yes rests on: which desktop and project, which chat, what it runs on, and what follows. */
export function Look({ desktop, project, chat, runs, notes, yes, sending, onYes, onNo }: { desktop: string; project: string; chat: string; runs: RunsOn; notes: string[]; yes: string; sending: boolean; onYes: () => void; onNo: () => void }) {
  const mode = modeOf(runs);
  return (
    <>
      <Label>What changes</Label>
      <Group>
        <Fact first name="Desktop">{desktop}</Fact>
        <Fact name="Project">{project}</Fact>
        <Fact name="Chat">{chat}</Fact>
        <Fact name="Runs on">{runsLine(runs)}</Fact>
        <Fact name="Permission mode" care={mode.care}>{mode.line}</Fact>
      </Group>
      <Label>What follows</Label>
      {notes.map((n) => <Note key={n}>{n}</Note>)}
      <Buttons>
        <Button label="Cancel" disabled={sending} onPress={onNo} />
        <Button primary label={sending ? `Asking ${desktop}…` : yes} disabled={sending} onPress={onYes} />
      </Buttons>
    </>
  );
}

export const Buttons = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 14 }}>{children}</View>;

export function Said({ children }: { children: string }) {
  const { c } = useLook();
  return <Txt size={17} w="700" lead={1.4} color={c.txb} accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ paddingTop: 16 }}>{children}</Txt>;
}

/** Why it didn't happen. Looking again is offered only where a second look can tell something new. */
export function Stopped({ problem, desktop, onAgain }: { problem: SetupProblem; desktop: string; onAgain: () => void }) {
  const again = !["access", "unavailable", "refused", "not_paired"].includes(problem.kind);
  return (
    <View style={{ gap: 8, paddingTop: 12, alignItems: "flex-start" }}>
      {problem.kind === "blocked"
        ? <><Note say tone="care">Nothing was sent. This can't be done from here now.</Note>{problem.blocks.map((b) => <Note key={b.message}>{b.message}</Note>)}</>
        : <Note say tone="bad">{saySetupProblem(problem, desktop)}</Note>}
      {again && <Button label="Look again" onPress={onAgain} />}
    </View>
  );
}

/** Android's Back and the cross close it, but not while a change is on its way: what became of it would be lost. */
export function Sheet({ open, title, on, sending, onClose, children }: { open: boolean; title: string; on: string; sending: boolean; onClose: () => void; children: ReactNode }) {
  return <Page open={open} title={title} on={on} onClose={() => { if (!sending) onClose(); }}>{children}</Page>;
}
