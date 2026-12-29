/* The page over the panel: forms, one task or finding, the look before a yes, and how it ended.

   One Modal with steps, so Android's Back goes one step back and never loses words typed. A plan is
   made when the review opens and is used once. While something is sent and unanswered for the same
   thing, only looking is offered. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { actWords, askWords, asWords, fallbackWords, flowAbout, flowName, freeWords, gitWords, isEnding, lastLook, many, modeName, runWords, sayProblem, SEV, spinBlock, spinWords, stepName, stepsLeft, subjectOf, toldOf, wakeWords, type Act, type Ask, type Board, type Desk, type FlowsClient, type Plan } from "../../../shared/flows/index.ts";
import { Button, Group, Label, PickRow, type Machine } from "../sidebar";
import { Buttons, Cares, Danger, Fact, Field, machineWords, Note, Page, Trouble, useDesk, useRead } from "./parts";
import { SuggestPage } from "./Suggest";
import { TaskForm, TaskPage } from "./Tasks";

export type Step =
  | { at: "start" } | { at: "steps" } | { at: "goal" } | { at: "suggest" }
  | { at: "finding"; key: string }
  /** `step` "": the plan as a whole. */
  | { at: "plan"; step: string }
  | { at: "spin"; card: string }
  | { at: "task"; id: string }
  /** `id` "": a new one. */
  | { at: "form"; id: string }
  /** `draft`: the words it was made of, by their key on the desk. */
  | { at: "review"; ask: Ask; draft?: string }
  | { at: "ended"; target: string };

interface Shared { client: FlowsClient; desk: Desk; machine: Machine; chatId: string; first: boolean; onBack: () => void; onOpenChat?: (id: string) => void }
export interface PagesProps { client: FlowsClient; desk: Desk; machine: Machine; chatId: string; board: Board | null; steps: Step[]; onSteps: (s: Step[]) => void; onReload: () => void; onOpenChat?: (id: string) => void }

