/* What the app shows of Rivendell on a desktop: its jobs, in a sheet that is opened from Plugins, and the tasks of a
   chat's project, in a tab beside it. Nothing of it is drawn, or read, unless that desktop lets this phone see it now (rivendell.ts). */
import { useMemo, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { PhoneControls } from "../controls";
import { Go } from "../chatManagement";
import { RivendellJobs } from "../rivendellJobs";
import { RivendellTasks } from "../rivendellTasks";
import { useChatSession } from "../sessions";
import { Button, Group, Label, Txt, useLook, type ChatContext, type Machine } from "../sidebar";
import { agreedInto, draftInto } from "./docs";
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

/** `on`: nothing covers it. A visit ends when it is covered, and nothing is asked until the next press. */
export function TasksTab({ on, at, rivendell: { tasks }, controls, here, onDrafted, onOpenChat }: {
  on: boolean; at: ChatContext; rivendell: Rivendell; controls: PhoneControls;
  /** This very chat and tab are still in front, at this moment. */
  here: () => boolean;
  onDrafted: () => void; onOpenChat: (chatId: string, nodeId: string) => void;
}) {
  const { c } = useLook(), { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id), { session } = open;
  useSyncExternalStore(tasks.subscribe, tasks.version);
  const draft = useMemo(() => (session ? agreedInto(draftInto(session, () => controls.trays.of(nodeId, id).get()), { still: () => here() && tasks.state(nodeId) === "open", held: () => controls.blocked(nodeId, id) }) : undefined), [session, controls, tasks, here, nodeId, id]);
  if (!on) return null;
  const name = at.machine?.name ?? "That desktop", gate = tasks.gate(name, nodeId);
  if (gate.state !== "open") return <Closed id="tasks-closed" gate={gate} onAgain={() => { tasks.enter(nodeId); }} />;
  if (!at.machine || !open.session || open.now.access === "unknown") return <Txt color={c.txm} style={{ padding: 16 }}>{`${name} hasn't said yet what this phone may read here.`}</Txt>;
  const { access, received } = open.now;
  return <RivendellTasks book={tasks.book} machine={at.machine} chatId={id} readable={!received && (access === "drive" || access === "read")} draft={access === "drive" ? draft : undefined} onDrafted={onDrafted} onChat={onOpenChat} />;
}
