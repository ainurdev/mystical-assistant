/* Where a chat's lessons are, for the shell's detail slot. The lessons stay on the desktop: shared/lessons/shelf.ts says why.

   It asks a desktop for nothing by itself: not when it appears, by the clock, or when the app comes back. One press asks which
   project this is and whether lessons are on. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NOT_ASKED, projectName, sayLessonsProblem, stepsThere, whyAway, whyThere, type LessonsBook, type LessonsDesk } from "../../../shared/lessons/index.ts";
import type { Level } from "../../../shared/node/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Note } from "./parts";

export interface LessonsProps {
  /** One for the app. */
  book: LessonsBook;
  /** The app's own record of the desktop. `state: "removed"` and any `trouble` end the visit; silence has neither. */
  machine: { id: string; name: string; state?: string; trouble?: string };
  chatId: string;
  /** This phone's level there, as last heard. Null: not known. */
  level: Level | null;
}

export function Lessons({ book, machine, chatId, level }: LessonsProps) {
  const why = whyAway(machine, level), may = why === null, [desk, setDesk] = useState<LessonsDesk | null>(null);
  useEffect(() => {
    if (!may) return;
    const d = book.open(machine.id, chatId);
    setDesk(d);
    return () => { d.close(); setDesk(null); };
  }, [book, machine.id, chatId, may]);
  useEffect(() => {
    // Leaving ends the visit. Coming back starts nothing.
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") book.suspend(); });
    return () => sub.remove();
  }, [book]);
  // Its desk closes for good: what is pressed or answered late finds nothing, also once the trouble is over.
  if (why !== null) return <View style={{ padding: 16 }}><Note say>{why}</Note></View>;
  return desk ? <Panel key={`${machine.id}/${chatId}`} desk={desk} name={machine.name} /> : null;
}

function Panel({ desk, name }: { desk: LessonsDesk; name: string }) {
  const { c, theme } = useLook(), inset = useSafeAreaInsets(), { place, looking, problem } = useSyncExternalStore(desk.subscribe, desk.get);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 720, alignSelf: "center", gap: 13, padding: 16, paddingBottom: inset.bottom + 24 }}>
      {looking ? <Note say>{`Asking ${name} which project this is…`}</Note> : !place && (
        <>
          {problem ? <Note say tone="bad">{sayLessonsProblem(problem, name)}</Note> : <Note>{NOT_ASKED}</Note>}
          <Button label="See where its lessons are" primary onPress={() => void desk.find()} />
        </>
      )}
      {place && (
        <View style={{ gap: 11, padding: 13, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>
          <View accessible style={{ gap: 3 }}>
            <Txt size={13} color={c.info}>{`On ${name}`}</Txt>
            <Txt size={16} w="600" color={c.txb}>{place.project ? projectName(place.project) : "No project"}</Txt>
          </View>
          {stepsThere(place).map((t) => <Txt key={t} size={15} lead={1.5} color={c.tx}>{t}</Txt>)}
          <Note>{whyThere(name)}</Note>
          <Button label="Put this away" onPress={desk.putAway} />
        </View>
      )}
    </ScrollView>
  );
}
