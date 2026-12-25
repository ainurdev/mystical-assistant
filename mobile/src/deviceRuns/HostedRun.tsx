/* A teammate's device run on this desktop, in the place of a chat. It says how the run stood when the
   list was read and what to do on the desktop. No composer, no steps, no stop, and no request: the
   chat behind it holds the teammate's code, and is never opened from here. */
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  hiddenWords, hostedEffects, hostedFacts, hostedState, hostedSteps, hostedTitle, hostedWords, mayShow, sourceWords,
  type Contact, type HostedRun as Run,
} from "../../../shared/deviceRuns/index.ts";
import { Icon, Txt, useLook, type Machine } from "../sidebar";
import { Fact, Note, Section, useSeconds, useTone } from "./parts";

export interface HostedRunProps {
  /** The desktop whose list the run came from. */
  machine: Pick<Machine, "id" | "name">;
  /** `hostedEntry(machine.id, row)?.run`, from the newest list. Null: the list doesn't have it any more. */
  run: Run | null;
  contact: Contact;
  /** Whether that desktop's `running` names the chat, or null when it wasn't read. */
  busy: boolean | null;
}

export function HostedRun({ machine, run, contact, busy }: HostedRunProps) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), tone = useTone(), now = useSeconds();
  const desktop = machine.name, may = mayShow(machine.id, contact);
  const box = { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingTop: 16, paddingBottom: inset.bottom + 24, gap: 20 } as const;
  if (run && run.nodeId !== machine.id) return <ScrollView contentContainerStyle={box}><Note say tone="bad">This run is on another desktop.</Note></ScrollView>;
  if (may !== "yes") return <ScrollView testID="hosted-run-hidden" contentContainerStyle={box}><Note say>{hiddenWords(may, desktop)}</Note></ScrollView>;
  const source = sourceWords(contact, desktop, now);
  if (!run) return <ScrollView contentContainerStyle={box}><Note say>{`${desktop} doesn't list this run any more. It deletes a run's steps about 7 days after the end.`}</Note><Note tone={source.tone}>{source.text}</Note></ScrollView>;
  const state = hostedState(run, contact, busy, now), says = hostedWords(state, run, desktop), copy = run.copyOf !== null;
  return (
    <ScrollView testID="hosted-run" contentContainerStyle={box}>
      <View style={{ gap: 6 }}>
        <Txt size={17} w="700" lead={1.35} color={c.txb} accessibilityRole="header">{hostedTitle(run)}</Txt>
        <Txt testID="hosted-run-state" w="600" lead={1.4} color={tone(says.tone)} accessibilityLiveRegion="polite">{says.text}</Txt>
        <Note tone={source.tone}>{source.text}</Note>
      </View>
      <View accessible style={{ flexDirection: "row", gap: 12, padding: 14, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.l, backgroundColor: c.panel2 }}>
        <Icon name="lock" color={c.txm} />
        <Txt size={14} lead={1.4} color={c.txm} style={{ flex: 1 }}>Read only. Nobody can write in a teammate's run, and this phone can't stop it.</Txt>
      </View>
      <Section title="About it">{hostedFacts(run, desktop, now).map(([k, v]) => <Fact key={k} name={k} value={v} />)}</Section>
      {!copy && <Section title={`What it means for ${desktop}`}>{hostedEffects(desktop).map((x) => <Note key={x}>{x}</Note>)}</Section>}
      {!copy && <Section title={`On ${desktop}`}>{hostedSteps(desktop, !run.end).map((x, i) => <Note key={x}>{`${i + 1}. ${x}`}</Note>)}</Section>}
    </ScrollView>
  );
}