export function Pages({ client, desk, machine, chatId, board: b, steps, onSteps, onReload, onOpenChat }: PagesProps) {
  useDesk(desk);
  const s = steps.at(-1)!, back = () => onSteps(steps.slice(0, -1)), go = (n: Step) => onSteps([...steps, n]), swap = (n: Step) => onSteps([...steps.slice(0, -1), n]);
  const x: Shared = { client, desk, machine, chatId, first: steps.length === 1, onBack: back, onOpenChat };
  // Another ask is another review: a plan is read once for the life of one.
  if (s.at === "review") return <Review key={JSON.stringify(s.ask)} {...x} ask={s.ask} draft={s.draft} onSent={(target) => swap({ at: "ended", target })} onQuiet={() => { onReload(); onSteps(steps.slice(0, -1).filter((y) => y.at !== "form")); }} />;
  if (s.at === "ended") {
    const leave = (a: Act | null) => {
      const over = a?.phase === "done" || (a?.phase === "unsure" && a.fate?.state === "looks_done");
      if (a && a.phase !== "sending" && a.phase !== "unsure") desk.settle(machine.id, s.target);
      onReload();
      // What it was made of has nothing left to say. A task's own page has.
      onSteps(steps.slice(0, -1).filter((y) => !over || (y.at === "task" && a!.plan.ask.do !== "task-remove")));
    };
    return <Ended {...x} target={s.target} onLeave={leave} onAgain={() => { desk.settle(machine.id, s.target); onReload(); back(); }} />;
  }
  const gone = (what: string) => <Page step="gone" title="Not there any more" where={machineWords(machine)} first={x.first} onBack={back}><Note say>{what}</Note></Page>;
  if (!b) return <Page step="wait" title="Work" where={machineWords(machine)} first onBack={back}><Note>{`Nothing can be shown from ${machine.name} now.`}</Note></Page>;
  const list = b.list.ok ? b.list.value : null, where = `${machineWords(machine)}, ${b.chat.title ?? "this chat"}`, form = { ...x, board: b, where, go };
  switch (s.at) {
    case "start": return <StartForm {...form} />;
    case "goal": return <GoalForm {...form} />;
    case "suggest": return <SuggestPage client={client} board={b} machine={machine} first={x.first} onBack={back} />;
    case "plan": return list?.plan ? <PlanForm {...form} step={s.step} plan={list.plan} /> : gone("The agent has no plan now.");
    case "steps": {
      const f = b.flow.ok ? b.flow.value.flow : null;
      if (!f || f.end) return gone("No flow runs in this chat now.");
      const left = stepsLeft(f), busy = !!b.busy;
      return (
        <Page step="steps" title="Go to another step" where={where} first={x.first} onBack={back}>
          <Note>{busy ? "The step the agent works on now goes on. What you pass over isn't done later." : "What you pass over isn't done later, and the step you pick starts at once."}</Note>
          <Buttons>{left.slice(busy ? 1 : 0).filter((to) => to !== "build" && to !== "merge").map((to) => <Button key={to} grow label={stepName(to)} onPress={() => go({ at: "review", ask: { do: "step", seen: f, to } })} />)}</Buttons>
          {left.includes("build") && <Note>{`Building and merging the parts is started on ${machine.name}: this phone can't show what they say.`}</Note>}
          <Danger label="Skip all that is left" onPress={() => go({ at: "review", ask: { do: "step", seen: f, to: "" } })} />
        </Page>
      );
    }
    case "finding": {
      const c = b.council.ok ? b.council.value : null, f = c?.to_fix.find((y) => y.id === s.key);
      if (!c || !f) return gone("That finding isn't open now.");
      const can = c.status === "stopped", ask = (act: "side" | "fix") => go({ at: "review", ask: { do: "council", act, seen: c, key: f.id } });
      return (
        <Page step={`finding ${f.id}`} title={f.title} where={where} first={x.first} onBack={back} foot={can ? <Buttons><Button grow primary label="Fix it" onPress={() => ask("fix")} /><Button grow label="Put aside" onPress={() => ask("side")} /></Buttons> : undefined}>
          <Fact label="How bad" value={`${SEV[f.sev] ?? f.sev}${f.blocking ? ", and it holds the review up" : ""}`} tone={f.blocking ? "care" : undefined} />
          <Fact mono label="Where" value={`${f.file}${f.line ? `:${f.line}` : ""}`} /><Fact label="Why" value={f.why} /><Fact label="Found by" value={f.by.join(", ")} /><Fact label="The agent's answer" value={f.answer} />
          {!can && <Note>You can decide about it once the review has stopped.</Note>}
        </Page>
      );
    }
    case "spin": return b.spin.ok && b.spin.value.cards.some((y) => y.id === s.card) ? <SpinForm {...form} card={b.spin.value.cards.find((y) => y.id === s.card)!} own={b.spin.value.own} /> : gone("That card is gone.");
    case "task": case "form": {
      const t = s.id ? list?.items.find((y) => y.id === s.id) : null, at = { board: b, list: list!, desk, machine, first: x.first, onBack: back, onStep: go, onOpenChat };
      if (!list || t === undefined) return gone(`It isn't on the work list on ${machine.name} now.`);
      return s.at === "form" ? <TaskForm key={`form ${s.id}`} {...at} task={t} /> : t ? <TaskPage key={t.id} {...at} task={t} /> : null;
    }
  }
}

type FormProps = Shared & { board: Board; where: string; go: (s: Step) => void };

function StartForm({ board: b, desk, client, where, first, onBack, go }: FormProps) {
  const key = `flow ${b.chat.id}`, d = desk.draft(b.nodeId, key) ?? {}, put = (y: Record<string, string>) => desk.putDraft(b.nodeId, key, { ...d, ...y });
  const flows = b.settings.ok ? b.settings.value.flows.filter((f) => f.on) : [], f = flows.find((y) => y.id === d.flow), pack = b.flow.ok && b.flow.value.pack, own = d.own !== "no", bold = d.bold === "yes" && f?.id === "design" && pack;
  const old = b.flow.ok && b.flow.value.flow && !b.flow.value.flow.end ? b.flow.value.flow : null;
  return (
    <Page step="start" title="Start a flow" where={where} first={first} onBack={onBack}
      foot={<Button grow primary label="Look before you start" disabled={!f || !d.text?.trim() || b.busy !== false || !client.can.flow} onPress={() => go({ at: "review", draft: key, ask: { do: "flow", flow: f!.id, prompt: d.text!, bold, preset: own, replaces: old } })} />}>
      <View><Label>Which</Label><Group radio label="Which flow">{flows.map((y, i) => <PickRow key={y.id} first={!i} label={y.label || flowName(y.id)} sub={flowAbout(y)} on={y.id === f?.id} onPress={() => put({ flow: y.id })} />)}</Group></View>
      <Field tall label="What should it do?" value={d.text ?? ""} onChange={(text) => put({ text })} />
      {f && <Group>
        <PickRow first kind="switch" label="Use this flow's own settings" sub={own ? `${f.run.model || "The chat's model"}, ${f.run.mode ? modeName(f.run.mode) : "the chat's mode"}, effort ${f.run.effort || "as the chat has it"}. For this prompt only.` : `As this chat runs: ${modeName(b.chat.permission_mode)}`} on={own} onPress={() => put({ own: own ? "no" : "yes" })} />
        {f.id === "design" && pack && <PickRow kind="switch" label="Bold" sub="A design that dares more" on={bold} onPress={() => put({ bold: bold ? "" : "yes" })} />}
      </Group>}
    </Page>
  );
}

