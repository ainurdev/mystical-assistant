/* The page over the panel: one automation, its form, the look before a yes, and how it ended.

   One Modal with steps, so Android's Back goes one step back and never loses a draft. A plan is
   made when the review opens and is used once. While something is sent and unanswered for the
   same thing, only looking is offered. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { atWords, bound, DONE, fateWords, followWords, modeName, rebase, review, runWords, sayProblem, stateWords, triggerWords, whyWords, zoneName, type Act, type Ask, type Auto, type AutomationsClient, type Board, type Desk, type Plan } from "../../../shared/automations/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook, type Machine, type Project } from "../sidebar";
import { Editor } from "./Editor";
import { Buttons, Cares, Danger, machineWords, Note, Page, Row, Trouble, useDesk, useRead } from "./parts";

export type Step =
  | { at: "one"; id: string }
  | { at: "form"; id: string }
  | { at: "review"; ask: Ask }
  /** What became of something sent, by its target. */
  | { at: "ended"; target: string };

interface Shared { client: AutomationsClient; desk: Desk; machine: Machine; first: boolean; onBack: () => void; onOpenChat?: (id: string) => void }
export interface FlowProps { client: AutomationsClient; desk: Desk; machine: Machine; project: Project; board: Board | null; steps: Step[]; onSteps: (s: Step[]) => void; onReload: () => void; onOpenChat?: (id: string) => void }

export function Flow({ client, desk, machine, project, board, steps, onSteps, onReload, onOpenChat }: FlowProps) {
  useDesk(desk);
  const s = steps.at(-1)!, back = () => onSteps(steps.slice(0, -1)), go = (n: Step) => onSteps([...steps, n]);
  const shared: Shared = { client, desk, machine, first: steps.length === 1, onBack: back, onOpenChat };
  // Another ask is another review: a plan is read once for the life of one.
  if (s.at === "review") return <Review key={`${steps.length} ${JSON.stringify(s.ask)}`} {...shared} ask={s.ask} onSent={(target) => onSteps([...steps.slice(0, -1), { at: "ended", target }])} onAsk={(ask) => onSteps([...steps.slice(0, -1), { at: "review", ask }])} />;
  if (s.at === "ended") {
    // After it, the form it came from has nothing left to say, and a removed one no page.
    const leave = (a: Act | null) => {
      const did = a?.phase === "done" || (a?.phase === "unsure" && a.fate?.state === "looks_done"), over = did && ["create", "save", "remove"].includes(a!.plan.ask.do);
      if (a && a.phase !== "sending" && a.phase !== "unsure") desk.settle(machine.id, s.target);
      onReload();
      onSteps(steps.slice(0, -1).filter((x) => !over || (x.at === "one" && a!.plan.ask.do === "save")));
    };
    return <Ended {...shared} target={s.target} onLeave={leave} onAgain={(ask) => { desk.settle(machine.id, s.target); onSteps([...steps.slice(0, -1), { at: "review", ask }]); }} />;
  }
  if (!board) return <Page step="wait" title="Automations" where={machineWords(machine)} first onBack={back}><Note>{`Asking ${machine.name}…`}</Note></Page>;
  const row = board.listing.automations.find((a) => a.id === s.id) ?? null;
  if (s.at === "form") return <Editor {...shared} key={s.id} id={s.id} row={row} board={board} project={project} onAsk={(ask) => go({ at: "review", ask })} />;
  return row ? <One {...shared} row={row} board={board} onStep={go} />
    : <Page step="gone" title="Not there any more" where={machineWords(machine)} first onBack={back}><Note say>{`It was removed on ${machine.name}.`}</Note></Page>;
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const { c } = useLook();
  return <View accessible style={{ gap: 3 }}><Txt size={13} w="600" color={c.txd}>{label}</Txt><Txt size={15} lead={1.45} color={c.txh} mono={mono}>{value}</Txt></View>;
}

