/* What the list and the terminal's page share: reading, notes, a care box, ending one. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { canRetry, markOf, sayProblem, type Terminal, type TerminalProblem, type TerminalResult, type TerminalsClient } from "../../../shared/terminals/index.ts";
import { Button, Tap, Txt, useLook } from "../sidebar";

/** lucide 1.21 (ISC licence), refresh-cw: sidebar/icons.ts doesn't have it. */
export function Again({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={label} disabled={busy} onPress={onPress} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
      <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={busy ? c.txl : c.txm} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"].map((d) => <Path key={d} d={d} />)}
      </Svg>
    </Tap>
  );
}

export interface Reading<T> { value: T | null; problem: TerminalProblem | null; loading: boolean; reload: () => void }
/** Reads once, on `reload`, and every `everyMs` while the app is in front. A read changes nothing there. What was read goes when a later one fails: old rows look live. */
export function useRead<T>(read: () => Promise<TerminalResult<T>>, everyMs = 0): Reading<T> {
  const [got, setGot] = useState<Omit<Reading<T>, "reload">>({ value: null, problem: null, loading: true });
  const latest = useRef(read), turn = useRef(0);
  useEffect(() => { latest.current = read; });
  const ask = useCallback((quiet: boolean) => {
    const mine = ++turn.current;
    if (!quiet) setGot((g) => ({ ...g, loading: true }));
    void latest.current().then((r) => { if (mine === turn.current) setGot({ value: r.ok ? r.value : null, problem: r.ok ? null : r.problem, loading: false }); });
  }, []);
  useEffect(() => {
    ask(false);
    const t = everyMs ? setInterval(() => { if (AppState.currentState === "active") ask(true); }, everyMs) : undefined;
    return () => { clearInterval(t); turn.current++; };
  }, [ask, everyMs]);
  return { ...got, reload: useCallback(() => ask(false), [ask]) };
}

export function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={say ? "alert" : undefined} accessibilityLiveRegion={say ? "polite" : "none"} style={{ paddingVertical: 4 }}>{children}</Txt>;
}
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>{children}</View>;
}
export function Trouble({ problem, desktop, onRetry }: { problem: TerminalProblem; desktop: string; onRetry: () => void }) {
  return <View style={{ gap: 8, alignItems: "flex-start" }}><Note say tone="bad">{sayProblem(problem, desktop)}</Note>{canRetry(problem) && <Button label="Look again" onPress={onRetry} />}</View>;
}
/** Something a person has to decide before going on. */
export function Care({ title, children }: { title: string; children: ReactNode }) {
  const { c, theme } = useLook();
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 6, padding: 12, borderWidth: 1, borderColor: c.warn, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt w="700" color={c.txb} accessibilityRole="header">{title}</Txt>
      {children}
    </View>
  );
}

/** The desktop says the same for one that ended and one this phone may no longer see. */
const GONE = (desktop: string) => `${desktop} has no such terminal for this phone any more. It ended, or this phone's access changed.`;

/** Ending a terminal: what it is and what runs in it now, one yes, and what came of it. The yes needs a look that worked. */
export function EndIt({ client, desktop, terminal, name, onKeep, onOver }: { client: TerminalsClient; desktop: string; terminal: Pick<Terminal, "nodeId" | "id" | "where">; name: string; onKeep: () => void; onOver: () => void }) {
  const [state, setState] = useState<"look" | "ready" | "busy" | "unsure" | "over">("look"), [now, setNow] = useState<{ title: string; where: string; attached: number } | null>(null), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const here = useRef(true), acting = useRef(false);
  const look = useCallback(async (after: boolean) => {
    const got = await client.list();
    if (!here.current) return;
    if (!got.ok) { setSaid({ text: `${sayProblem(got.problem, desktop)} ${after ? "So nobody can say yet what became of it." : "So it can't be ended yet."}`, bad: true }); return setState("unsure"); }
    const t = got.value.find((x) => x.id === terminal.id);
    setNow(t ? { title: t.title, where: t.where, attached: t.attached } : null);
    setSaid(!t ? { text: GONE(desktop), bad: false } : after ? { text: "It is still there.", bad: true } : null);
    setState(t ? "ready" : "over");
  }, [client, desktop, terminal.id]);
  useEffect(() => { here.current = true; void look(false); return () => { here.current = false; }; }, [look]);
  const end = async () => {
    if (acting.current) return;
    acting.current = true;
    setState("busy"); setSaid(null);
    const got = await client.close(terminal, { confirmed: true });
    acting.current = false;
    if (!here.current) return;
    if (got.ok) { setSaid({ text: got.value === "closed" ? `Ended on ${desktop}.` : GONE(desktop), bad: false }); return setState("over"); }
    setSaid({ text: got.problem.kind === "uncertain" ? `${desktop} didn't answer. It may or may not have ended.` : sayProblem(got.problem, desktop), bad: true });
    setState(got.problem.kind === "uncertain" ? "unsure" : "ready");
  };
  return (
    <Care title={state === "over" ? name : `End ${name}?`}>
      {state !== "over" && <Note>{`${markOf(terminal)} on ${desktop}, in ${now?.where ?? terminal.where}. ${now?.title ? `${now.title} is running in it. ` : ""}Its shell and anything it runs stop.${now && now.attached > 1 ? " Another window shows it too." : ""}`}</Note>}
      {said && <Note say tone={said.bad ? "bad" : "quiet"}>{said.text}</Note>}
      <Buttons>
        {state === "over" ? <Button primary label="OK" onPress={onOver} /> : <>
          <Button label="Keep it" disabled={state === "busy"} onPress={onKeep} />
          {state === "unsure" ? <Button primary label="Check now" onPress={() => { setState("look"); void look(true); }} />
            : <Button primary label={state === "busy" ? "Ending…" : state === "look" ? "Checking…" : "End terminal"} disabled={state !== "ready"} onPress={() => void end()} />}
        </>}
      </Buttons>
    </Care>
  );
}