function GoalForm({ board: b, desk, where, first, onBack, go }: FormProps) {
  const g = b.chat.goal, key = `goal ${b.chat.id}`, text = desk.draft(b.nodeId, key)?.text ?? g?.objective ?? "";
  return (
    <Page step="goal" title={g ? "Change the goal" : "Set a goal"} where={where} first={first} onBack={onBack}
      foot={<Button grow primary label={g ? "Save" : "Look before you set it"} disabled={!text.trim() || text.trim() === g?.objective} onPress={() => go({ at: "review", draft: key, ask: g ? { do: "goal", act: "edit", seen: g, text } : { do: "goal", act: "set", seen: null, text } })} />}>
      <Field tall label="What has to be true?" value={text} maxLength={2000} onChange={(t) => desk.putDraft(b.nodeId, key, { text: t })} />
      <Note>Say it so that the agent can check it, such as “All tests pass”.</Note>
    </Page>
  );
}

function PlanForm({ board: b, desk, where, first, onBack, go, step, plan }: FormProps & { step: string; plan: NonNullable<Extract<Board["list"], { ok: true }>["value"]["plan"]> }) {
  const x = plan.steps.find((y) => y.id === step), key = `plan ${b.chat.id} ${step}`, text = desk.draft(b.nodeId, key)?.text ?? "";
  if (step && !x) return <Page step="gone" title="Not there any more" where={where} first={first} onBack={onBack}><Note say>That step is gone. The agent rewrote its plan.</Note></Page>;
  const ask = (a: Ask, draft?: string) => go({ at: "review", ask: a, draft }), waiting = plan.pending.filter((y) => y.step === step);
  return (
    <Page step={`plan ${step}`} title={x ? x.title : "The agent's plan"} where={where} first={first} onBack={onBack}>
      {x && <><Fact label="What it is" value={x.detail ?? ""} /><Fact label="Found so far" value={x.note ?? ""} /><Fact label="In it" value={(x.substeps ?? []).map((y) => `${y.title}, ${y.status === "completed" ? "done" : "to do"}`).join("\n")} /></>}
      {waiting.length > 0 && <Fact label="Asked, and not in the plan yet" value={waiting.map((y) => y.summary).join("\n")} />}
      {x?.status === "pending" && <Buttons><Button grow label="Do it sooner" onPress={() => ask({ do: "plan", act: "sooner", seen: plan, step })} /><Button grow label="Skip it" onPress={() => ask({ do: "plan", act: "skip", seen: plan, step })} /></Buttons>}
      {x && <Buttons><Button grow label="Copy to the work list" onPress={() => ask({ do: "plan", act: "task", seen: plan, step })} /></Buttons>}
      <Field tall label={x ? "Ask about this step" : "What should change?"} value={text} maxLength={x ? 2000 : 4000} onChange={(t) => desk.putDraft(b.nodeId, key, { text: t })} />
      <Buttons><Button grow primary label="Send to the agent" disabled={!text.trim()} onPress={() => ask(x ? { do: "plan", act: "ask", seen: plan, step, text } : { do: "plan", act: "whole", seen: plan, text }, key)} /></Buttons>
    </Page>
  );
}

