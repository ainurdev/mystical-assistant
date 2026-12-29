/* One background command. How it stands and what happens by itself come first, then what can be done from
   here. A tap reads it again and opens a review; the review's button sends once. It stands over the chat,
   outside its list, so a row that scrolls away doesn't take it along. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import {
  byItself, commandName, onDesktop, outcomeWords, reviewWords, sayProblem, shutOut, stateLine,
  type Act, type At, type BackgroundClient, type BackgroundProblem, type CommandRef, type Outcome, type Reading, type Review,
} from "../../../shared/backgroundControls/index.ts";
import { Button, Group, Label, Txt, useLook } from "../sidebar";
import { Buttons, Cares, clock, Fact, Note, Page, useNow, useTone } from "./parts";

export interface BackgroundPageProps {
  /** One for each desktop, kept, not made in a render. */
  client: BackgroundClient;
  /** The desktop's name, told apart from another one of that name. */
  desktop: string;
  /** From `ManageBackground`. */
  command: CommandRef;
  /** Changes when the chat's turn changes state. The page then reads again. */
  news?: string;
  onClose: () => void;
}
type Step = { at: "home" } | { at: "review"; review: Review } | { at: "sending" } | { at: "end"; act: Act; outcome: Outcome };

export function BackgroundPage(p: BackgroundPageProps) {
  const { nodeId, chatId, jobId, place } = p.command;
  return p.client.nodeId === nodeId ? <One key={`${nodeId}/${chatId}/${jobId}/${place}`} {...p} /> : null;
}

function One({ client, desktop, command, news, onClose }: BackgroundPageProps) {
  const [step, setStep] = useState<Step>({ at: "home" }), [r, setR] = useState<Reading | null>(null), [bad, setBad] = useState<BackgroundProblem | null>(null);
  const [loading, setLoading] = useState(true), [asking, setAsking] = useState(false), [wrong, setWrong] = useState<BackgroundProblem | null>(null);
  /** Numbers the reads and the reviews: an answer to an older one is dropped. */
  const reads = useRef(0), asks = useRef(0), here = useRef(true), now = useNow(), t: At = { desktop, now, clock };

  const again = useCallback(() => {
    const mine = ++reads.current;
    setLoading(true);
    void client.read(command).then((got) => {
      if (mine !== reads.current) return;
      setLoading(false);
      if (got.ok) { setR(got.value); setBad(null); return; }
      setBad(got.problem);
      if (!shutOut(got.problem)) return;
      // What this phone may no longer see goes from the screen, the review included.
      setR(null); asks.current++; setAsking(false);
      setStep((x) => (x.at === "review" ? { at: "home" } : x));
    });
  }, [client, command]);
  useEffect(() => { again(); return () => { reads.current++; }; }, [again, news]);
  useEffect(() => {
    here.current = true;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") again();
      if (s !== "background") return;
      // A review is about what was true when it was read: it doesn't outlive leaving the app.
      reads.current++; asks.current++; client.leave(); setAsking(false);
      setStep((x) => (x.at === "review" ? { at: "home" } : x));
    });
    return () => { here.current = false; asks.current++; sub.remove(); client.leave(); };
  }, [client, again]);

  async function ask(act: Act) {
    const mine = ++asks.current;
    setAsking(true); setWrong(null);
    const got = await client.review(command, act);
    if (mine !== asks.current) return;
    setAsking(false);
    if (got.ok) setStep({ at: "review", review: got.value }); else setWrong(got.problem);
  }
  async function send(review: Review) {
    setStep({ at: "sending" });
    const outcome = await client.apply(review, { confirmed: true });
    if (!here.current) return;
    if ("now" in outcome && outcome.now) { reads.current++; setLoading(false); setR(outcome.now); setBad(null); } else again();
    setStep({ at: "end", act: review.act, outcome });
  }
  const home = () => { asks.current++; setAsking(false); setWrong(null); setStep({ at: "home" }); };

  if (step.at === "review") return <ReviewStep review={step.review} t={t} onBack={home} onYes={() => void send(step.review)} />;
  if (step.at === "sending") return <Page step="sending" title="Sending your answer" where={desktop} first onBack={onClose}><Note say>{`Reading it once more, then telling ${desktop}. Closing this page can stop it only as long as nothing went out.`}</Note></Page>;
  if (step.at === "end") return <End act={step.act} outcome={step.outcome} t={t} onBack={home} onAgain={() => { home(); again(); }} />;

  const can = !!r && !bad && !loading && !asking, head = r ? stateLine(r, client.asked(command)) : null;
  return (
    <Page step="home" title={r ? commandName(r.command) : "Background command"} where={r?.title ? `${r.title}, on ${desktop}` : desktop} first onBack={onClose}>
      {!r && !bad && <Note say>{`Asking ${desktop} about this command…`}</Note>}
      {bad && <Note say tone={bad.kind === "over" ? "care" : "bad"}>{`${sayProblem(bad, t)}${r && bad.kind !== "over" ? ` This is how it was at ${clock(r.readAt)}.` : ""}`}</Note>}
      {head && bad?.kind !== "over" && <Now {...head} />}
      {wrong && <Note say tone="bad">{sayProblem(wrong, t)}</Note>}
      {asking && <Note say>{`Reading it once more on ${desktop}…`}</Note>}
      {r && bad?.kind !== "over" && <Actions client={client} r={r} can={can} t={t} onAsk={(act) => void ask(act)} />}
      {r?.command.state === "running" && bad?.kind !== "over" && (
        <View><Label>What happens by itself</Label><Group>{byItself(r).map((x, i) => <Fact key={x} first={!i}>{x}</Fact>)}</Group></View>
      )}
      {(wrong || bad) && (wrong ?? bad)!.kind !== "over" && (
        <View><Label>{`On ${desktop}`}</Label><Group>{onDesktop(t).map((x, i) => <Fact key={x} first={!i} name={`Step ${i + 1}`}>{x}</Fact>)}</Group></View>
      )}
      <Button label={loading ? "Looking…" : "Look again"} disabled={loading || asking} onPress={() => { setWrong(null); again(); }} />
      {r && <Note>{`Read at ${clock(r.readAt)}.`}</Note>}
    </Page>
  );
}

