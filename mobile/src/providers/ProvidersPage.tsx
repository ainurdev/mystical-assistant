/* One desktop's provider accounts. Nothing changes on a tap: a tap reads the desktop again and opens
   the review, the review's button sends once, and the last page says what the desktop has then. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, View } from "react-native";
import {
  accountName, agentName, AGENTS, agentsIn, endingOf, FIRST_READ, fixed, ON_DESKTOP, reviewOf, sayProblem, stateOf, whyFixed, worthRetry,
  type Account, type Act, type Board, type Plan, type ProvidersBook, type ProvidersProblem,
} from "../../../shared/providers/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook, type Machine } from "../sidebar";
import { Again, Buttons, Cares, Fact, Note, Page, Row, useTone } from "./parts";

/** Other parts of the app this page leads to. Each gets the desktop's id. Leave one out and its row isn't drawn. */
export interface ProvidersLinks {
  /** #74: which profile runs on which account. */
  profiles?: (machineId: string) => void;
  /** #77: what the accounts have left. It asks the providers only from its own button. */
  usage?: (machineId: string) => void;
}
type Spot = { at: "home" } | { at: "desktop" } | { at: "account"; key: string };
const HOME: Spot = { at: "home" };

export function ProvidersPage({ machine, book, links = {}, onClose }: { machine: Machine; book: ProvidersBook; links?: ProvidersLinks; onClose: () => void }) {
  const id = machine.id, where = `${machine.name} (${id.slice(0, 6)})`;
  useSyncExternalStore(book.subscribe, book.version);
  const { board, at, problem, loading } = book.get(id), act = book.act(id);
  const [spot, setSpot] = useState<Spot>(HOME), [plan, setPlan] = useState<Plan | null>(null), [ending, setEnding] = useState(false);
  const [asking, setAsking] = useState(false), [wrong, setWrong] = useState<ProvidersProblem | null>(null);
  const turn = useRef(0), busy = useRef(false);
  useEffect(() => { busy.current = !!plan || asking; }, [plan, asking]);
  useEffect(() => {
    // It asks who answers and this phone's access, and never reads the accounts: leaving took the yes to that away.
    void book.open(id);
    const sub = AppState.addEventListener("change", (s) => {
      // A review is about what was true when it was read: it doesn't outlive leaving the app.
      if (s === "background") { turn.current++; book.leave(); if (busy.current) setWrong({ kind: "left", message: "" }); setAsking(false); setPlan(null); }
    });
    // Closed: nobody would hear of the app being left any more, so what isn't sent yet stays here.
    return () => { turn.current++; sub.remove(); book.leave(); };
  }, [book, id]);
  useEffect(() => { if (!board) { turn.current++; setPlan(null); setAsking(false); } }, [board]);   // nor does a review come back by itself

  const go = (to: Spot) => { turn.current++; setAsking(false); setWrong(null); setSpot(to); };
  const open = act?.phase === "sending" || act?.phase === "unsure";
  async function ask(a: Account) {
    if (a.slot === null) return;
    if (open) return setEnding(true);
    const mine = ++turn.current;
    setAsking(true); setWrong(null);
    const got = await book.prepare(id, { slot: a.slot, on: a.state === "off" });
    if (mine !== turn.current) return;
    setAsking(false);
    if (got.ok) setPlan(got.value); else setWrong(got.problem);
  }
  function send(p: Plan) {
    setPlan(null);
    if (book.send(p, { confirmed: true, account: true })) setEnding(true); else setWrong({ kind: "left", message: "" });
  }
  const settle = () => { book.settle(id); setEnding(false); };

  if (ending && act) return <Ended act={act} where={where} onBack={() => (act.phase === "done" || act.phase === "failed" ? settle() : setEnding(false))} onSettle={settle} onLook={() => void book.look(id)} />;
  // What this phone may no longer see goes from the screen too, the review included.
  if (plan && board) return <Review plan={plan} where={where} onBack={() => setPlan(null)} onYes={() => send(plan)} />;

  const one = spot.at === "account" ? board?.accounts.find((a) => a.key === spot.key) : undefined;
  const page = spot.at === "account" && !one ? "home" : spot.at, can = !!board && !problem && !loading && !asking;
  return (
    <Page step={page === "account" ? one!.key : page} title={page === "desktop" ? "Only on the desktop" : one ? accountName(one) : "Providers and accounts"} where={where} first={page === "home"} onBack={() => (page === "home" ? onClose() : go(HOME))}
      foot={page === "home" ? undefined : <Button label="Back to the accounts" onPress={() => go(HOME)} />}>
      {page !== "desktop" && problem?.kind === "ask" && <First name={machine.name} onYes={() => { book.allow(id); void book.open(id); }} />}
      {page !== "desktop" && problem && problem.kind !== "ask" && <Again show={!loading && worthRetry(problem)} onPress={() => void book.open(id)}>{board ? `${sayProblem(problem, machine.name)} This is how it was at ${clock(at)}. Changes wait until it answers.` : sayProblem(problem, machine.name)}</Again>}
      {page !== "desktop" && !board && !problem && <Note say>{`Reading the accounts of ${machine.name}…`}</Note>}
      {asking && <Note say>{`Reading it once more on ${machine.name}…`}</Note>}
      {wrong && <Note say tone="bad">{sayProblem(wrong, machine.name)}</Note>}
      {page === "home" && <Home board={board} name={machine.name} act={act} links={links} id={id} onAct={() => setEnding(true)} onGo={go} />}
      {page === "account" && one && <One a={one} can={can} open={open} links={links} id={id} onAsk={() => void ask(one)} />}
      {page === "desktop" && <OnDesktop name={machine.name} />}
    </Page>
  );
}