function One({ client, desk, machine, first, row: a, board: b, onBack, onStep, onOpenChat }: Shared & { row: Auto; board: Board; onStep: (s: Step) => void }) {
  const l = b.listing, desktop = machine.name, act = desk.act(client.nodeId, a.id), t = a.trigger, times = a.upcoming?.slice(0, 5) ?? [];
  const f = b.follows[a.id], risk = followWords(a, f, desktop), held = !a.enabled && risk !== null;
  const ask = (what: "run" | "pause" | "resume" | "remove") => onStep({ at: "review", ask: { do: what, seen: a } });
  const foot = act ? <Button grow label={act.phase === "sending" ? "Waiting for its answer" : "See what became of it"} onPress={() => onStep({ at: "ended", target: a.id })} /> : (
    <Buttons>
      <Button grow primary label="Run now" disabled={a.running} onPress={() => ask("run")} />
      <Button grow label={a.enabled ? "Pause" : "Turn on"} disabled={held} onPress={() => ask(a.enabled ? "pause" : "resume")} />
      <Button grow label={desk.draft(client.nodeId, a.id) ? "Go on editing" : "Edit"} onPress={() => onStep({ at: "form", id: a.id })} />
    </Buttons>
  );
  return (
    <Page step={`one ${a.id}`} title={a.name} where={`${machineWords(machine)}, ${b.names[a.project] ?? a.project}`} first={first} onBack={onBack} foot={foot}>
      <Fact label="Now" value={stateWords(a, l.now, b.zone)} />
      <Cares of={[risk, a.note].filter((x) => !!x) as string[]} />
      {a.waiting && onOpenChat && a.runs.length > 0 && <Button primary label="Open the chat and answer" onPress={() => onOpenChat(a.runs.at(-1)!.session_id)} />}
      <Fact label="When" value={triggerWords(t)} />
      {t.kind === "path" && <Fact mono label="It watches" value={t.paths.join("\n")} />}
      {t.kind === "timer" && t.check.kind !== "none" && <Fact mono label={t.check.kind === "command" ? "Its check, a command" : "Its check, a script"} value={t.check.kind === "command" ? t.check.command : t.check.script} />}
      {times.length > 1 && <Fact label="Next, within a day" value={times.map((x) => atWords(x, l.now, b.zone)).join("\n")} />}
      <Fact label="Clock" value={b.zone ? `${desktop}'s own, ${zoneName(b.zone.offset)}` : `${desktop}'s own. Its time zone isn't known now`} />
      <Fact label="The agent is asked" value={a.prompt} />
      <Fact label="It may" value={modeName(a.mode)} />
      <Fact label="Works in" value={a.chat === "same" ? (a.session_id ? (f?.ok && !bound(f.place) ? "The chat it continues, in the main checkout" : f?.ok ? "The chat it continues, in a worktree" : "The folder of the chat it continues, which isn't known now") : `One chat it goes on in, in ${a.project}'s main checkout`) : `A new chat each time, in ${a.project}'s main checkout`} />
      <Fact label="Model" value={a.model || `${desktop}'s default`} />
      <View>
        <Label>Last runs</Label>
        {!a.runs.length ? <Note>None yet.</Note> : (
          <Group>
            {[...a.runs].reverse().map((r, i) => {
              const w = runWords(r, a), text = [whyWords(r.why), r.said, r.tokens ? `${Math.max(1, Math.round(r.tokens / 1000))}k tokens` : ""].filter(Boolean).join("\n");
              return <Row key={`${r.at} ${i}`} first={!i} tone={w.tone === "quiet" || w.tone === "ok" ? undefined : w.tone} title={`${w.word}, ${atWords(r.at, l.now, b.zone)}`} sub={text} onPress={onOpenChat && (() => onOpenChat(r.session_id))} />;
            })}
          </Group>
        )}
        <Note>{`${desktop} keeps the last 20.`}</Note>
      </View>
      {!act && <Danger label="Remove" onPress={() => ask("remove")} />}
    </Page>
  );
}

