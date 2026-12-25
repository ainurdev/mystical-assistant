/* Whether a chat drives its desktop now, as that desktop says, and where a person can stop it. It shows
   no screen and sends no Stop (shared/computerStatus/look.ts says why).

   It asks once when it opens, when the chat's turn or this phone's access changes, and on coming back to
   the front, and else on a press: no polling. The age counts up on screen, so an old answer can't pass for
   a new one.

   `ComputerStatusPanel` stands in the shell's detail slot, whose frame names the desktop and has the way
   back. `ComputerStatusSheet` is the same over a chat, with a header of its own. */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHold } from "../chatLinks/holds";
import {
  age, cantLook, EMPTY, explain, facts, headline, isOld, OLD_MS, sayProblem, stopWays, targetKey, TURN_STOP, wasThen, WHY_NO_STOP,
  type ComputerLooks, type ComputerTarget, type Sighting,
} from "../../../shared/computerStatus/index.ts";
import { Button, IconButton, Txt, useLook } from "../sidebar";

export interface ComputerStatusProps {
  /** One for the app. */
  looks: ComputerLooks;
  target: ComputerTarget;
  /** The desktop's name with what sets it apart from another of the same name, as the app shows it. */
  desktop: string;
  /** The chat's title. */
  chat: string;
  /** Said in place of its name where a person has to find it at the desktop. */
  spot?: string;
}

export function ComputerStatusPanel({ looks, target, desktop, chat, spot }: ComputerStatusProps) {
  const inset = useSafeAreaInsets(), key = targetKey(target), held = useSyncExternalStore(looks.subscribe, looks.get);
  // `key` holds all of `target`, which is a new object on every render.
  useEffect(() => { looks.aim(target); if (AppState.currentState === "active") void looks.look(); }, [looks, key]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") void looks.look(); else looks.leave(); });
    return () => { sub.remove(); looks.aim(null); };
  }, [looks]);

  // Between turning to another chat and `aim`, what is held is still the one before.
  const is = looks.about(target) ? held : EMPTY, off = cantLook(target), problem = off ?? is.problem;
  const ways = is.now || (problem && !off && problem.kind !== "missing") ? stopWays(is, desktop, chat, spot) : [];
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", gap: 18, paddingHorizontal: 16, paddingTop: 16, paddingBottom: inset.bottom + 24 }}>
      <View accessibilityLiveRegion="polite" style={{ gap: 10 }}>
        {problem ? <Say tone={off ? "care" : "bad"}>{sayProblem(problem, desktop)}</Say>
          : is.now ? <Now is={is.now} desktop={desktop} /> : <Say>{`Asking ${desktop}…`}</Say>}
        {problem && is.before && <Say tone="care">{wasThen(is.before, desktop, new Date(is.before.at).toLocaleTimeString())}</Say>}
      </View>
      {is.now && <Age key={is.now.at} at={is.now.at} />}
      {!off && <Button disabled={is.looking} label={is.looking ? `Asking ${desktop}…` : "Check again"} onPress={() => { looks.aim(target); void looks.look(); }} />}
      {is.now && <Part title="What this is about">{facts(is.now.seen, desktop, chat).map(([name, value]) => <Fact key={name} name={name} value={value} />)}</Part>}
      {ways.length > 0 && (
        <Part title={!is.now ? "If a chat is driving it" : is.now.seen.now === "free" ? "Take its access away" : "Stop it at the desktop"}>
          {ways.map((w) => <Way key={w.how} how={w.how} ends={w.ends} />)}
          <Say>{WHY_NO_STOP}</Say>
          {is.now?.seen.now === "driving" && <Say>{TURN_STOP}</Say>}
        </Part>
      )}
    </ScrollView>
  );
}

/** Over a chat. Android's back closes it. */
export function ComputerStatusSheet({ onClose, ...rest }: ComputerStatusProps & { onClose: () => void }) {
  useHold(true);
  const { c, still } = useLook(), inset = useSafeAreaInsets();
  return (
    <Modal visible animationType={still ? "none" : "slide"} onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.canvas, paddingTop: inset.top, paddingLeft: inset.left, paddingRight: inset.right }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 56, paddingLeft: 4, paddingRight: 14, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: c.line }}>
          <IconButton icon="x" label="Close" onPress={onClose} />
          <View style={{ flex: 1 }}>
            <Txt size={16.5} w="700" color={c.txb} accessibilityRole="header">Computer use</Txt>
            <Txt size={12.5} color={c.txm} lines={2}>{`${rest.desktop}, ${rest.chat}`}</Txt>
          </View>
        </View>
        <ComputerStatusPanel {...rest} />
      </View>
    </Modal>
  );
}

function Now({ is: { seen }, desktop }: { is: Sighting; desktop: string }) {
  const { c } = useLook(), busy = seen.now === "driving" || seen.now === "other";
  return (
    <>
      <Txt size={17} w="700" lead={1.35} color={busy ? c.warn : c.txb} accessibilityRole="header">{headline(seen, desktop)}</Txt>
      {explain(seen).map((s) => <Say key={s}>{s}</Say>)}
    </>
  );
}

/** One per answer (its key), so `now` never starts before it. Outside the live region: a screen reader isn't told of every tick. */
function Age({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), OLD_MS / 2);
    return () => clearInterval(t);
  }, []);
  return <Say tone={isOld(at, now) ? "care" : undefined}>{age(at, now)}</Say>;
}

function Way({ how, ends }: { how: string; ends: string }) {
  const { c, theme } = useLook();
  return (
    <View accessible accessibilityLabel={`${how} ${ends}`} style={{ gap: 4, paddingHorizontal: 14, paddingVertical: 11, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt size={15} lead={1.4} color={c.txb}>{how}</Txt>
      <Txt size={13.5} lead={1.4} color={c.txm}>{ends}</Txt>
    </View>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  const { c } = useLook();
  return <View accessible accessibilityLabel={`${name}: ${value}`} style={{ gap: 2 }}><Txt size={13} color={c.txm}>{name}</Txt><Txt size={15} lead={1.4} color={c.txb}>{value}</Txt></View>;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useLook();
  return <View style={{ gap: 10, paddingTop: 16, borderTopWidth: 1, borderTopColor: c.line }}><Txt size={15} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>{children}</View>;
}

function Say({ children, tone }: { children: string; tone?: "care" | "bad" }) {
  const { c } = useLook();
  return <Txt size={14.5} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : c.txm} accessibilityRole={tone === "bad" ? "alert" : undefined}>{children}</Txt>;
}
