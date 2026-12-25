/* The page over the panel: one agent, one message, the forms, the look before a yes, and how it ended.

   One Modal with steps, so Android's Back goes one step back and never loses words typed. A plan is
   made when the review opens and is used once. While something is sent and unanswered for the same
   thing, only looking is offered. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { actWords, askWords, controlBlock, everyone, freeWords, heldOf, helperChoice, helpersOf, HELPERS_WORDS, isEnding, kindWords, LIMIT_WORDS, messageHead, messageState, nameBlock, onWords, promptWords, RANGES, runWords, sayProblem, stateHint, statusWords, subjectOf, TEXT_MAX, whoWords, type Activity, type AgentRow, type Ask, type Board, type Desk, type HelpersRule, type LimitChange, type Message, type One, type Plan, type TeamClient } from "../../../shared/team/index.ts";
import { Button, Group, PickRow, type Machine } from "../sidebar";
import { Buttons, Cares, Danger, Fact, Field, machineWords, Note, Page, Row, Trouble, useDesk, useRead } from "./parts";

export type Step =
  | { at: "agent"; key: string }
  | { at: "message"; id: string }
  /** Whom to write to. */
  | { at: "to" }
  /** `to` null: everyone. `start`: words to begin with, if nothing was typed for them yet. */
  | { at: "write"; to: One | null; start?: string }
  | { at: "edit"; id: string }
  | { at: "limit"; key: LimitChange["key"] }
  /** `draft`: the words it was made of, by their key on the desk. */
  | { at: "review"; ask: Ask; draft?: string }
  | { at: "ended"; target: string };

interface Shared { client: TeamClient; desk: Desk; machine: Machine; chatId: string; first: boolean; onBack: () => void }
export interface PagesProps { client: TeamClient; desk: Desk; machine: Machine; chatId: string; board: Board | null; steps: Step[]; onSteps: (s: Step[]) => void; onReload: () => void; onOpenChat?: (id: string) => void; onOpenCard?: (id: string) => void }

