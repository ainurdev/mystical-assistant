/* One chat at a usage limit. What the desktop does by itself comes first, then what can be answered from
   here. A tap on an answer reads the chat again and opens its review; the review's button sends once. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import {
  byItself, nextLine, nextName, onDesktop, outcomeWords, queueLine, reviewWords, rowOf, sayProblem,
  type Act, type At, type LimitClient, type LimitProblem, type Outcome, type Reading, type Review,
} from "../../../shared/limitRecovery/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { Buttons, Cares, clock, Fact, Note, Page, Row, useNow, useTone } from "./parts";
import type { Limits } from "./limits";
import { useLimit } from "./useLimit";

/** Other parts of the app. Leave one out and its row isn't drawn. The page closes before one opens. */
export interface LimitLinks {
  /** #74's AgentPage: the reviewed way to another Claude login or agent. It starts nothing. */
  onReviewLogin?: (at: { nodeId: string; chatId: string }) => void;
  /** #69's queue sheet. */
  onQueue?: (at: { nodeId: string; chatId: string }) => void;
  /** #77. It asks the providers only from its own button. */
  onUsage?: (at: { nodeId: string; chatId: string }) => void;
  /** #83. */
  onProviders?: (nodeId: string) => void;
  /** #76: what else this chat waits for. */
  onWaits?: (at: { nodeId: string; chatId: string }) => void;
}
export interface LimitPageProps {
  limits: Limits; nodeId: string; chatId: string;
  /** The desktop's name, told apart from another one of that name. */
  desktop: string;
  /** Why this phone is shut out there now, by what the app heard. The page then drops all it had and asks nothing, also not when this ends: that takes a tap. */
  barred: LimitProblem | null;
  links?: LimitLinks; onClose: () => void;
}

type Step = { at: "home" } | { at: "review"; review: Review } | { at: "sending"; act: Act["do"] } | { at: "end"; act: Act["do"]; outcome: Outcome };

/** Whoever opens it calls `limits.chat(…).look()` with the tap. */
export function LimitPage(p: LimitPageProps) {
  // The same chat id on another desktop is another chat.
  return <One key={`${p.nodeId}/${p.chatId}`} {...p} />;
}

