/* What the app shows of Rivendell on a desktop: its jobs, in a sheet that is opened from Plugins. Nothing of it is
   drawn, or read, unless that desktop lets this phone see it now (rivendell.ts). */
import { useSyncExternalStore } from "react";
import { View } from "react-native";
import { Go } from "../chatManagement";
import { RivendellJobs } from "../rivendellJobs";
import { Button, Group, Label, Txt, useLook, type Machine } from "../sidebar";
import type { Gate, Rivendell } from "./rivendell.ts";

function Closed({ id, gate, onAgain }: { id: string; gate: Exclude<Gate, { state: "open" }>; onAgain: () => void }) {
  const { c } = useLook();
  return (
    <View style={{ padding: 16, gap: 12, alignItems: "flex-start" }}>
      <Txt testID={id} color={c.txm} lead={1.45} accessibilityLiveRegion="polite">{gate.why}</Txt>
      {gate.state === "ask" && <Button label="Show it again" onPress={onAgain} />}
    </View>
  );
}

/** Above the chats under Plugins. Opening one is what asks that desktop. */
export function JobsWays({ of, onOpen }: { of: readonly Machine[]; onOpen: (id: string) => void }) {
  return (
    <View>
      <Label>Rivendell</Label>
      <Group>{of.map((m, i) => <Go key={m.id} first={!i} icon="puzzle" label={`Jobs on ${m.name}`} sub="What waits, what runs and how it ended" onPress={() => onOpen(m.id)} />)}</Group>
    </View>
  );
}

export function JobsSheet({ machine, rivendell: { jobs }, onOpenChat }: { machine: Machine; rivendell: Rivendell; onOpenChat: (chatId: string, nodeId: string) => void }) {
  useSyncExternalStore(jobs.subscribe, jobs.version);
  const gate = jobs.gate(machine.name, machine.id);
  if (gate.state !== "open") return <Closed id="jobs-closed" gate={gate} onAgain={() => { jobs.enter(machine.id); }} />;
  return <RivendellJobs client={jobs.on(machine.id)} machine={machine} onOpenChat={onOpenChat} />;
}