export function Pages({ client, desk, machine, chatId, board: b, steps, onSteps, onReload, onOpenChat, onOpenCard }: PagesProps) {
  useDesk(desk);
  const s = steps.at(-1)!, back = () => onSteps(steps.slice(0, -1)), go = (n: Step) => onSteps([...steps, n]), x: Shared = { client, desk, machine, chatId, first: steps.length === 1, onBack: back };
  const nothing = <Page step="wait" title="Agents" where={machineWords(machine)} first onBack={back}><Note say>{`Nothing can be shown from ${machine.name} now.`}</Note></Page>;
  // Access that went takes a review with it: it quotes what the desktop said.
  if (!b && s.at !== "ended") return nothing;
  // Another ask is another review: a plan is read once for the life of one.
  if (s.at === "review") return <Review key={JSON.stringify(s.ask)} {...x} ask={s.ask} draft={s.draft} onSent={(target) => onSteps([...steps.slice(0, -1), { at: "ended", target }])} />;
  if (s.at === "ended") {
    const leave = (over: boolean) => {
      const a = desk.act(machine.id, s.target);
      if (a && a.phase !== "sending" && a.phase !== "unsure") desk.settle(machine.id, s.target);
      onReload();
      onSteps(over ? steps.slice(0, -1).filter((y) => y.at === "agent") : steps.slice(0, -1));
    };
    return <Ended {...x} bare={!b} target={s.target} onLeave={leave} onAgain={() => { desk.settle(machine.id, s.target); onReload(); back(); }} />;
  }
  const where = `${machineWords(machine)}${b?.chat?.title ? `, ${b.chat.title}` : ""}`;
  const gone = (what: string) => <Page step="gone" title="Not there any more" where={where} first={x.first} onBack={back}><Note say>{what}</Note></Page>;
  if (!b) return nothing;
  const team = b.team.state === "on" ? b.team : null, why = controlBlock(b);
  switch (s.at) {
    case "agent": {
      const r = b.main?.key === s.key ? b.main : b.rows.find((y) => y.key === s.key);
      return r ? <Agent key={r.key} {...x} board={b} row={r} where={where} go={go} onOpenChat={onOpenChat} onOpenCard={onOpenCard} /> : gone("That agent isn't on the list now.");
    }
    case "message": {
      const m = team?.messages.find((y) => y.id === s.id);
      if (!m) return gone(`That message isn't among the newest ones on ${machine.name}.`);
      const held = m.state === "held" && !why;
      return (
        <Page step="message" title={messageHead(m)} where={where} first={x.first} onBack={back} foot={held ? <Buttons><Button grow label="Change it" onPress={() => go({ at: "edit", id: m.id })} /><Danger label="Drop it" onPress={() => go({ at: "review", ask: { do: "drop", seen: m } })} /></Buttons> : undefined}>
          <Fact label="Now" value={messageState(m).text} tone={m.state === "held" ? "care" : undefined} />
          {!!stateHint(m) && <Note>{stateHint(m)}</Note>}
          <Fact label="When" value={new Date(m.at * 1000).toLocaleString()} />
          <Fact label="What it says" value={m.body} />
          {held && <Note>To let only this one go, drop or change the others first: a release sends all of them.</Note>}
        </Page>
      );
    }
    case "to": return why ? gone(why) : (
      <Page step="to" title="Write to" where={where} first={x.first} onBack={back}>
        <Group>{everyone(b.chatId, b.rows).map((o, i) => { const no = o.name === "main" ? null : nameBlock(o.name, b.rows), r = b.rows.find((y) => y.session_id === o.id && y.kind === "member"); return <Row key={o.id} first={!i} title={whoWords(o.name)} sub={no ?? statusWords(r ?? b.main!).text} onPress={no ? undefined : () => go({ at: "write", to: o })} />; })}</Group>
        {helpersOf(b.rows).length > 0 && <Button label="Everyone at once" onPress={() => go({ at: "write", to: null })} />}
      </Page>
    );
    case "write": return why ? gone(why) : <Write key={s.to?.id ?? "all"} {...x} board={b} to={s.to} start={s.start} where={where} go={go} />;
    case "edit": {
      const m = heldOf(team?.messages ?? []).find((y) => y.id === s.id);
      return m && !why ? <Edit key={m.id} {...x} message={m} where={where} go={go} /> : gone("That message isn't held any more. It may have gone out.");
    }
    case "limit": return team && !why ? <Limit key={s.key} {...x} name={s.key} board={b} where={where} go={go} /> : gone(why ?? "That can't be changed now.");
  }
}

type FormProps = Shared & { where: string; go: (s: Step) => void };

