/* The Automations tab beside a chat: what runs by itself on that chat's desktop, what waits
   there, and what it sends where. What it had to tell is under the sidebar's bell (../notices).

   Everything stays and runs on the desktop. The list is of the whole desktop, narrowed to the
   chat's project, and never mixes two. An automation has no worktree of its own, so opened from
   a chat in one, the panel says where it works instead. Whatever changes something there goes
   through the page in Flow.tsx: read again, shown whole, one yes, sent once. */
import { useEffect, useState, type ReactNode } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DONE, followWords, groupOf, stateWords, triggerWords, zoneWords, type Act, type Auto, type AutomationsClient, type Board, type Desk, type Group as Lane } from "../../../shared/automations/index.ts";
import { Button, Group, Label, type Machine, type Project } from "../sidebar";
import { Flow, type Step } from "./Flow";
import { Cares, Note, Row, Segments, Trouble, useDesk, useRead } from "./parts";
import { Sends } from "./Sends";
import { Waiting } from "./Waiting";

export interface AutomationsDetailProps {
  /** One for each desktop, kept. */
  client: AutomationsClient;
  /** One for the app, kept outside every screen: drafts and unanswered sends live in it. */
  desk: Desk;
  machine: Machine; project: Project;
  /** The branch, when the chat this opened from works in a worktree; null in the main checkout. Leave it out when it isn't known. */
  worktree?: string | null;
  /** Opens a chat of this same desktop. Without it nothing offers to. */
  onOpenChat?: (chatId: string) => void;
  /** Opens the sidebar's bell on this desktop. Notices are read and marked only there. */
  onBell?: () => void;
  /** To the quiet hours, which only that desktop's settings change. */
  onQuiet?: () => void;
}

export function AutomationsDetail(p: AutomationsDetailProps) {
  // Another desktop or project is another panel: nothing of the last one is carried over.
  return <Panel key={JSON.stringify([p.machine.id, p.project.id])} {...p} />;
}

const LANES: readonly (readonly [Lane, string])[] = [["needs", "Needs you"], ["on", "On"], ["off", "Paused"]];
const EVERY_MS = 30_000;

function Panel({ client, desk, machine, project, worktree, onOpenChat, onBell, onQuiet }: AutomationsDetailProps) {
  const inset = useSafeAreaInsets(), desktop = machine.name;
  const [tab, setTab] = useState<"list" | "waits" | "sends">("list"), [all, setAll] = useState(false), [steps, setSteps] = useState<Step[]>([]);
  const mine = client.nodeId === machine.id;
  const got = useRead<Board>((had) => (!mine ? Promise.resolve({ ok: false, problem: { kind: "invalid", message: "These automations are another desktop's." } }) : had ? client.refresh(had) : client.open()));
  useDesk(desk);
  const acts = desk.acts(machine.id), ended = acts.map((a) => `${a.plan.target}${a.phase}${a.phase === "unsure" ? a.fate?.state : ""}`).join(), { reload } = got;
  useEffect(() => { if (ended) reload(); }, [ended, reload]);
  // The list moves on by itself there. It is read again now and then while someone can see it.
  useEffect(() => {
    if (tab !== "list") return;
    const t = setInterval(() => { if (AppState.currentState === "active") reload(); }, EVERY_MS), back = AppState.addEventListener("change", (s) => { if (s === "active") reload(); });
    return () => { clearInterval(t); back.remove(); };
  }, [tab, reload]);
  const open = (chatId: string) => { setSteps([]); onOpenChat?.(chatId); };
  const pad = { width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24, gap: 12 } as const;
  const strips = acts.map((a) => <Strip key={a.plan.target} act={a} desktop={desktop} onPress={() => setSteps([{ at: "ended", target: a.plan.target }])} />);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={pad}>
        <View style={{ paddingTop: 12 }}><Segments label="What to show" on={tab} of={[["list", "Automations"], ["waits", "Waiting"], ["sends", "What it sends"]]} onPick={setTab} /></View>
        {strips.length > 0 && <Group>{strips}</Group>}
        {tab === "waits" ? <Waiting client={client} desktop={desktop} seen={ended} onAsk={(ask) => setSteps([{ at: "review", ask }])} onOpenChat={onOpenChat && open} />
          : tab === "sends" ? <Sends client={client} desktop={desktop} onBell={onBell} onQuiet={onQuiet} />
            : !got.value ? (got.problem ? <Trouble problem={got.problem} desktop={desktop} onRetry={reload} /> : <Note>{`Asking ${desktop}…`}</Note>)
              : <List board={got.value} desk={desk} machine={machine} project={project} worktree={worktree ?? null} all={all} onAll={setAll} problem={got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={reload} />} onOpen={(id) => setSteps([{ at: "one", id }])} onNew={() => setSteps([{ at: "form", id: "new" }])} />}
      </ScrollView>
      {steps.length > 0 && <Flow client={client} desk={desk} machine={machine} project={project} board={got.value} steps={steps} onSteps={setSteps} onReload={reload} onOpenChat={onOpenChat && open} />}
    </View>
  );
}