function SpinForm({ where, first, onBack, go, card, own }: FormProps & { card: Extract<Ask, { do: "spin" }>["seen"]; own: string }) {
  const [on, setOn] = useState<number[]>([]), rows = card.rows.filter((r) => ["open", "failed"].includes(r.state)), picked = on.filter((n) => rows.some((r) => r.n === n));
  const ask = (act: "start" | "park") => go({ at: "review", ask: { do: "spin", act, seen: card, rows: picked } });
  return (
    <Page step="spin" title="Found on the way" where={where} first={first} onBack={onBack} foot={<Buttons><Button grow primary label={picked.length ? `Start ${many(picked.length, "one")}` : "Start"} disabled={!picked.length} onPress={() => ask("start")} /><Button grow label="Park" disabled={!picked.length} onPress={() => ask("park")} /></Buttons>}>
      <Note>Start opens a chat for each. Park puts it on its project's work list, and nothing starts.</Note>
      <Group>{rows.map((r, i) => { const why = spinBlock(r, own); return <PickRow key={r.n} first={!i} kind="switch" disabled={!!why} label={r.title} on={picked.includes(r.n)} onPress={() => setOn(on.includes(r.n) ? on.filter((n) => n !== r.n) : [...on, r.n])}
        sub={[why ? `Not from here: ${why}.` : `${spinWords(r)}, as ${flowName(r.flow)}`, r.after > 0 && `After “${card.rows.find((y) => y.n === r.after)?.title}”`, r.why].filter(Boolean).join("\n")} />; })}</Group>
    </Page>
  );
}

/** Words on a list that start nothing and tell nobody: the press on the page before was the yes. */
const quiet = (p: Plan): boolean => ["task-add", "task-edit", "task-move"].includes(p.ask.do) && !p.runs && !p.wakes.length && !p.cares.length;

function Review({ client, desk, machine, chatId, first, ask, draft, onBack, onSent, onQuiet }: Shared & { ask: Ask; draft?: string; onSent: (target: string) => void; onQuiet: () => void }) {
  const desktop = machine.name, got = useRead<Plan>(() => client.prepare({ chatId }, ask)), [freeAt, setFree] = useState(""), [plainAt, setPlain] = useState(""), sent = useRef(false), here = useRef(true);
  const p = got.loading || got.problem ? null : got.value, w = askWords(ask), open = p && desk.act(machine.id, p.target), loose = !!p && desk.loose(machine.id, p.target), where = machineWords(machine);
  // A yes belongs to what was read: another plan starts without any.
  const free = !!p && freeAt === p.seal, plain = !!p && plainAt === p.seal, alone = p?.fallback ?? null, missing = !!alone?.elevated && !plain;
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const send = (silent: boolean) => {
    if (!p || sent.current) return;                     // two quick presses are one yes
    const going = desk.send(client, p, { confirmed: true, free, plain }, draft);
    if (!going) return onSent(p.target);                // something is open for the same thing: that comes first
    sent.current = true;
    if (!silent) return onSent(p.target);
    void going.then((a) => { if (!here.current) return; if (a.phase === "done" && !a.done.notes.length) { desk.settle(machine.id, p.target); onQuiet(); } else onSent(p.target); });
  };
  const still = !!p && quiet(p) && !loose && (!open || open.phase === "done" || open.phase === "failed");
  useEffect(() => { if (still) send(true); });
  if (!p || still) {
    return <Page step="look" title={w.title} where={where} first={first} onBack={onBack}>{got.problem && !got.loading ? <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} /> : <Note say>{still ? `Saving it on ${desktop}…` : `Reading it again from ${desktop}…`}</Note>}</Page>;
  }
  const about = subjectOf(p), r = p.runs;
  return (
    <Page step={`review ${p.seal}`} title={w.title} where={`${where}, ${p.ask.do.startsWith("task") || p.ask.do === "spin" ? p.project : p.chat.title ?? "this chat"}`} first={first} onBack={onBack}
      foot={<>
        {p.needsFree && r && <Group><PickRow first kind="switch" label={freeWords(r, desktop).label} sub={freeWords(r, desktop).why} on={free} onPress={() => setFree(free ? "" : p.seal)} /></Group>}
        {isEnding(ask) ? <Danger label={w.go} onPress={() => send(false)} /> : <Button grow primary label={w.go} disabled={(p.needsFree && !free) || missing} onPress={() => send(false)} />}
        {missing && <Note>First answer above what may happen without the flow.</Note>}
      </>}>
      {loose && <Cares of={["Something like this was sent from here before, and nobody knows whether it arrived. Look there first: sending now can do the work twice."]} />}
      <Fact label="What" value={about} />
      <Fact mono label="The whole message" value={toldOf(p)} />
      {p.wakes.length > 0 && <Cares of={p.wakes.map(wakeWords)} />}
      {r ? <>
        <Fact label="What starts" value={runWords(r)} />
        <Fact label="Its mode" value={r.mode === null ? `${desktop} doesn't say beforehand` : modeName(r.mode)} tone={p.needsFree ? "care" : undefined} />
        <Fact label="Works as" value={asWords(r.as, desktop)} />
        <Fact label="Git, apart from the mode" value={gitWords(r.git)} />
      </> : <Fact label="What starts" value="Nothing. No agent works because of this." />}
      {alone && <View style={{ gap: 10 }}>
        <Label>If no flow starts</Label>
        <Note tone={alone.elevated ? "care" : "quiet"}>{fallbackWords(alone, desktop).what}</Note>
        <Fact mono label="The prompt, as it is" value={alone.words} />
        <Fact label="Runs in" value={fallbackWords(alone, desktop).mode} tone={alone.elevated ? "care" : undefined} />
        {alone.elevated && <Group><PickRow first kind="switch" label={fallbackWords(alone, desktop).label} sub={fallbackWords(alone, desktop).why} on={plain} onPress={() => setPlain(plain ? "" : p.seal)} /></Group>}
      </View>}
      <Cares of={p.cares} />
      <Note>{lastLook(p, desktop)}</Note>
    </Page>
  );
}