const clock = (ms: number): string => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** The first read can save a setting on the desktop, so it is a person's to ask for. */
function First({ name, onYes }: { name: string; onYes: () => void }) {
  return (
    <>
      <Txt size={18} w="700" accessibilityRole="header">{FIRST_READ.title}</Txt>
      <Txt lead={1.45}>{FIRST_READ.names(name)}</Txt>
      <Txt lead={1.45}>{FIRST_READ.body(name)}</Txt>
      <Note>{FIRST_READ.more(name)}</Note>
      <Button primary label={FIRST_READ.button(name)} onPress={onYes} />
    </>
  );
}

function Home({ board, name, act, links, id, onAct, onGo }: { board: Board | null; name: string; act: Act | null; links: ProvidersLinks; id: string; onAct: () => void; onGo: (s: Spot) => void }) {
  const row = (a: Account, i: number) => {
    const s = stateOf(a);
    return <Row key={a.key} first={!i} title={accountName(a)} value={s.word} tone={s.tone} sub={a.state === "spent" ? s.about : a.slot === 1 ? "The machine's own login" : a.reviewer ? "Used for reviews" : undefined} onPress={() => onGo({ at: "account", key: a.key })} />;
  };
  const end = act && endingOf(act);
  return (
    <>
      {end && <View><Label>Your last change</Label><Group><Row first title={end.title} sub={end.body} tone={end.tone} onPress={onAct} /></Group></View>}
      {board && (
        <>
          <Note>{`These accounts live on ${name} and serve every project there. Its sign-ins never come to this phone.`}</Note>
          <View><Label>Claude</Label>
            <Group>{board.accounts.filter((a) => a.slot !== null).map(row)}</Group>
            <Note>All Claude logins on one desktop share the same chats, so a chat can go on with another one.</Note></View>
          {agentsIn(board.accounts).map((agent) => (
            <View key={agent}><Label>{agentName(agent)}</Label><Group>{board.accounts.filter((a) => a.agent === agent).map(row)}</Group>
              {Object.hasOwn(AGENTS, agent) && <Note>{AGENTS[agent]!.signIn}</Note>}</View>
          ))}
          <Note>An agent that isn't installed and has no saved account isn't listed. What an agent can do is shown in its chats.</Note>
        </>
      )}
      <Doors links={links} id={id} />
      <View><Label>On the desktop itself</Label>
        <Group><Row first title="Automatic switching and fallback order" value="Not shown" sub="Set on the desktop. Why, and where" onPress={() => onGo({ at: "desktop" })} />
          <Row title="Sign in, add, test or remove" sub="How to do it on the desktop" onPress={() => onGo({ at: "desktop" })} /></Group></View>
    </>
  );
}
function Doors({ links, id }: { links: ProvidersLinks; id: string }) {
  const { profiles, usage } = links;
  return !profiles && !usage ? null : (
    <View><Label>More of this desktop</Label>
      <Group>
        {profiles && <Row first title="Profiles" sub="Which account new chats use" onPress={() => profiles(id)} />}
        {usage && <Row first={!profiles} title="Usage" sub="What the accounts have left" onPress={() => usage(id)} />}
      </Group></View>
  );
}