function Strip({ act: a, desktop, onPress }: { act: Act; desktop: string; onPress: () => void }) {
  const q = a.plan.ask, name = "draft" in q ? q.draft.name || "A draft" : "seen" in q ? q.seen.name : q.wait.title ?? "A chat that waits";
  return a.phase === "sending" ? <Row first title={name} sub={`Sent to ${desktop}, waiting for its answer`} onPress={onPress} />
    : a.phase === "unsure" ? <Row first title={name} tone="care" sub={`${desktop} didn't answer. It isn't known whether this was done. Nothing is sent again.`} onPress={onPress} />
      : a.phase === "failed" ? <Row first title={name} tone="bad" sub="This wasn't done. See why." onPress={onPress} /> : <Row first title={name} tone="ok" sub={`${DONE[q.do]} on ${desktop}`} onPress={onPress} />;
}

function List({ board: b, desk, machine, project, worktree, all, problem, onAll, onOpen, onNew }: { board: Board; desk: Desk; machine: Machine; project: Project; worktree: string | null; all: boolean; problem: ReactNode; onAll: (v: boolean) => void; onOpen: (id: string) => void; onNew: () => void }) {
  const l = b.listing, desktop = machine.name, drafts = desk.drafts(machine.id);
  const rows = l.automations.filter((a) => all || a.project === project.id), other = l.automations.length - rows.length;
  const sub = (a: Auto) => [stateWords(a, l.now, b.zone), a.note, triggerWords(a.trigger), followWords(a, b.follows[a.id], desktop), all && (b.names[a.project] ?? a.project), drafts.includes(a.id) && "You have unsaved changes"].filter(Boolean).join("\n");
  return (
    <>
      <Segments label="Which projects" on={all ? "all" : "one"} of={[["one", project.name], ["all", "All projects"]]} onPick={(k) => onAll(k === "all")} />
      {problem}
      {worktree !== null && <Cares of={[`This chat works in a worktree, on ${worktree || "no branch"}. An automation doesn't: it runs in its project's main checkout, or in the folder of the chat it continues.`]} />}
      <Note>{zoneWords(desktop, l.now, b.zone, -new Date().getTimezoneOffset())}</Note>
      <Button label={drafts.includes("new") ? "Go on with your draft" : "New automation"} onPress={onNew} />
      {LANES.map(([lane, label]) => {
        const of = rows.filter((a) => groupOf(a, b.follows[a.id]) === lane);
        return of.length > 0 && <View key={lane}><Label>{label}</Label><Group>{of.map((a, i) => <Row key={a.id} first={!i} title={a.name} sub={sub(a)} tone={lane === "needs" ? "care" : undefined} onPress={() => onOpen(a.id)} />)}</Group></View>;
      })}
      {!rows.length && <Note>{other ? `None in ${project.name}. ${other} in other projects on ${desktop}.` : `Nothing runs by itself on ${desktop} yet.`}</Note>}
      <Note>{`They run on ${desktop}, not on this phone, and only while it is on.`}</Note>
    </>
  );
}