function Ended({ client, desk, machine, first, target, onLeave, onAgain, onOpenChat, chatId }: Omit<Shared, "onBack"> & { target: string; onLeave: (a: Act | null) => void; onAgain: () => void }) {
  const desktop = machine.name, a = desk.act(machine.id, target), leave = () => onLeave(a), where = machineWords(machine), looked = a?.phase === "unsure" && a.fate !== null;
  // The first look goes by itself. It only reads.
  useEffect(() => { if (a?.phase === "unsure" && !looked) void desk.look(client, target); }, [a?.phase, looked, desk, client, target]);
  if (!a) return <Page step="none" title="Nothing open" where={where} first={first} onBack={leave}><Note>Nothing is waiting for an answer.</Note></Page>;
  const page = (title: string, body: ReactNode, foot?: ReactNode) => <Page step={`ended ${a.phase}`} title={title} where={where} first={first} onBack={leave} foot={foot}><Fact label={askWords(a.plan.ask).title} value={subjectOf(a.plan)} />{body}</Page>;
  const chat = (id: string | null) => id !== null && id !== chatId && onOpenChat && <Button grow primary label="Open its chat" onPress={() => { onLeave(a); onOpenChat(id); }} />;
  if (a.phase === "sending") return page("Sent", <Note say>{`Waiting for ${desktop} to answer. You can leave this page: it is sent once either way.`}</Note>);
  if (a.phase === "done") return page(a.done.notes.length ? "Look at this" : "Done", <>{a.done.notes.length ? <Cares of={a.done.notes} /> : <Note say>{`${desktop} took it.`}</Note>}</>, <Buttons>{chat(a.done.chatId)}<Button grow label="Close" onPress={leave} /></Buttons>);
  if (a.phase === "failed") return page("This wasn't done", <Note say tone="bad">{sayProblem(a.problem, desktop)}</Note>, <Buttons><Button grow label="Look at it as it is now" onPress={onAgain} /><Button grow label="Close" onPress={leave} /></Buttons>);
  return page("No answer came", <><Note say tone="care">{actWords(a).text}</Note><Note>This app never sends it a second time by itself.</Note></>, (
    <Buttons>
      {a.fate?.state === "looks_done" && chat(a.fate.chatId)}
      <Button grow primary={a.fate?.state !== "looks_done"} disabled={a.looking} label="Look again" onPress={() => void desk.look(client, target)} />
      {a.fate && !a.looking && <Button grow label={a.fate.state === "looks_done" ? "All right" : "I'll take it from here"} onPress={() => { onLeave(a); desk.settle(machine.id, target); }} />}
    </Buttons>
  ));
}
