/* How busy a desktop is, in that desktop's own sheet. It asks on a tap and at no other time: opening the
   sheet sends nothing, and there is no polling. The age counts up on screen, so an old reading can't pass
   for a new one. It has no scroller: the sheet's body has it. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, View } from "react-native";
import { age, EMPTY, isOld, lines, OLD_MS, problemWords, spoken, unsupported, type DesktopLoads, type LoadProblem } from "../../../shared/desktopLoad/index.ts";
import { Acts, Fact, Note, Outcome } from "../pairing/bits";
import { linkWords } from "../pairing/words";
import { Button, Group, Label, Txt, useLook } from "../sidebar";

export interface DesktopLoadProps {
  /** One for the app. */
  loads: DesktopLoads;
  nodeId: string;
  /** The desktop's name as the lists have it, so two of one name are told apart the same way. */
  desktop: string;
  /** It took this phone off its list. Then nothing of it is kept or shown here. */
  removed?: boolean;
}

export function DesktopLoad({ loads, nodeId, desktop, removed }: DesktopLoadProps) {
  const held = useSyncExternalStore(loads.subscribe, loads.get);
  useEffect(() => { loads.aim(nodeId); return loads.leave; }, [loads, nodeId]);
  useEffect(() => { if (removed) loads.forget(nodeId); }, [loads, nodeId, removed]);
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s === "background") loads.leave(); }); return () => sub.remove(); }, [loads]);
  if (removed) return null;

  // Between turning to another desktop and `aim`, what is held is still the one before.
  const is = held.nodeId === nodeId ? held : EMPTY, reading = is.last?.reading;
  async function ask() {
    loads.aim(nodeId);
    if (!(await loads.ask())) return;
    const got = loads.get(), now = got.nodeId === nodeId ? got.last?.reading : undefined;
    // An Outcome is read out by itself.
    if (now?.kind === "measured") AccessibilityInfo.announceForAccessibility(spoken(now, desktop));
  }
  return (
    <View>
      <Label>{`Load on ${desktop}`}</Label>
      {is.problem && <Outcome tone="warn" words={problemWords(is.problem, desktop) ?? linkWords(connection(is.problem), desktop, undefined)} />}
      {is.problem && reading && <Note>{`Before that, ${desktop} said:`}</Note>}
      {reading?.kind === "unsupported" && <Outcome tone="warn" words={unsupported(desktop)} />}
      {reading?.kind === "measured" && <View style={{ paddingTop: is.problem ? 10 : 0 }}><Group>{lines(reading, desktop).map((l, i) => <Fact key={l.name} first={!i} {...l} />)}</Group></View>}
      {is.last ? <Age key={is.last.at} at={is.last.at} /> : !is.problem && <Note>{`Not checked yet. ${desktop} is asked only when you press the button.`}</Note>}
      <Acts><Button label={is.asking ? `Asking ${desktop}…` : is.last || is.problem ? "Check load again" : "Check load"} disabled={is.asking} onPress={() => void ask()} /></Acts>
    </View>
  );
}

/** What problemWords leaves is trouble with the connection, which is one of the shared client's own kinds. */
const connection = (p: LoadProblem) => (p.kind === "unreadable" ? { kind: "desktop" as const, message: "" } : p);

/** One per reading (its key), so `now` never starts before it. A screen reader isn't told of every tick. */
function Age({ at }: { at: number }) {
  const { c } = useLook(), [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), OLD_MS / 3); return () => clearInterval(t); }, []);
  return <Txt size={13.5} lead={1.45} color={isOld(at, now) ? c.warn : c.txm} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{age(at, now)}</Txt>;
}