function Agent({ board: b, row: r, client, desk, machine, where, first, onBack, go, onOpenChat, onOpenCard }: FormProps & { board: Board; row: AgentRow; onOpenChat?: (id: string) => void; onOpenCard?: (id: string) => void }) {
  const why = controlBlock(b), id = r.session_id ?? null, mine = r.kind === "main" || r.kind === "member", state = statusWords(r), job = mine && id ? b.jobs?.[id] : undefined, block = r.kind === "member" ? nameBlock(r.name, b.rows) : null;
  // Only the one that started it can reach a sub-agent, so words to that one are all there is.
  const owner = r.kind === "subagent" && id ? everyone(b.chatId, b.rows).find((o) => o.id === id) : undefined, tell = (start: string) => owner && go({ at: "write", to: owner, start });
  const waiting = id && desk.act(machine.id, `${id} stop`);
  return (
    <Page step={`agent ${r.key}`} title={r.name === "main" ? "Main agent" : r.name} where={where} first={first} onBack={onBack}
      foot={mine && id && !why ? <Buttons>
        {!block && <Button grow primary label="Write to it" onPress={() => go({ at: "write", to: { id, name: r.name } })} />}
        {job && <Danger label="Stop it" onPress={() => go(waiting && waiting.phase === "sending" ? { at: "ended", target: `${id} stop` } : { at: "review", ask: { do: "stop", who: { id, name: r.name }, job } })} />}
      </Buttons> : undefined}>
      <Fact label="Now" value={state.text} tone={state.tone === "care" || state.tone === "bad" ? "care" : undefined} />
      {r.needs && id && onOpenCard && <Button primary label="Open its card" onPress={() => onOpenCard(id)} />}
      <Fact label="What it is" value={kindWords(r, b.team.state === "on" ? b.team.messages : [])} />
      <Fact label="Runs on" value={onWords(r)} />
      <Fact label="Last thing it did" value={r.activity ?? ""} />
      <Fact label="Its task" value={r.brief ?? ""} />
      {block && <Cares of={[block]} />}
      {mine && id && onOpenChat && id !== b.chatId && <Button label="Open its own chat" onPress={() => onOpenChat(id)} />}
      {r.kind === "member" && !id && <Note>Its chat is on another machine only, so it can't be opened from here.</Note>}
      {r.kind === "member" && r.write && <Note>{r.has_copy ? `Its changes are in its own copy. Read them, and merge or throw them away, on ${b.desktop}: this phone couldn't promise that you get what you looked at.` : r.merged ? `Its changes are in the folder, not committed. Undo that on ${b.desktop}.` : `No copy of its code is on ${b.desktop} now.`}</Note>}
      {r.kind === "opaque" && <Note>{`${b.desktop} knows that this agent exists, and nothing more. It can't be read, messaged or stopped by itself.`}</Note>}
      {r.kind === "subagent" && <>
        <Doing row={r} client={client} desktop={machine.name} />
        <Note>{`Nothing reaches this agent by itself. ${owner ? `${owner.name === "main" ? "Main" : owner.name} can be asked, and may or may not do it.` : ""}`}</Note>
        {owner && !why && r.status === "running" && <Buttons><Button grow label="Ask about it" onPress={() => tell(`About your agent “${r.name}”: `)} /><Button grow label="Ask to stop it" onPress={() => tell(`Please stop your agent “${r.name}”, and go on without it.`)} /></Buttons>}
      </>}
    </Page>
  );
}

function Doing({ row, client, desktop }: { row: AgentRow; client: TeamClient; desktop: string }) {
  const got = useRead<Activity>((had) => client.activity(row, had)), a = got.value;
  return (
    <View style={{ gap: 10 }}>
      <Fact label="What it was asked" value={a?.brief ?? ""} />
      {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} />}
      {!a ? !got.problem && <Note>{`Asking ${desktop}…`}</Note> : a.lines.length ? a.lines.map((l, i) => <Note key={i} tone={l.kind === "error" ? "bad" : "quiet"}>{l.kind === "tool" ? `Used ${l.text}` : l.text}</Note>) : <Note>It hasn't said or done anything yet.</Note>}
      {a && !got.problem && <Button label="Read on" disabled={got.loading} onPress={got.reload} />}
    </View>
  );
}

function Write({ board: b, desk, machine, where, first, onBack, go, to, start = "" }: FormProps & { board: Board; to: One | null; start?: string }) {
  const key = `write ${to?.id ?? `all ${b.chatId}`}`, [clean, setClean] = useState(true), text = desk.draft(machine.id, key)?.text ?? (clean ? start : ""), seen = everyone(b.chatId, b.rows);
  const put = (t: string) => { setClean(false); desk.putDraft(machine.id, key, { text: t }); };
  const review = () => { if (text.trim()) { desk.putDraft(machine.id, key, { text }); go({ at: "review", draft: key, ask: to ? { do: "message", to, text } : { do: "message-all", seen, text } }); } };
  return (
    <Page step="write" title={to ? `Message to ${to.name}` : `Message to all ${seen.length}`} where={where} first={first} onBack={onBack} foot={<Button grow primary label="Go on" disabled={!text.trim() || text.length > TEXT_MAX} onPress={review} />}>
      {!to && <Note>{`It goes to ${seen.map((o) => o.name).join(", ")}. Those that are done start working again.`}</Note>}
      <Field label="Your message" tall value={text} onChange={put} wrong={text.length > TEXT_MAX ? `${text.length - TEXT_MAX} characters too long.` : null} />
      <Note>The next page says who would work because of it. Nothing is sent yet.</Note>
    </Page>
  );
}

function Edit({ message, desk, machine, where, first, onBack, go }: FormProps & { message: Message }) {
  // As it was when the page opened: one that somebody changes meanwhile isn't overwritten unseen.
  const [m] = useState(message), key = `edit ${m.id}`, [text, setText] = useState(desk.draft(machine.id, key)?.text ?? m.body), put = (t: string) => { setText(t); desk.putDraft(machine.id, key, { text: t }); };
  return (
    <Page step="edit" title="Change this held message" where={where} first={first} onBack={onBack} foot={<Button grow primary label="Go on" disabled={!text.trim() || text.trim() === m.body.trim() || text.length > TEXT_MAX} onPress={() => go({ at: "review", draft: key, ask: { do: "edit", seen: m, text } })} />}>
      <Field label={messageHead(m)} tall value={text} onChange={put} />
      <Note>{`${whoWords(m.recipient)} will read it as ${m.sender}'s words.`}</Note>
    </Page>
  );
}

const RULES: readonly HelpersRule[] = ["off", "ask", "auto"];
function Limit({ name, board: b, where, first, onBack, go }: FormProps & { name: LimitChange["key"]; board: Board }) {
  const now = (b.team as Extract<Board["team"], { state: "on" }>).config, w = LIMIT_WORDS[name], [to, setTo] = useState(String(now[name]));
  const [lo, hi] = name === "helpers" ? [0, 0] : RANGES[name], n = /^\d+$/.test(to.trim()) ? Number(to) : NaN, good = name === "helpers" || (n >= lo && n <= hi), same = to.trim() === String(now[name]);
  const change = (name === "helpers" ? { key: name, from: now.helpers, to } : { key: name, from: now[name], to: n }) as LimitChange;
  return (
    <Page step="limit" title={w.name} where={where} first={first} onBack={onBack} foot={<Button grow primary label="Go on" disabled={!good || same} onPress={() => go({ at: "review", ask: { do: "limit", change } })} />}>
      <Note>{`${w.hint} For this chat only.`}</Note>
      {name === "helpers" ? <><Group radio label={w.name}>{RULES.map((k, i) => <PickRow key={k} first={!i} label={HELPERS_WORDS[k]} on={to === k} onPress={() => setTo(k)} />)}</Group><Cares of={helperChoice(b, to as HelpersRule)} /></>
        : <Field plain label={`From ${lo} to ${hi}. It is ${now[name]} now`} value={to} onChange={setTo} keyboardType="number-pad" maxLength={3} wrong={good || !to.trim() ? null : `A whole number from ${lo} to ${hi}.`} />}
    </Page>
  );
}

/** What neither starts an agent nor lets one start. */
const quiet: readonly string[] = ["hold", "edit", "drop"];
function Review({ client, desk, machine, chatId, first, ask, draft, onBack, onSent }: Shared & { ask: Ask; draft?: string; onSent: (target: string) => void }) {
  const desktop = machine.name, got = useRead<Plan>(() => client.prepare({ chatId }, ask)), [free, setFree] = useState(false), sent = useRef(false);
  const p = got.loading || got.problem ? null : got.value, w = askWords(ask), where = machineWords(machine);
  const loose = !!p && !isEnding(ask) && desk.loose(machine.id, p.target);
  if (!p) return <Page step="look" title={w.title} where={where} first={first} onBack={onBack}>{got.problem && !got.loading ? <Trouble problem={got.problem} desktop={desktop} onRetry={got.reload} /> : <Note say>{`Reading it again from ${desktop}…`}</Note>}</Page>;
  const send = () => {
    if (sent.current) return;                           // two quick presses are one yes
    // Null when something is open for the same thing: that comes first.
    if (desk.send(client, p, { confirmed: true, free }, draft)) sent.current = true;
    onSent(p.target);
  };
  return (
    <Page step={`review ${p.seal}`} title={w.title} where={`${where}${p.title ? `, ${p.title}` : ""}`} first={first} onBack={onBack}
      foot={<>
        {p.needsFree && <Group><PickRow first kind="switch" label={freeWords(p).label} sub={freeWords(p).why} on={free} onPress={() => setFree(!free)} /></Group>}
        {isEnding(ask) ? <Danger label={w.go} onPress={send} /> : <Button grow primary label={w.go} disabled={p.needsFree && !free} onPress={send} />}
      </>}>
      <Fact label={ask.do === "limit" ? "Change" : "What it says"} value={subjectOf(ask)} />
      {loose && <Cares of={[ask.do === "hold" ? "A hold or a release was sent from here before, and nobody knows whether it arrived. It can still arrive and change this again. Look at Messages afterwards." : "Something like this was sent from here before, and nobody knows whether it arrived. Look there first: sending now can do it twice."]} />}
      <Cares of={p.cares} />
      {p.runs.map((r) => <Fact key={r.id} label={r.name === "main" ? "Main agent" : r.name} value={runWords(r, desktop)} tone={p.needsFree && p.runs.length === 1 ? "care" : undefined} />)}
      {p.prompts.map((x, i) => <Fact key={i} label={x.head} value={promptWords(x)} tone={isEnding(ask) ? "care" : undefined} />)}
      {quiet.includes(ask.do) && <Note>No agent starts working because of this.</Note>}
      <Note>{ask.do === "stop-all" ? `Whoever works in this chat on ${desktop} when it arrives is asked to stop. If more can start after it by then than this page says, it isn't sent.` : ask.do === "stop" ? `Only the turn that runs now is stopped. If more can start after it by then than this page says, it isn't sent.` : `${desktop} is read once more when you press, and nothing is sent if this has changed.`}</Note>
    </Page>
  );
}

function Ended({ client, desk, machine, first, bare, target, onLeave, onAgain }: Omit<Shared, "onBack"> & { bare: boolean; target: string; onLeave: (over: boolean) => void; onAgain: () => void }) {
  const desktop = machine.name, a = desk.act(machine.id, target), where = machineWords(machine), looked = a?.phase === "unsure" && a.fate !== null, over = a?.phase === "done" || (a?.phase === "unsure" && a.fate?.state === "looks_done"), leave = () => onLeave(over);
  // The first look goes by itself. It only reads.
  useEffect(() => { if (a?.phase === "unsure" && !looked) void desk.look(client, target); }, [a?.phase, looked, desk, client, target]);
  if (!a) return <Page step="none" title="Nothing open" where={where} first={first} onBack={leave}><Note>Nothing is waiting for an answer.</Note></Page>;
  const lost = (a?.phase === "done" && !!a.done.lost) || (a?.phase === "unsure" && a.fate?.state === "lost"), page = (title: string, body: ReactNode, foot?: ReactNode) => <Page step={`ended ${a.phase}`} title={title} where={where} first={first} onBack={leave} foot={foot}>{!bare && <Fact label={askWords(a.plan.ask).title} value={subjectOf(a.plan.ask)} />}{body}</Page>;
  if (a.phase === "sending") return page("Sent", <Note say>{`Waiting for ${desktop} to answer. You can leave this page: it is sent once either way.`}</Note>);
  if (a.phase === "done") return page(lost ? "Not delivered" : `${desktop} took it`, <>{a.done.notes.map((n) => <Note key={n} say tone={lost ? "bad" : "quiet"}>{n}</Note>)}{a.plan.ask.do === "release" && <Note>Under Messages you see what became of each.</Note>}</>, <Button grow label="Close" onPress={leave} />);
  if (a.phase === "failed") return page("This wasn't done", <Note say tone="bad">{sayProblem(a.problem, desktop)}</Note>, <Buttons><Button grow label="Look at it as it is now" onPress={onAgain} /><Button grow label="Close" onPress={leave} /></Buttons>);
  return page(lost ? "Not delivered" : "No answer came", <><Note say tone="care">{actWords(a).text}</Note><Note>This app never sends it a second time by itself.</Note></>, (
    <Buttons>
      <Button grow primary={!over} disabled={a.looking} label="Look again" onPress={() => void desk.look(client, target)} />
      {a.fate && !a.looking && <Button grow label={over || lost ? "All right" : "I'll take it from here"} onPress={() => { desk.settle(machine.id, target); onLeave(over); }} />}
    </Buttons>
  ));
}