function Review({ client, desk, machine, first, ask, onBack, onSent, onAsk }: Shared & { ask: Ask; onSent: (target: string) => void; onAsk: (a: Ask) => void }) {
  const { c } = useLook(), desktop = machine.name, got = useRead<Plan>(() => client.prepare(ask)), [free, setFree] = useState(false), sent = useRef(false);
  const p = got.loading ? null : got.problem ? null : got.value, w = p && review(p, desktop), where = machineWords(machine);
  const send = () => {
    if (!p || sent.current) return;                     // two quick presses are one yes
    sent.current = true;
    const going = desk.send(client, p, { confirmed: true, free });
    onSent(p.target);
    void going;
  };
  if (!p || !w) {
    const x = got.loading ? null : got.problem;
    return (
      <Page step="look" title="Look before you go on" where={where} first={first} onBack={onBack}>
        {!x ? <Note say>{`Reading it again from ${desktop}…`}</Note> : x.kind === "changed" && x.now && ask.do === "save" ? <Clash desk={desk} machine={machine} ask={ask} now={x.now} said={sayProblem(x, desktop)} onAsk={onAsk} onBack={onBack} />
          : (x.kind === "unsafe" || x.kind === "folder") && ask.do === "save" ? <Unheld desk={desk} machine={machine} ask={ask} said={sayProblem(x, desktop)} onAsk={onAsk} onBack={onBack} />
          : <><Trouble problem={x} desktop={desktop} onRetry={() => { sent.current = false; got.reload(); }} />{x.kind === "held" && ask.do === "wake" && <Button label="End the wait instead" onPress={() => onAsk({ do: "unwait", wait: ask.wait })} />}</>}
      </Page>
    );
  }
  const ready = !w.free || free;
  return (
    <Page step={`review ${p.seal}`} title={w.title} where={where} first={first} onBack={onBack}
      foot={<>{!!w.free && <Group><PickRow first kind="switch" label={w.free} on={free} onPress={() => setFree(!free)} /></Group>}
        {w.danger ? <Danger label={w.button} onPress={send} /> : <Button grow primary label={w.button} disabled={!ready} onPress={send} />}</>}>
      <Cares of={w.cares} />
      {w.facts.map((f) => <Fact key={f.label} {...f} />)}
      {w.notes.length > 0 && <View style={{ gap: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line }}>{w.notes.map((n) => <Note key={n}>{n}</Note>)}</View>}
    </Page>
  );
}

/** It would be on, in a chat whose folder can go. The text stays a draft, and the ways out are a person's to pick. */
function Unheld({ desk, machine, ask, said, onAsk, onBack }: { desk: Desk; machine: Machine; ask: Extract<Ask, { do: "save" }>; said: string; onAsk: (a: Ask) => void; onBack: () => void }) {
  const fresh = () => {
    const draft = { ...ask.draft, chat: "new" as const }, id = ask.base.id, old = desk.draft(machine.id, id);
    desk.putDraft(machine.id, id, { text: "", notes: [], ...old, draft, base: ask.base });
    onAsk({ ...ask, draft });
  };
  return (
    <View style={{ gap: 12 }}>
      <Note say tone="care">{said}</Note>
      <Note>It can use a new chat each time, which works in the main checkout and never in the worktree. You look at that before it is saved. Or pause it first, and then save your text to it while it is paused.</Note>
      <Buttons>
        <Button grow primary label="Use a new chat each time" onPress={fresh} />
        <Button grow label="Keep my draft and go back" onPress={onBack} />
      </Buttons>
    </View>
  );
}

