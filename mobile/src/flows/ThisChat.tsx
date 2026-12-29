/* This chat: its flow with every step, the parts it builds, the review, the goal, the agent's plan
   and what it offered to spin off. A section that has nothing says what it is for in one line. */
import { View } from "react-native";
import { councilWords, flowLine, goalWords, gitWords, many, modeName, partWords, pickedBy, planWords, sayProblem, setWords, SEV, spinWords, stepName, stepsOf, type Board, type FlowsClient } from "../../../shared/flows/index.ts";
import { Button, Group, Icon, Label, Txt, useLook } from "../sidebar";
import { Buttons, Cares, Danger, Fact, Note, Row } from "./parts";
import type { Step } from "./Pages";

const LOOK = { done: ["Done", "ok"], skipped: ["Passed over", undefined], now: ["At work", "ok"], next: ["Next", undefined], later: ["Later", undefined] } as const;

export function ThisChat({ board: b, client, desktop, onStep, onOpenChat }: { board: Board; client: FlowsClient; desktop: string; onStep: (s: Step) => void; onOpenChat?: (id: string) => void }) {
  const { c } = useLook(), away = !!b.chat.node || !!b.chat.mirror, ask = (x: Extract<Step, { at: "review" }>["ask"]) => onStep({ at: "review", ask: x });
  if (away) return <Note>{`This chat's turns run on another machine. ${desktop} can't steer its flow, goal or lists, so open it on that machine.`}</Note>;
  const f = b.flow.ok ? b.flow.value.flow : null, set = b.flow.ok ? b.flow.value.set : null, council = b.council.ok ? b.council.value : null, g = b.chat.goal;
  const live = f && !f.end ? f : null, claude = b.chat.agent === "claude", offer = b.offer.ok ? b.offer.value : null, plan = b.list.ok ? b.list.value.plan : null, cards = b.spin.ok ? b.spin.value.cards : [];
  const start = !claude ? "Flows are Claude's. This chat runs another agent." : b.settings.ok && !b.settings.value.on ? `Flows are switched off on ${desktop}.` : b.busy !== false ? (b.busy ? "A turn runs. A flow can start once it has ended." : "Nobody can say whether a turn runs here now.") : !client.can.flow ? "This version of the app can't start a flow in a chat yet. Start one on the desktop, or start a task from the work list." : null;
  const atWork = council?.status === "reviewing" || council?.status === "fixing", atReview = live?.next?.station === "review";
  return (
    <>
      {offer && (
        <View>
          <Label>The agent offers a review</Label>
          <Group>
            <View style={{ padding: 12, gap: 8 }}>
              <Txt w="600" color={c.txh}>{offer.title}</Txt>
              {!!offer.detail && <Txt size={14} lead={1.4}>{offer.detail}</Txt>}
              <Note>{`The agent reads its work again and fixes what is confirmed, ${many(offer.rounds, "round")} at most.`}</Note>
              <Buttons><Button grow primary label="Start review" disabled={b.busy !== false || !client.can.prompt} onPress={() => ask({ do: "offer", seen: offer })} /></Buttons>
            </View>
          </Group>
          <Note>Not now? Leave it: the offer goes with your next prompt.</Note>
        </View>
      )}

      <View>
        <Label>Flow</Label>
        {!b.flow.ok ? <Note say tone="bad">{sayProblem(b.flow.problem, desktop)}</Note> : f && (
          <>
            <Fact label={flowLine(f, b.busy)} value={[f.why, pickedBy(f.by), f.bold && "Its design is Bold.", f.branch && `On ${f.branch}.`].filter(Boolean).join(" ")} />
            <View style={{ paddingVertical: 10, gap: 2 }}>
              {stepsOf(f, b.busy).map((x) => {
                const [word, tone] = LOOK[x.look], bright = x.look === "now" || x.look === "next";
                return (
                  <View key={x.step} accessible accessibilityLabel={`${stepName(x.step)}, ${word}${x.who === "you" ? ", waits for you" : ""}`} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 32 }}>
                    <View style={{ width: 20, alignItems: "center" }}>{x.look === "done" ? <Icon name="check" size={17} color={c.ok} /> : <View style={{ width: 9, height: 9, borderRadius: 5, borderWidth: 1.5, borderColor: x.look === "now" ? c.ok : x.look === "next" ? c.acc : c.txl, backgroundColor: x.look === "now" ? c.ok : "transparent" }} />}</View>
                    <Txt style={{ flex: 1 }} w={bright ? "600" : "400"} color={bright ? c.txh : x.look === "later" ? c.tx : c.txm}>{stepName(x.step)}</Txt>
                    <Txt size={13} color={tone ? c.ok : c.txd}>{x.look === "later" || x.look === "next" ? (x.who === "you" ? `${word}, needs you` : word) : word}</Txt>
                  </View>
                );
              })}
            </View>
          </>
        )}
        {live && <Buttons>
          <Button grow label="Go to another step" disabled={b.busy === null} onPress={() => onStep({ at: "steps" })} />
          <Button grow label={live.auto ? "Wait before each step" : "Let steps start by themselves"} onPress={() => ask({ do: "next", seen: live, on: !live.auto })} />
          {atReview && <Danger label="Skip the review" onPress={() => ask({ do: "pass-review", seen: live })} />}
        </Buttons>}
        {b.flow.ok && !live && <Note>{f ? "It has ended." : "No flow runs here. A flow takes a job through fixed steps, such as grilling the plan, building and reviewing."}</Note>}
        {!live && <View style={{ paddingTop: 8 }}><Buttons><Button grow label="Start a flow" disabled={!!start} onPress={() => onStep({ at: "start" })} /></Buttons></View>}
        {!live && !!start && <Note>{start}</Note>}
        {claude && b.settings.ok && b.settings.value.on && <View style={{ paddingTop: 8 }}><Buttons><Button grow label="Ask for a command" onPress={() => onStep({ at: "suggest" })} /></Buttons></View>}
      </View>

      {set && (
        <View>
          <Label>Parts</Label>
          <Note tone={["approve", "fix"].includes(set.status) ? "care" : "quiet"}>{setWords(set)}</Note>
          <Group>
            {Object.entries(set.tickets).map(([n, p], i) => {
              const there = p.status === "yours" ? `. Say on ${desktop} when it is done` : p.status === "fix" ? `. Try it again on ${desktop}` : "";
              return <Row key={n} first={!i} title={`#${n} ${p.title}`} sub={partWords(p) + there} tone={["fix", "missing", "yours"].includes(p.status) ? "care" : p.status === "done" ? "ok" : undefined} onPress={p.session_id && onOpenChat ? () => onOpenChat(p.session_id) : undefined} />;
            })}
          </Group>
          {["approve", "stopped", "fix"].includes(set.status) && <Note>{set.status === "fix" ? `Try the merge again on ${desktop}.` : `This phone gets only their titles, not what they say. Read and build them on ${desktop}.`}</Note>}
          <View style={{ paddingTop: 8 }}><Buttons>
            {set.status === "approve" && <Button grow label="Not now" onPress={() => ask({ do: "set", act: "decline", seen: set })} />}
            {!!set.merge_session && onOpenChat && <Button grow label="Open the merge's chat" onPress={() => onOpenChat(set.merge_session)} />}
          </Buttons></View>
        </View>
      )}

      <View>
        <Label>Review</Label>
        {!council ? !b.council.ok && <Note say tone="bad">{sayProblem(b.council.problem, desktop)}</Note> : (
          <>
            <Note tone={council.status === "stopped" ? "care" : "quiet"}>{councilWords(council)}</Note>
            {council.to_fix.length > 0 && <Group>{council.to_fix.map((x, i) => <Row key={`${x.id} ${x.title}`} first={!i} title={x.title} sub={`${SEV[x.sev] ?? x.sev}${x.blocking ? "" : ", doesn't block"}. ${x.file}${x.line ? `:${x.line}` : ""}`} tone={x.blocking ? "care" : undefined} onPress={() => onStep({ at: "finding", key: x.id })} />)}</Group>}
            {council.fixed.length > 0 && <Note>{`${many(council.fixed.length, "finding")} fixed.`}</Note>}
            <View style={{ paddingTop: 8 }}><Buttons>
              {atWork ? <Button grow label="Stop the review" onPress={() => ask({ do: "council", act: "stop", seen: council })} />
                : <Button grow label={council.status === "idle" ? "Review this chat's work" : "Review it anew"} disabled={b.busy !== false || council.material === null} onPress={() => ask({ do: "council", act: "run", seen: council })} />}
              {council.status === "stopped" && <Button grow label="Two rounds more" disabled={b.busy !== false} onPress={() => ask({ do: "council", act: "more", seen: council })} />}
              {!atWork && !council.advice_sent && council.to_fix.some((x) => !x.blocking) && <Button grow label="Send the advice to the agent" onPress={() => ask({ do: "council", act: "advice", seen: council })} />}
            </Buttons></View>
          </>
        )}
      </View>

      <View>
        <Label>Goal</Label>
        {g ? <><Note tone={g.state === "blocked" ? "care" : "quiet"}>{goalWords(g)}</Note><Fact label="What has to be true" value={g.objective} /></> : <Note>None. With a goal the agent goes on by itself after each turn until it is met, 10 turns at most.</Note>}
        <View style={{ paddingTop: 8 }}><Buttons>
          {!g ? <Button grow label="Set a goal" disabled={!claude && !b.experimental} onPress={() => onStep({ at: "goal" })} /> : <>
            {g.state !== "active" && <Button grow label="Keep going" onPress={() => ask({ do: "goal", act: "keep", seen: g })} />}
            <Button grow label="Change it" onPress={() => onStep({ at: "goal" })} />
            {g.state !== "complete" && <Button grow label="It's met" onPress={() => ask({ do: "goal", act: "done", seen: g })} />}
            <Button grow label="Clear it" onPress={() => ask({ do: "goal", act: "clear", seen: g })} />
          </>}
        </Buttons></View>
      </View>

      {plan && (
        <View>
          <Label>The agent's plan</Label>
          <Note>{planWords(plan)}</Note>
          <Group>{plan.steps.map((x, i) => <Row key={x.id} first={!i} title={x.title} tone={x.status === "completed" ? "ok" : undefined} sub={{ pending: "To do", in_progress: "At work", completed: "Done", skipped: "Skipped" }[x.status] + (plan.pending.some((y) => y.step === x.id) ? ". You asked for a change" : "")} onPress={() => onStep({ at: "plan", step: x.id })} />)}</Group>
          <View style={{ paddingTop: 8 }}><Buttons><Button grow label="Say something about the plan" onPress={() => onStep({ at: "plan", step: "" })} /></Buttons></View>
        </View>
      )}

      {cards.map((card) => (
        <View key={card.id}>
          <Label>Found on the way</Label>
          <Group>{card.rows.map((r, i) => <Row key={r.n} first={!i} title={r.title} sub={spinWords(r)} tone={r.state === "failed" ? "bad" : r.live?.asks ? "care" : undefined} onPress={r.session && onOpenChat ? () => onOpenChat(r.session) : undefined} />)}</Group>
          <View style={{ paddingTop: 8 }}><Buttons>
            {card.rows.some((r) => ["open", "failed"].includes(r.state) && !r.repeat) && <Button grow label="Start or park some" onPress={() => onStep({ at: "spin", card: card.id })} />}
            <Button grow label={card.follow ? "Stop following them" : "Follow them"} onPress={() => ask({ do: "follow", seen: card, on: !card.follow })} />
          </Buttons></View>
        </View>
      ))}

      <View>
        <Label>What its agent may do</Label>
        <Fact label="Mode" value={modeName(b.chat.permission_mode)} />
        <View style={{ height: 10 }} />
        <Fact label="Git, apart from the mode" value={gitWords(b.git.ok ? b.git.value : null)} />
        {live && <Note>{`${desktop} makes the branches of a flow, and merges its parts, by itself. The Git setting is for what the agent does.`}</Note>}
      </View>
    </>
  );
}