function One({ limits, nodeId, chatId, desktop, barred, links = {}, onClose }: LimitPageProps) {
  const [client] = useState(() => limits.at(nodeId)), view = useLimit(limits, nodeId, chatId);
  const [step, setStep] = useState<Step>({ at: "home" }), [asking, setAsking] = useState(false), [wrong, setWrong] = useState<LimitProblem | null>(null);
  const turn = useRef(0), here = useRef(true), now = useNow(), t: At = { desktop, now, clock };
  const { reading: r } = view;
  useEffect(() => {
    here.current = true;
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "background") return;
      // A review is about what was true when it was read: it doesn't outlive leaving the app.
      turn.current++; client.leave(); setAsking(false);
      setStep((x) => (x.at === "review" ? { at: "home" } : x));
    });
    return () => { here.current = false; turn.current++; sub.remove(); client.leave(); };
  }, [client]);
  // An answer that was on its way is told by `pending` afterwards, never by an end from before.
  const shut = !!barred || (view.stopped && !view.problem), wave = useRef(0);
  useLayoutEffect(() => { if (shut) { wave.current++; turn.current++; client.leave(); setAsking(false); setWrong(null); setStep({ at: "home" }); } }, [shut, client]);
  // What this phone may no longer see goes from the screen, the review included.
  useEffect(() => { if (!r) { turn.current++; setAsking(false); setStep((x) => (x.at === "review" ? { at: "home" } : x)); } }, [r]);

  async function ask(act: Act) {
    const mine = ++turn.current;
    setAsking(true); setWrong(null);
    const got = await client.review(chatId, act);
    if (mine !== turn.current) return;
    setAsking(false);
    if (got.ok) setStep({ at: "review", review: got.value }); else setWrong(got.problem);
  }
  async function send(review: Review) {
    const act = review.act.do, mine = wave.current;
    setStep({ at: "sending", act });
    const outcome = await client.apply(review, { confirmed: true });
    if (!here.current || mine !== wave.current) return;
    if ("now" in outcome && outcome.now) view.take(outcome.now); else view.again();
    setStep({ at: "end", act, outcome });
  }
  const home = () => { turn.current++; setAsking(false); setWrong(null); setStep({ at: "home" }); };
  const leaveTo = (f: () => void) => () => { onClose(); f(); };

  if (shut) return (
    <Page step="shut" title="Usage limit" where={desktop} first onBack={onClose}>
      <Note say tone={barred ? "bad" : undefined}>{barred ? sayProblem(barred, t) : `This phone's access on ${desktop} is back or has changed. Nothing was read since, and a review from before doesn't count.`}</Note>
      {!barred && <Button label="Look again" onPress={view.again} />}
    </Page>
  );
  if (step.at === "review") return <ReviewStep review={step.review} t={t} onBack={home} onYes={() => void send(step.review)} />;
  if (step.at === "sending") return <Page step="sending" title="Sending your answer" where={desktop} first onBack={onClose}><Note say>{`Reading the chat once more, then telling ${desktop}. Closing this page now can stop it only as long as nothing went out.`}</Note></Page>;
  if (step.at === "end") return <End outcome={step.outcome} act={step.act} t={t} onBack={home} onAgain={() => { home(); view.again(); }} />;

  const at = { nodeId: client.nodeId, chatId }, held = client.pending(chatId), can = !!r && !view.problem && !view.loading && !asking && !held;
  const doors = ([["Another login or agent", "See what it changes. It starts nothing now", links.onReviewLogin && (() => links.onReviewLogin!(at))], ["Queue", "Prompts that wait in this chat", links.onQueue && (() => links.onQueue!(at))],
    ["Usage", "What the logins have left", links.onUsage && (() => links.onUsage!(at))], ["Providers and accounts", "The logins on this desktop", links.onProviders && (() => links.onProviders!(client.nodeId))],
    ["Automations", "What else this chat waits for", links.onWaits && (() => links.onWaits!(at))]] as const).filter((x) => x[2]);
  return (
    <Page step="home" title="Usage limit" where={r?.title ? `${r.title}, on ${desktop}` : desktop} first onBack={onClose}>
      {!r && !view.problem && <Note say>{`Asking ${desktop} about this chat…`}</Note>}
      {view.problem && <Note say tone="bad">{`${sayProblem(view.problem, t)}${r ? ` This is how it was at ${clock(r.readAt)}.` : ""}`}</Note>}
      {r && <Now r={r} t={t} />}
      {held && <Note say tone="care">{sayProblem({ kind: "pending", message: "", until: held.until }, t)}</Note>}
      {wrong && <Note say tone="bad">{sayProblem(wrong, t)}</Note>}
      {asking && <Note say>{`Reading it once more on ${desktop}…`}</Note>}
      {r && <Answers client={client} r={r} can={can} onAsk={(act) => void ask(act)} />}
      {r && r.state.k !== "none" && r.state.k !== "busy" && r.state.k !== "retrying" && <There r={r} t={t} />}
      {r && <AtNext client={client} r={r} t={t} can={can} onAsk={(act) => void ask(act)} />}
      {doors.length > 0 && <View><Label>More about it</Label><Group>{doors.map(([title, sub, go], i) => <Row key={title} first={!i} title={title} sub={sub} onPress={leaveTo(go!)} />)}</Group></View>}
      <Button label={view.loading ? "Looking…" : "Look again"} disabled={view.loading || asking} onPress={() => { setWrong(null); view.again(); }} />
      {r && <Note>{`Read at ${clock(r.readAt)}. Looking again asks only ${desktop}, not Claude.`}</Note>}
    </Page>
  );
}

