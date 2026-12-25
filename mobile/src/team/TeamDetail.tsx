/* The Agents tab beside a chat: who works for it, what they say to each other, and what a helper
   gets and doesn't get.

   Every agent runs on the desktop. The panel only shows and asks: whatever changes something there
   goes through the review in Pages.tsx, which reads it again, says who would work and in which mode,
   and sends once. What was sent and not answered stays at the top until it is settled. An agent's
   card is never answered here: `onOpenCard` opens the chat that has it, with the app's own cards. */
import { useEffect, useState } from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { actWords, configLine, controlBlock, helpersOf, HELPERS_WORDS, kindWords, LIMIT_WORDS, messageHead, messageState, rowsWords, ruleWords, statusWords, type Act, type AgentRow, type Ask, type Board, type Desk, type Message, type Rules, type TeamClient } from "../../../shared/team/index.ts";
import { Button, Group, Label, type Machine } from "../sidebar";
import { Buttons, Cares, Danger, Fact, Note, Row, Segments, Trouble, useDesk, useRead } from "./parts";
import { Pages, type Step } from "./Pages";

export interface TeamDetailProps {
  /** One for each desktop, kept. */
  client: TeamClient;
  /** One for the app, kept outside every screen: words typed and unanswered sends live in it. */
  desk: Desk;
  machine: Machine;
  chatId: string;
  /** Opens a chat of this same desktop: a helper's own, or main's. Without it nothing offers to. */
  onOpenChat?: (chatId: string) => void;
  /** Opens the chat whose card waits, at the card. Without it `onOpenChat` is used. */
  onOpenCard?: (chatId: string) => void;
  /** Each board that was read, for a TeamStrip. Null once it may not be shown any more. */
  onBoard?: (board: Board | null) => void;
  /** Which part shows first. */
  start?: "agents" | "messages" | "rules";
  /** Something asked for elsewhere, such as the chat's own Stop: its review opens at once, and nothing is sent by that. */
  begin?: Ask | null;
  /** It was taken up, so it isn't opened again. */
  onBegun?: () => void;
}

export function TeamDetail(p: TeamDetailProps) {
  // Another desktop or chat is another panel: nothing of the last one is carried over.
  return <Panel key={`${p.machine.id} ${p.chatId}`} {...p} />;
}

const EVERY_MS = 10_000;

function Panel({ client, desk, machine, chatId, onOpenChat, onOpenCard = onOpenChat, onBoard, start = "agents", begin, onBegun }: TeamDetailProps) {
  const inset = useSafeAreaInsets(), desktop = machine.name;
  const [tab, setTab] = useState(start), [steps, setSteps] = useState<Step[]>([]);
  const got = useRead<Board>(() => (client.nodeId === machine.id ? client.open({ chatId }) : Promise.resolve({ ok: false, problem: { kind: "invalid", message: "This chat is on another desktop." } })));
  useDesk(desk);
  const acts = desk.acts(machine.id), ended = acts.map((a) => `${a.plan.target}${a.phase}${a.phase === "unsure" ? a.fate?.state : ""}`).join(), { reload } = got;
  const b = got.value, shut = !b && !!got.problem;
  useEffect(() => { if (ended && !shut) reload(); }, [ended, shut, reload]);
  // Agents move all of this on by themselves. It is read again while someone can see it, and once it was refused only on a press.
  useEffect(() => {
    if (shut) return;
    const t = setInterval(() => { if (AppState.currentState === "active") reload(); }, EVERY_MS), back = AppState.addEventListener("change", (s) => { if (s === "active") reload(); });
    return () => { clearInterval(t); back.remove(); };
  }, [shut, reload]);
  useEffect(() => { onBoard?.(b); }, [b, onBoard]);
  useEffect(() => { if (begin) { setSteps([{ at: "review", ask: begin }]); onBegun?.(); } }, [begin, onBegun]);
  const go = (s: Step) => setSteps([s]), leave = (f?: (id: string) => void) => f && ((id: string) => { setSteps([]); f(id); }), open = leave(onOpenChat), card = leave(onOpenCard);
  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24, gap: 12 }}>
        <View style={{ paddingTop: 12 }}><Segments label="What to show" on={tab} of={[["agents", "Agents"], ["messages", "Messages"], ["rules", "Rules"]]} onPick={setTab} /></View>
        {acts.length > 0 && <Group>{acts.map((a, i) => <Sent key={a.plan.target} act={a} first={!i} onPress={() => go({ at: "ended", target: a.plan.target })} />)}</Group>}
        {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={reload} />}
        {!b ? !got.problem && <Note>{`Asking ${desktop}…`}</Note> : (
          <>
            {got.problem && <Note>What follows is from before that.</Note>}
            {tab === "agents" ? <Agents board={b} chatId={chatId} onStep={go} onOpenCard={card} /> : tab === "messages" ? <Messages board={b} onStep={go} /> : <RulesTab board={b} client={client} chatId={chatId} desktop={desktop} onStep={go} />}
          </>
        )}
      </ScrollView>
      {steps.length > 0 && (b || got.problem || steps.at(-1)!.at === "ended") && <Pages client={client} desk={desk} machine={machine} chatId={chatId} board={b} steps={steps} onSteps={setSteps} onReload={reload} onOpenChat={open} onOpenCard={card} />}
    </View>
  );
}

