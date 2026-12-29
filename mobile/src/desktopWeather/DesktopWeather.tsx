/* The weather at the place a desktop has saved, in that desktop's own sheet. It asks on a tap and at no other
   time, because the desktop may then ask a service on the internet: the words above the button say so. It has
   no scroller and no window of its own, so the sheet's Back is its Back. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, View } from "react-native";
import { age, before, closed, EMPTY, isOld, lines, none, problemWords, spoken, undated, type DesktopWeathers, type WeatherProblem } from "../../../shared/desktopWeather/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Acts, Fact, Note, Outcome } from "../pairing/bits";
import { linkWords } from "../pairing/words";
import { Button, Group, Label, Txt, useLook } from "../sidebar";

export interface DesktopWeatherProps {
  /** One for the app. */
  weathers: DesktopWeathers;
  nodeId: string;
  /** The desktop's name as the lists have it, so two of one name are told apart the same way. */
  desktop: string;
  /** This phone's access there, as last heard. Null: not heard. Below full access nothing is asked, kept or shown. */
  level: Level | null;
  /** It took this phone off its list. */
  removed?: boolean;
}

export function DesktopWeather({ weathers, nodeId, desktop, level, removed }: DesktopWeatherProps) {
  const held = useSyncExternalStore(weathers.subscribe, weathers.get), shut = closed(level, desktop), out = !!removed || shut !== null;
  useEffect(() => { weathers.aim(nodeId); return weathers.leave; }, [weathers, nodeId]);
  useEffect(() => { if (out) weathers.forget(nodeId); }, [weathers, nodeId, out]);
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => { if (s === "background") weathers.leave(); }); return () => sub.remove(); }, [weathers]);
  if (removed) return null;
  const title = <Label>{`Weather for ${desktop}'s place`}</Label>;
  if (shut) return <View>{title}<Note>{shut}</Note></View>;

  // Between turning to another desktop and `aim`, what is held is still the one before.
  const is = held.nodeId === nodeId ? held : EMPTY, reading = is.last?.reading;
  async function ask() {
    weathers.aim(nodeId);
    if (!(await weathers.ask())) return;
    const got = weathers.get(), now = got.nodeId === nodeId ? got.last?.reading : undefined;
    // An Outcome is read out by itself.
    if (now?.kind === "weather") AccessibilityInfo.announceForAccessibility(spoken(now, desktop));
  }
  return (
    <View>
      {title}
      {is.problem && <Outcome tone="warn" words={problemWords(is.problem, desktop) ?? linkWords(connection(is.problem), desktop, undefined)} />}
      {is.problem && reading && <Note>{`Before that, ${desktop} said:`}</Note>}
      {reading?.kind === "none" && <Outcome tone="warn" words={none(reading, desktop)} />}
      {reading?.kind === "weather" && <View style={{ paddingTop: is.problem ? 10 : 0 }}><Group>{lines(reading, desktop).map((l, i) => <Fact key={l.name} first={!i} {...l} />)}</Group></View>}
      {is.last && <Age key={is.last.at} at={is.last.at} desktop={desktop} />}
      {reading?.kind === "weather" && <Note>{undated(desktop)}</Note>}
      <Note>{before(desktop)}</Note>
      <Acts><Button label={is.asking ? `Asking ${desktop}…` : is.last || is.problem ? "Check weather again" : "Check weather"} disabled={is.asking} onPress={() => void ask()} /></Acts>
    </View>
  );
}

/** What problemWords leaves is trouble with the connection, which is one of the shared client's own kinds. */
const connection = (p: WeatherProblem) => (p.kind === "unreadable" ? { kind: "desktop" as const, message: "" } : p);

/** One per reading (its key), so `now` never starts before it. Its timer only counts the age up: it asks nothing, and a screen reader isn't told. */
function Age({ at, desktop }: { at: number; desktop: string }) {
  const { c } = useLook(), [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return <Txt size={13.5} lead={1.45} color={isOld(at, now) ? c.warn : c.txm} style={{ paddingTop: 8, paddingHorizontal: 2 }}>{age(at, now, desktop)}</Txt>;
}