function Now({ r, t }: { r: Reading; t: At }) {
  const { c } = useLook(), of = useTone(), row = rowOf(r, t);
  return (
    <>
      <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
        <Txt size={18} w="700" color={row ? (row.asks ? c.ask : of(row.tone)) : c.txb}>{row?.title ?? (r.state.k === "busy" ? "This chat is busy" : "No usage limit here")}</Txt>
        {row && <Txt lead={1.45}>{row.line}</Txt>}
        {r.state.k === "waiting" && r.state.why && <Txt lead={1.45} color={c.txm}>{`The desktop says: ${r.state.why}`}</Txt>}
      </View>
      <View><Label>What happens by itself</Label>
        <Group>{byItself(r, t).map((x, i) => <Fact key={x} first={!i}>{x}</Fact>)}
          {(r.state.k === "waiting" || !!r.waits?.prompts) && <Fact>{queueLine(r)}</Fact>}</Group></View>
    </>
  );
}
function Answers({ client, r, can, onAsk }: { client: LimitClient; r: Reading; can: boolean; onAsk: (a: Act) => void }) {
  if (r.state.k !== "waiting") return null;
  const wait = client.cannot("wait", r), stay = client.cannot("stay", r);
  return (
    <View><Label>What you can do from here</Label>
      <View style={{ gap: 8 }}>
        {r.state.offers.length > 0 && <Button primary label="Review waiting for the reset" disabled={!can || !!wait} onPress={() => onAsk({ do: "wait" })} />}
        <Button label="Review keeping it stopped" disabled={!can || !!stay} onPress={() => onAsk({ do: "stay" })} />
        {[...new Set([r.state.offers.length ? wait : null, stay])].map((x) => x && <Note key={x}>{x}</Note>)}
        <Note>Nothing changes until you have seen the review and agreed. If you do nothing, it goes on as shown above.</Note>
      </View></View>
  );
}
function There({ r, t }: { r: Reading; t: At }) {
  const x = onDesktop(r, t);
  return (
    <View><Label>{x.title}</Label>
      <Group>{x.steps.map((s, i) => <Fact key={s} first={!i} name={`Step ${i + 1}`}>{s}</Fact>)}</Group>
      {!!x.why && <Note>{x.why}</Note>}</View>
  );
}
function AtNext({ client, r, t, can, onAsk }: { client: LimitClient; r: Reading; t: At; can: boolean; onAsk: (a: Act) => void }) {
  const why = client.cannot("next", r), narrower = (["ask", "wait"] as const).filter((p) => p !== r.next);
  if (r.agent !== null && r.agent !== "claude") return null;
  if (r.paired) return <View><Label>At this chat's next limit</Label><Note>{why ?? ""}</Note></View>;
  return (
    <View><Label>At this chat's next limit</Label>
      <Group><Fact first strong name="Set to">{nextName(r.next)}</Fact><Fact>{nextLine(r.next, t.desktop)}</Fact></Group>
      {why ? <Note>{why}</Note> : <><View style={{ gap: 8, paddingTop: 8 }}>{narrower.map((policy) => <Button key={policy} label={`Review ${nextName(policy)}`} disabled={!can} onPress={() => onAsk({ do: "next", policy })} />)}</View>
        {r.next !== "auto" && <Note>{`Switching by itself is set only on ${t.desktop}, because the phone can't show which logins it would use.`}</Note>}</>}</View>
  );
}

function ReviewStep({ review, t, onBack, onYes }: { review: Review; t: At; onBack: () => void; onYes: () => void }) {
  const w = reviewWords(review, t), sent = useRef(false);
  return (
    <Page step="review" title={w.title} where={`${review.seen.title}, on ${t.desktop}`} first={false} onBack={onBack}
      foot={<Buttons><Button grow label="Cancel" onPress={onBack} /><Button grow primary label={w.button} onPress={() => { if (!sent.current) { sent.current = true; onYes(); } }} /></Buttons>}>
      <Cares of={w.cares} />
      <Group>{w.facts.map(([k, v], i) => <Fact key={k} first={!i} strong={k === "Now" || k === "After"} name={k}>{v}</Fact>)}</Group>
    </Page>
  );
}
function End({ outcome, act, t, onBack, onAgain }: { outcome: Outcome; act: Act["do"]; t: At; onBack: () => void; onAgain: () => void }) {
  const w = outcomeWords(outcome, act, t), of = useTone(), { c } = useLook();
  return (
    <Page step={`end:${outcome.state}`} title="Your answer" where={t.desktop} first={false} onBack={onBack}
      foot={<Button primary label={outcome.state === "done" ? "Back to the chat's limit" : "Look again"} onPress={outcome.state === "done" ? onBack : onAgain} />}>
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Txt size={18} w="700" color={w.tone === "quiet" ? c.txb : of(w.tone)}>{w.title}</Txt>
        <Txt lead={1.45}>{w.body}</Txt>
      </View>
    </Page>
  );
}