function Sent({ act, first, onPress }: { act: Act; first: boolean; onPress: () => void }) {
  const w = actWords(act);
  return <Row first={first} title={w.text} sub={act.phase === "sending" ? "Waiting for its answer" : act.phase === "unsure" ? "Nothing is sent again by itself" : act.phase === "failed" ? "It wasn't done" : "Press to put this away"} tone={w.tone === "quiet" ? (act.phase === "done" ? "ok" : undefined) : w.tone} onPress={onPress} />;
}

const tone = (t: string): "care" | "bad" | "ok" | undefined => (t === "quiet" ? undefined : t as "care" | "bad" | "ok");
const agentSub = (r: AgentRow, m: readonly Message[]): string => [statusWords(r).text, r.status === "running" && !r.needs ? r.activity : "", kindWords(r, m)].filter(Boolean).join(". ");

function Agents({ board: b, chatId, onStep, onOpenCard }: { board: Board; chatId: string; onStep: (s: Step) => void; onOpenCard?: (id: string) => void }) {
  const why = controlBlock(b), helpers = helpersOf(b.rows), rest = b.rows.filter((r) => r.kind !== "member"), empty = rowsWords(b), said = b.team.state === "on" ? b.team.messages : [], waits = [...(b.main ? [b.main] : []), ...b.rows].filter((r) => r.needs && r.session_id);
  // A helper's own chat sends its Stop here, so there is one also where nothing else can be steered.
  const own = why && b.team.state !== "look" && (b.chatId !== chatId || b.chat?.origin === "helper") ? b.jobs?.[chatId] : undefined, self = helpers.find((r) => r.session_id === chatId)?.name ?? b.chat?.title ?? "This helper";
  const list = (rows: readonly AgentRow[]) => <Group>{rows.map((r, i) => <Row key={r.key} first={!i} title={r.name} sub={agentSub(r, said)} tone={tone(statusWords(r).tone)} onPress={() => onStep({ at: "agent", key: r.key })} />)}</Group>;
  return (
    <>
      {why && <Note tone={b.away ? "care" : "quiet"}>{why}</Note>}
      {b.chatId !== chatId && <Note>{`This chat is a helper's. What you see is the team it is in${b.chat?.title ? `, that of “${b.chat.title}”` : ""}.`}</Note>}
      {own && <Buttons><Danger label="Stop this helper" onPress={() => onStep({ at: "review", ask: { do: "stop", who: { id: chatId, name: self }, job: own } })} /></Buttons>}
      {waits.length > 0 && <Group>{waits.map((r, i) => <Row key={r.key} first={!i} title={`${r.name === "main" ? "Main" : r.name} waits for your answer`} sub={onOpenCard ? "Opens its card. Nothing is answered here" : "Open its chat to answer"} tone="care" onPress={onOpenCard && (() => onOpenCard(r.session_id!))} />)}</Group>}
      {b.main && <View><Label>Main agent</Label>{list([b.main])}</View>}
      {helpers.length > 0 && <View><Label>Helpers</Label>{list(helpers)}</View>}
      {rest.length > 0 && (
        <View>
          <Label>The agents' own agents</Label>
          {list(rest)}
          <Note>An agent starts these inside its own turn. They end with it, and only that agent can reach them. The setting for helpers doesn't cover them.</Note>
        </View>
      )}
      {empty && <Note tone={b.away ? "care" : "quiet"}>{empty}</Note>}
      {!why && b.main && (
        <Buttons>
          <Button grow primary label="Message main" onPress={() => onStep({ at: "write", to: { id: b.chatId, name: "main" } })} />
          {helpers.length > 0 && <Button grow label="Message everyone" onPress={() => onStep({ at: "write", to: null })} />}
          {[b.main, ...helpers].some((r) => r.status === "running") && <Danger label="Stop everyone" onPress={() => onStep({ at: "review", ask: { do: "stop-all" } })} />}
        </Buttons>
      )}
      {b.jobs === null && b.team.state !== "look" && <Note say tone="bad">What runs now couldn't be read, so no single agent can be stopped until it is read again.</Note>}
    </>
  );
}

const MORE = 30;
function Messages({ board: b, onStep }: { board: Board; onStep: (s: Step) => void }) {
  const [shown, setShown] = useState(MORE);
  if (b.team.state !== "on") return <Note>{controlBlock(b)!}</Note>;
  const { config, messages } = b.team, held = messages.filter((m) => m.state === "held"), rest = messages.filter((m) => m.state !== "held").reverse(), why = controlBlock(b);
  const row = (m: (typeof messages)[number], i: number) => <Row key={m.id} first={!i} title={messageHead(m)} sub={`${messageState(m).text}. ${m.body.replace(/\s+/g, " ").slice(0, 160)}`} tone={tone(messageState(m).tone)} onPress={() => onStep({ at: "message", id: m.id })} />;
  return (
    <>
      {config.held && <Cares of={["On hold. What agents send each other waits. Turns that run go on, main can still start a helper, and what you send goes out all the same."]} />}
      {why ? <Note>{why}</Note> : <Buttons>
        {config.held ? <Button grow primary label={held.length ? `Release ${held.length} held` : "Release the hold"} onPress={() => onStep({ at: "review", ask: { do: "release", seen: held } })} /> : <Button grow label="Hold messages" onPress={() => onStep({ at: "review", ask: { do: "hold" } })} />}
        <Button grow label="Write a message" onPress={() => onStep({ at: "to" })} />
      </Buttons>}
      {held.length > 0 && <View><Label>Held</Label><Group>{held.map(row)}</Group></View>}
      <View>
        <Label>Newest first</Label>
        {rest.length ? <Group>{rest.slice(0, shown).map(row)}</Group> : <Note>Nothing was said yet.</Note>}
      </View>
      {rest.length > shown ? <Button label="Show older ones" onPress={() => setShown(shown + MORE)} /> : messages.length >= 200 && <Note>{`Older ones are on ${b.desktop}.`}</Note>}
    </>
  );
}

function RulesTab({ board: b, client, chatId, desktop, onStep }: { board: Board; client: TeamClient; chatId: string; desktop: string; onStep: (s: Step) => void }) {
  const got = useRead<Rules>(() => client.rules({ chatId })), why = controlBlock(b), config = b.team.state === "on" ? b.team.config : null;
  if (b.team.state === "look") return <Note>{why!}</Note>;
  // The board is the newer of the two.
  const rules = got.value && ruleWords({ ...got.value, board: b });
  return (
    <>
      {config && (
        <View>
          <Label>For this chat</Label>
          <Note>{configLine(config)}</Note>
          <Group>{(["helpers", "max_agents", "per_account", "max_hops"] as const).map((k, i) => <Row key={k} first={!i} title={LIMIT_WORDS[k].name} sub={`${k === "helpers" ? HELPERS_WORDS[config.helpers] ?? config.helpers : config[k]}. ${LIMIT_WORDS[k].hint}`} onPress={why ? undefined : () => onStep({ at: "limit", key: k })} />)}</Group>
          <Note>{`These are what holds on ${desktop} now. What new chats start with is set there.`}</Note>
        </View>
      )}
      {why && <Note>{why}</Note>}
      <View style={{ gap: 14 }}>
        <Label>What a helper gets</Label>
        {got.problem ? <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} /> : !rules && <Note>{`Asking ${desktop}…`}</Note>}
        {rules?.map((r) => <Fact key={r.title} label={r.title} value={r.text} tone={r.tone === "care" ? "care" : undefined} />)}
      </View>
    </>
  );
}