/** Someone changed it on the desktop while it was being edited here. */
function Clash({ desk, machine, ask, now, said, onAsk, onBack }: { desk: Desk; machine: Machine; ask: Extract<Ask, { do: "save" }>; now: Auto; said: string; onAsk: (a: Ask) => void; onBack: () => void }) {
  const old = desk.draft(machine.id, now.id), keep = () => {
    const draft = rebase(ask.draft, ask.base, now);
    desk.putDraft(machine.id, now.id, { text: "", notes: [], ...old, draft, base: now });
    onAsk({ do: "save", base: now, draft });
  };
  return (
    <View style={{ gap: 12 }}>
      <Note say tone="care">{said}</Note>
      <Note>Your own edits can go on top of what is there now. Fields you left alone take the new values, and you look at the whole again before it is saved.</Note>
      <Buttons>
        <Button grow primary label="Put my edits on top" onPress={keep} />
        <Button grow label="Drop my edits" onPress={() => { desk.dropDraft(machine.id, now.id); onBack(); }} />
      </Buttons>
    </View>
  );
}

function Ended({ client, desk, machine, first, target, onLeave, onAgain, onOpenChat }: Omit<Shared, "onBack"> & { target: string; onLeave: (a: Act | null) => void; onAgain: (a: Ask) => void }) {
  const desktop = machine.name, a = desk.act(machine.id, target), leave = () => onLeave(a), where = machineWords(machine);
  const looked = a?.phase === "unsure" && a.fate !== null;
  // The first look goes by itself. It only reads.
  useEffect(() => { if (a?.phase === "unsure" && !looked) void desk.look(client, target); }, [a?.phase, looked, desk, client, target]);
  if (!a) return <Page step="none" title="Nothing open" where={where} first={first} onBack={leave}><Note>Nothing is waiting for an answer.</Note></Page>;
  const q = a.plan.ask, name = "draft" in q ? q.draft.name : "seen" in q ? q.seen.name : q.wait.title ?? "", page = (title: string, body: ReactNode, foot?: ReactNode) => <Page step={`ended ${a.phase}`} title={title} where={name ? `${where}, ${name}` : where} first={first} onBack={leave} foot={foot}>{body}</Page>;
  const chat = (id: string | null) => id !== null && onOpenChat && <Button grow primary label="Open the chat" onPress={() => { onLeave(a); onOpenChat(id); }} />;
  if (a.phase === "sending") return page("Sent", <Note say>{`Waiting for ${desktop} to answer. You can leave this page: it is sent once either way.`}</Note>);
  if (a.phase === "done") {
    const t = a.done.tested;
    return page(DONE[q.do], (
      <>
        <Note say>{t ? (t.broken || t.error ? "The check couldn't run." : t.go ? "It said yes: the automation would run now." : "It said no: the automation would wait.") : `${desktop} did it.`}</Note>
        {t && <Fact label="Why" value={t.error || t.why} />}
        {!!t?.output && <Fact mono label="It printed" value={t.output} />}
        <Cares of={a.done.notes} />
      </>
    ), <Buttons>{chat(a.done.chatId)}<Button grow label="Done" onPress={leave} /></Buttons>);
  }
  if (a.phase === "failed") return page("This wasn't done", <Note say tone="bad">{sayProblem(a.problem, desktop)}</Note>,
    <Buttons><Button grow label="Look at it again" onPress={() => onAgain(q)} /><Button grow label="Close" onPress={leave} /></Buttons>);
  const f = a.fate;
  return page("No answer came", (
    <>
      <Note say tone="care">{a.looking || !f ? `${sayProblem({ kind: "uncertain", message: "" }, desktop)} Looking at what is there now…` : fateWords(a.plan, f, desktop)}</Note>
      <Note>This app never sends it a second time by itself.</Note>
    </>
  ), (
    <Buttons>
      {f?.state === "looks_done" && chat(f.chatId)}
      <Button grow primary={f?.state !== "looks_done"} disabled={a.looking} label="Look again" onPress={() => void desk.look(client, target)} />
      {f && !a.looking && <Button grow label={f.state === "looks_done" ? "All right" : "I'll take it from here"} onPress={() => { onLeave(a); desk.settle(machine.id, target); }} />}
    </Buttons>
  ));
}
