/* The Work tab beside a chat: the flow, review, goal and plan of this chat, its project's work
   list, and how flows go on that desktop.

   Everything runs on the desktop. The panel only shows and asks: whatever changes something there
   goes through the review in Pages.tsx, which reads it again, says what would start working and in
   which mode, and sends once. What was sent and not answered stays at the top until it is settled. */
import { useEffect, useState } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { actWords, sayProblem, type Act, type Board, type Desk, type FlowsClient } from "../../../shared/flows/index.ts";
import { Group, type Machine } from "../sidebar";
import { ThisChat } from "./ThisChat";
import { Pages, type Step } from "./Pages";
import { Note, Row, Segments, Trouble, useDesk, useRead } from "./parts";
import { Settings } from "./Settings";
import { TaskList } from "./Tasks";

export interface FlowsDetailProps {
  /** One for each desktop, kept. */
  client: FlowsClient;
  /** One for the app, kept outside every screen: words typed and unanswered sends live in it. */
  desk: Desk;
  machine: Machine;
  chatId: string;
  /** Opens a chat of this same desktop. Without it nothing offers to. */
  onOpenChat?: (chatId: string) => void;
  /** Which part shows first. */
  start?: "chat" | "list" | "flows";
}

export function FlowsDetail(p: FlowsDetailProps) {
  // Another desktop or chat is another panel: nothing of the last one is carried over.
  return <Panel key={`${p.machine.id} ${p.chatId}`} {...p} />;
}

const EVERY_MS = 15_000;

function Panel({ client, desk, machine, chatId, onOpenChat, start = "chat" }: FlowsDetailProps) {
  const inset = useSafeAreaInsets(), desktop = machine.name;
  const [tab, setTab] = useState(start), [steps, setSteps] = useState<Step[]>([]);
  const got = useRead<Board>(() => (client.nodeId === machine.id ? client.open({ chatId }) : Promise.resolve({ ok: false, problem: { kind: "invalid", message: "This chat is on another desktop." } })));
  useDesk(desk);
  const acts = desk.acts(machine.id), ended = acts.map((a) => `${a.plan.target}${a.phase}${a.phase === "unsure" ? a.fate?.state : ""}`).join(), { reload } = got;
  useEffect(() => { if (ended) reload(); }, [ended, reload]);
  // Agents move all of this on by themselves. It is read again while someone can see it.
  useEffect(() => {
    const t = setInterval(() => { if (AppState.currentState === "active") reload(); }, EVERY_MS), back = AppState.addEventListener("change", (s) => { if (s === "active") reload(); });
    return () => { clearInterval(t); back.remove(); };
  }, [reload]);
  const b = got.value, go = (s: Step) => setSteps([s]), open = onOpenChat && ((id: string) => { setSteps([]); onOpenChat(id); });
  // Access that went, or a desktop that forgot this phone, takes what was shown with it.
  const shut = got.problem && ["access", "refused", "not_paired", "wrong_machine", "not_found"].includes(got.problem.kind);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24, gap: 12 }}>
        <View style={{ paddingTop: 12 }}><Segments label="What to show" on={tab} of={[["chat", "This chat"], ["list", "Work list"], ["flows", "Flows"]]} onPick={setTab} /></View>
        {acts.length > 0 && <Group>{acts.map((a, i) => <Strip key={a.plan.target} act={a} first={!i} onPress={() => go({ at: "ended", target: a.plan.target })} />)}</Group>}
        {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={reload} />}
        {!b ? !got.problem && <Note>{`Asking ${desktop}…`}</Note> : shut ? null : (
          <>
            {got.problem && <Note>What follows is from before that.</Note>}
            {tab === "chat" ? <ThisChat board={b} client={client} desktop={desktop} onStep={go} onOpenChat={open} />
              : tab === "list" ? (b.list.ok ? <TaskList board={b} list={b.list.value} desk={desk} onStep={go} /> : <Note say tone={b.list.problem.kind === "off" ? "quiet" : "bad"}>{sayProblem(b.list.problem, desktop)}</Note>)
                : b.settings.ok ? <Settings settings={b.settings.value} desktop={desktop} onStep={go} /> : <Trouble problem={b.settings.problem} desktop={desktop} onRetry={reload} />}
          </>
        )}
      </ScrollView>
      {steps.length > 0 && <Pages client={client} desk={desk} machine={machine} chatId={chatId} board={shut ? null : b} steps={steps} onSteps={setSteps} onReload={reload} onOpenChat={open} />}
    </View>
  );
}

function Strip({ act, first, onPress }: { act: Act; first: boolean; onPress: () => void }) {
  const w = actWords(act);
  return <Row first={first} title={w.text} sub={act.phase === "sending" ? "Waiting for its answer" : act.phase === "unsure" ? "Nothing is sent again by itself" : act.phase === "failed" ? "It wasn't done" : "Press to put this away"} tone={w.tone === "quiet" ? (act.phase === "done" ? "ok" : undefined) : w.tone} onPress={onPress} />;
}