function Now({ title, line, tone }: ReturnType<typeof stateLine>) {
  const { c } = useLook(), of = useTone();
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
      <Txt size={18} w="700" color={tone === "quiet" ? c.txb : of(tone)}>{title}</Txt>
      <Txt lead={1.45}>{line}</Txt>
    </View>
  );
}

function Actions({ client, r, can, t, onAsk }: { client: BackgroundClient; r: Reading; can: boolean; t: At; onAsk: (a: Act) => void }) {
  if (r.command.state !== "running") return null;
  const flip: Act = { do: "notice", on: !r.command.notice }, noStop = client.cannot({ do: "stop" }, r), noFlip = client.cannot(flip, r);
  const held = client.pending(r.ref, "notice"), stopHeld = client.pending(r.ref, "stop");
  return (
    <View><Label>What you can do from here</Label>
      <View style={{ gap: 8 }}>
        <Button label="Review stopping it" disabled={!can || !!noStop || !!stopHeld} onPress={() => onAsk({ do: "stop" })} />
        <Button label={flip.on ? "Review a message if the wait runs out" : "Review turning the message off"} disabled={!can || !!noFlip || !!held} onPress={() => onAsk(flip)} />
        {[...new Set([noStop, noFlip])].map((x) => x && <Note key={x}>{x}</Note>)}
        {held && <Note tone="care">{sayProblem({ kind: "pending", message: "", until: held.until }, t)}</Note>}
        <Note>Nothing changes until you have seen the review and agreed.</Note>
      </View></View>
  );
}

function ReviewStep({ review, t, onBack, onYes }: { review: Review; t: At; onBack: () => void; onYes: () => void }) {
  const w = reviewWords(review, t), sent = useRef(false);
  return (
    <Page step="review" title={w.title} where={review.seen.title ? `${review.seen.title}, on ${t.desktop}` : t.desktop} first={false} onBack={onBack}
      foot={<Buttons><Button grow label="Cancel" onPress={onBack} /><Button grow primary label={w.button} onPress={() => { if (!sent.current) { sent.current = true; onYes(); } }} /></Buttons>}>
      <Cares of={w.cares} />
      <Group>{w.facts.map(([k, v], i) => <Fact key={k} first={!i} name={k}>{v}</Fact>)}</Group>
    </Page>
  );
}
function End({ outcome, act, t, onBack, onAgain }: { outcome: Outcome; act: Act; t: At; onBack: () => void; onAgain: () => void }) {
  const w = outcomeWords(outcome, act, t), { c } = useLook(), of = useTone(), done = outcome.state === "done";
  return (
    <Page step={`end:${outcome.state}`} title="Your answer" where={t.desktop} first={false} onBack={onBack}
      foot={<Button primary label={done ? "Back to the command" : "Look again"} onPress={done ? onBack : onAgain} />}>
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Txt size={18} w="700" color={w.tone === "quiet" ? c.txb : of(w.tone)}>{w.title}</Txt>
        <Txt lead={1.45}>{w.body}</Txt>
      </View>
    </Page>
  );
}