function One({ a, can, open, links, id, onAsk }: { a: Account; can: boolean; open: boolean; links: ProvidersLinks; id: string; onAsk: () => void }) {
  const s = stateOf(a), why = whyFixed(a), claude = a.slot !== null;
  return (
    <>
      <Group>
        <Fact first strong name="Now">{`${s.word}. ${s.about}`}</Fact>
        <Fact name="Serves">Every project on this desktop</Fact>
        <Fact name="Whose login it is">{a.hidden ? "Its name isn't shown: it looks like an email, a link or a key." : claude ? a.label ? "The desktop sends only the name before the @, or the name given to it there. Two logins can share it, so go by its number too." : "The desktop didn't say." : a.label ? "The name given to it on the desktop. Mystical doesn't know whose account it is." : "Mystical doesn't know whose account it is."}</Fact>
        <Fact name="Conversations">{claude ? "Shared with every other Claude login on this desktop" : "Kept with this account. Another account can't go on with them"}</Fact>
        <Fact name="Reviews">{a.reviewer ? "Used for reviews on this desktop" : "Not used for reviews"}</Fact>
      </Group>
      {why ? <Note>{why}</Note> : (
        <>
          <Button primary label={open ? "An earlier change is still open" : a.state === "off" ? "Review turning it on" : "Review turning it off"} disabled={!can && !open} onPress={onAsk} />
          <Note>Nothing changes until you have seen the review and agreed.</Note>
        </>
      )}
      {a.state === "signed_out" && <Cares of={[ON_DESKTOP[2]!.how]} />}
      {fixed(a) === "agent" && <Doors links={{ profiles: links.profiles }} id={id} />}
    </>
  );
}

function OnDesktop({ name }: { name: string }) {
  return (
    <>
      <Note>{`These can only be done on ${name} itself, in Mystical's dashboard there.`}</Note>
      {ON_DESKTOP.map((x) => <View key={x.what}><Label>{x.what}</Label><Group><Fact first name="Why not here">{x.why}</Fact><Fact name="There">{x.how}</Fact></Group></View>)}
    </>
  );
}

function Review({ plan, where, onBack, onYes }: { plan: Plan; where: string; onBack: () => void; onYes: () => void }) {
  const r = reviewOf(plan), [second, setSecond] = useState(false), sent = useRef(false);
  return (
    <Page step="review" title={r.title} where={where} first={false} onBack={onBack}
      foot={<Buttons><Button grow label="Cancel" onPress={onBack} /><Button grow primary label={r.button} disabled={!second} onPress={() => { if (second && !sent.current) { sent.current = true; onYes(); } }} /></Buttons>}>
      {/* First: below the facts it would start under the fold on a small phone. */}
      <Cares of={r.cares} />
      <Group>{r.facts.map(([k, v], i) => <Fact key={k} first={!i} strong={k === "Now" || k === "After"} name={k}>{v}</Fact>)}</Group>
      <Group><PickRow first kind="switch" label={r.second} on={second} onPress={() => setSecond(!second)} /></Group>
    </Page>
  );
}

function Ended({ act, where, onBack, onSettle, onLook }: { act: Act; where: string; onBack: () => void; onSettle: () => void; onLook: () => void }) {
  const e = endingOf(act), of = useTone(), { c } = useLook(), unsure = act.phase === "unsure";
  return (
    <Page step={`ended:${act.phase}`} title={accountName(act.plan.login)} where={where} first={false} onBack={onBack}
      foot={act.phase === "sending" ? undefined : unsure
        ? <Buttons><Button grow label={act.fate ? "I've seen it" : "I'll check there myself"} disabled={act.looking} onPress={onSettle} /><Button grow primary label={act.fate || act.trouble ? "Look again" : "Look what it is now"} disabled={act.looking} onPress={onLook} /></Buttons>
        : <Buttons><Button grow primary label="Done" onPress={onSettle} /></Buttons>}>
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Txt size={18} w="700" color={e.tone === "quiet" ? c.txb : of(e.tone)}>{e.title}</Txt>
        <Txt lead={1.45}>{e.body}</Txt>
      </View>
      {unsure && <Note>No other login on this desktop can be changed from here until you close this with the button below, and for a few minutes after it was sent: it could still arrive.</Note>}
    </Page>
  );
}
