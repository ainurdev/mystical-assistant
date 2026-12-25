/* One desktop's settings. Nothing changes on a tap: a tap reads the desktop again and opens the
   review, the review's button sends once, and the last page says what the desktop answered. */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState, View } from "react-native";
import {
  AWAY_MAX, endingOf, EXTRA_GROUPS, extrasIn, EXTRAS, fault, GIT_LIMITS, GIT_STAYS, GIT_WHY, GIT_WORDS, hoursWords, nameOf, ON_DESKTOP, reviewOf, SAVER_MODES, SAVER_WORDS, SAVERS, sayProblem, targetOf, trialWords, worthRetry,
  type Act, type Board, type Change, type Hours, type PartName, type Parts, type Plan, type SettingsBook, type SettingsProblem, type SettingsResult,
} from "../../../shared/settings/index.ts";
import { Button, Group, Label, PickRow, Txt, useLook, type Machine } from "../sidebar";
import { Again, Buttons, Cares, Field, Note, Page, Row } from "./parts";
import type { HubLinks } from "./SettingsHub";

export type Spot = "home" | "notify" | "extras" | "savers" | "git" | "desktop";
/** Shut by what this phone was told: only a press asks again, not coming back to the app. */
const shutBy = (p: SettingsProblem | null): boolean => !!p && ["access", "refused", "not_paired", "wrong_machine", "address"].includes(p.kind);
const TITLES: Record<Spot, string> = { home: "Settings", notify: "Quiet hours", extras: "AI extras", savers: "Savers", git: "Agents and Git", desktop: "Only on the desktop" };
/** What is typed, and what the desktop had when the typing began. */
interface Drafts { hours?: { from: Hours; to: Hours }; away?: { from: number; text: string } }

export function DesktopSettings({ machine, book, links, start = "home", onClose }: { machine: Machine; book: SettingsBook; links: HubLinks; /** The page it opens at. */ start?: Spot; onClose: () => void }) {
  const id = machine.id, where = `${machine.name} (${id.slice(0, 6)})`;
  useSyncExternalStore(book.subscribe, book.version);
  const { board, at, problem, loading } = book.get(id);
  const [spot, setSpot] = useState<Spot>(start), [plan, setPlan] = useState<Plan | null>(null), [target, setTarget] = useState<string | null>(null);
  const [asking, setAsking] = useState(false), [wrong, setWrong] = useState<SettingsProblem | null>(null), [drafts, setDrafts] = useState<Drafts>({});
  const turn = useRef(0);
  useEffect(() => {
    void book.open(id);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active" && !shutBy(book.get(id).problem)) void book.open(id); });
    return () => { turn.current++; sub.remove(); };
  }, [book, id]);

  useEffect(() => { if (!board) { setPlan(null); setDrafts({}); } }, [board]);   // nor does a review come back by itself

  const go = (to: Spot) => { turn.current++; setAsking(false); setWrong(null); setSpot(to); };
  const ended = target === null ? null : book.act(id, target);
  // What this phone may no longer see goes from the screen too, the review included.
  const page: Spot = board ? spot : spot === "desktop" ? spot : "home", review = board ? plan : null, can = !!board && !problem && !asking;

  async function ask(change: Change) {
    const open = book.act(id, targetOf(change));
    if (open?.phase === "sending" || open?.phase === "unsure") return setTarget(open.plan.target);
    const mine = ++turn.current;
    setAsking(true); setWrong(null);
    const got = await book.prepare(id, change);
    if (mine !== turn.current) return;
    setAsking(false);
    if (got.ok) setPlan(got.value); else setWrong(got.problem);
  }
  function send(p: Plan) {
    setPlan(null); setTarget(p.target);
    void book.send(p, { confirmed: true })?.then((a) => {
      if (a.phase === "done" && a.done.kept) setDrafts((d) => (p.change.what === "hours" ? { ...d, hours: undefined } : p.change.what === "away" ? { ...d, away: undefined } : d));
    });
  }

  if (ended && target) return <Ended act={ended} where={where} onBack={() => { if (ended.phase === "done" || ended.phase === "failed") book.settle(id, target); setTarget(null); }}
    onSettle={() => { book.settle(id, target); setTarget(null); void book.open(id); }} onLook={() => void book.look(id, target)} />;
  if (review) return <Review key={review.target} plan={review} where={where} onBack={() => setPlan(null)} onYes={() => send(review)} />;

  const p = board?.parts, back = () => (page === "home" ? onClose() : go("home"));
  return (
    <Page step={page} title={TITLES[page]} where={where} first={page === "home"} onBack={back} after={page === "desktop" || page === "git"}
      foot={(page === "desktop" || page === "git") && <Button label="Back to the settings" onPress={back} />}>
      {problem && <Again show={!loading && (worthRetry(problem) || problem.kind === "access")} onPress={() => void book.open(id)}>{board ? `${sayProblem(problem, machine.name).replace(/ Nothing was changed\.$/, "")} This is how it was at ${clock(at)}. Changes wait until it answers.` : sayProblem(problem, machine.name).replace(/ Nothing was changed\.$/, "")}</Again>}
      {!board && !problem && <Note say>{`Reading the settings of ${machine.name}…`}</Note>}
      {asking && <Note say>{`Reading it once more on ${machine.name}…`}</Note>}
      {wrong && board && <Note say tone="bad">{sayProblem(wrong, machine.name)}</Note>}
      {page === "home" && <Home board={board} acts={book.acts(id)} links={links} id={id} onAct={setTarget} onGo={go} />}
      {p && page === "notify" && <Of part={p.notify} name={machine.name}>{(n) => <Notify now={n} can={can} drafts={drafts} onDrafts={setDrafts} onAsk={ask} automations={links.automations && (() => links.automations!(id))} />}</Of>}
      {p && page === "extras" && <Of part={p.extras} name={machine.name}>{(all) => <Extras all={all} experimental={board.experimental} can={can} onAsk={ask} />}</Of>}
      {p && page === "savers" && <Of part={p.savers} name={machine.name}>{(all) => <Savers all={all} can={can} onAsk={ask} />}</Of>}
      {p && page === "git" && <Of part={p.git} name={machine.name}>{(g) => <GitShown now={g} />}</Of>}
      {page === "desktop" && (
        <>
          <Note>{`These can only be changed on ${machine.name} itself.`}</Note>
          <Group>{ON_DESKTOP.map(([name, why], i) => <Row key={name} first={!i} title={name} sub={why} />)}</Group>
        </>
      )}
    </Page>
  );
}

const clock = (ms: number): string => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
function Of<T>({ part, name, children }: { part: SettingsResult<T>; name: string; children: (v: T) => ReactNode }) {
  return part.ok ? <>{children(part.value)}</> : <Note tone="bad">{sayProblem(part.problem, name)}</Note>;
}

function Home({ board, acts, links, id, onAct, onGo }: { board: Board | null; acts: Act[]; links: HubLinks; id: string; onAct: (t: string) => void; onGo: (s: Spot) => void }) {
  const p = board?.parts;
  const row = <K extends PartName>(k: K, spot: Spot, say: (v: Parts[K]) => string, first = false) => {
    const got = p![k] as SettingsResult<Parts[K]>;
    return <Row first={first} title={TITLES[spot]} sub={got.ok ? say(got.value) : got.problem.kind === "unavailable" ? "This desktop doesn't have it" : "Couldn't be read"} onPress={got.ok ? () => onGo(spot) : undefined} />;
  };
  const own: readonly (readonly [Exclude<keyof HubLinks, "more">, string, string])[] = [["connection", "Connection", "Its address, this phone's access, unpairing"], ["profiles", "Profiles", "Agent, model and effort for new chats"], ["automations", "Automations and notices", "What runs by itself, and what you hear of"], ["usage", "Usage", "Limits of its logins, and what was used"]];
  const doors = own.flatMap(([k, label, sub]) => { const f = links[k]; return f ? [{ key: k as string, label, sub, open: () => f(id) }] : []; }).concat((links.more ?? []).map((m) => ({ key: `more:${m.key}`, label: m.label, sub: m.sub, open: () => m.onOpen(id) })));
  return (
    <>
      {acts.length > 0 && (
        <View><Label>Your last changes</Label>
          <Group>{acts.map((a, i) => { const e = endingOf(a); return <Row key={a.plan.target} first={!i} title={nameOf(a.plan)} sub={e.title} tone={e.tone === "quiet" ? undefined : e.tone} onPress={() => onAct(a.plan.target)} />; })}</Group></View>
      )}
      {p && (
        <View><Label>Preferences</Label>
          <Group>
            {row("notify", "notify", (n) => (n.quietOn ? hoursWords(n.hours) : `Off. Set to ${n.hours.from} to ${n.hours.to}`), true)}
            {row("extras", "extras", (x) => `${x.filter((e) => e.on).length} of ${x.length} on`)}
            {row("savers", "savers", (x) => x.map((s) => `${SAVERS[s.key]?.name ?? s.label}: ${SAVER_WORDS[s.mode].label.toLowerCase()}`).join(". "))}
            {row("git", "git", (g) => `${GIT_WORDS[g.level].label}. Only shown here`)}
          </Group></View>
      )}
      {doors.length > 0 && <View><Label>More of this desktop</Label><Group>{doors.map((d, i) => <Row key={d.key} first={!i} title={d.label} sub={d.sub} onPress={d.open} />)}</Group></View>}
      <View><Label>On the desktop itself</Label>
        <Group>
          {board && <Row first title="Experimental" value={board.experimental === null ? "Not known" : board.experimental ? "On" : "Off"} sub="Only shown here" />}
          <Row first={!board} title="Only on the desktop" sub="What this app leaves there, and why" onPress={() => onGo("desktop")} />
        </Group></View>
    </>
  );
}

const sameHours = (a: Hours, b: Hours) => a.from === b.from && a.to === b.to && a.needs === b.needs;
function Notify({ now, can, drafts, onDrafts, onAsk, automations }: { now: Parts["notify"]; can: boolean; drafts: Drafts; onDrafts: (d: Drafts) => void; onAsk: (c: Change) => void; automations?: () => void }) {
  const h = drafts.hours ?? { from: now.hours, to: now.hours }, a = drafts.away ?? { from: now.awayMin, text: String(now.awayMin) };
  const typed = (to: Partial<Hours>) => onDrafts({ ...drafts, hours: { from: h.from, to: { ...h.to, ...to } } });
  const hours: Change = { what: "hours", from: h.from, to: h.to }, away: Change = { what: "away", from: a.from, to: /^\d{1,3}$/.test(a.text.trim()) ? Number(a.text) : NaN };
  // Changed there while something was typed here: the person says first which one to go on from.
  const hoursMoved = !!drafts.hours && !sameHours(h.from, now.hours), awayMoved = !!drafts.away && a.from !== now.awayMin;
  const dirty = !sameHours(h.from, h.to), hoursBad = dirty ? fault(hours) : null, awayDirty = a.text.trim() !== String(a.from), awayBad = awayDirty ? fault(away) : null;
  return (
    <>
      <Note>{now.quietOn ? "Quiet hours are on. This desktop holds its messages back between these times, by its own clock." : "Quiet hours are off, so these times do nothing until they are turned on."}</Note>
      {automations && <View style={{ alignItems: "flex-start" }}><Button label={now.quietOn ? "Turn them off in Automations and notices" : "Turn them on in Automations and notices"} onPress={automations} /></View>}
      {hoursMoved && <Moved now={hoursWords(now.hours)} onTake={() => onDrafts({ ...drafts, hours: undefined })} />}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Field label="From (24-hour time)" value={h.to.from} maxLength={5} keyboardType="numbers-and-punctuation" onChange={(from) => typed({ from })} />
        <Field label="Until" value={h.to.to} maxLength={5} keyboardType="numbers-and-punctuation" onChange={(to) => typed({ to })} />
      </View>
      <Group><PickRow first kind="switch" label="Let through what needs you" sub="A question or an approval still comes during quiet hours" on={h.to.needs} onPress={() => typed({ needs: !h.to.needs })} /></Group>
      {hoursBad && <Note say tone="bad">{hoursBad}</Note>}
      <Button primary label="Review the quiet hours" disabled={!can || !dirty || !!hoursBad || hoursMoved} onPress={() => onAsk(hours)} />
      <Label>When you count as away</Label>
      <Note>Some messages go to Telegram only when nobody is at the desktop. This is how long it waits before it decides that.</Note>
      {awayMoved && <Moved now={`${now.awayMin} minutes`} onTake={() => onDrafts({ ...drafts, away: undefined })} />}
      <Field label={`Minutes, from 1 to ${AWAY_MAX}`} value={a.text} maxLength={3} keyboardType="number-pad" wrong={awayBad} onChange={(text) => onDrafts({ ...drafts, away: { from: a.from, text } })} />
      <Button primary label="Review the minutes" disabled={!can || !awayDirty || !!awayBad || awayMoved} onPress={() => onAsk(away)} />
    </>
  );
}
function Moved({ now, onTake }: { now: string; onTake: () => void }) {
  return <View style={{ gap: 8 }}><Cares of={[`This was changed on the desktop while you were typing. It is now: ${now}`]} /><Buttons><Button label="Start from what it is now" onPress={onTake} /></Buttons></View>;
}

function Extras({ all, experimental, can, onAsk }: { all: Parts["extras"]; experimental: boolean | null; can: boolean; onAsk: (c: Change) => void }) {
  const newer = extrasIn(all, null);
  return (
    <>
      <Note>Small jobs this desktop gives a model besides your chats. They count towards its logins' usage.</Note>
      {EXTRA_GROUPS.map(([g, name, about]) => {
        const rows = extrasIn(all, g);
        return rows.length > 0 && (
          <View key={g} style={{ gap: 4 }}><Label>{name}</Label><Note>{about}</Note>
            <Group>{rows.map((x, i) => {
              const w = EXTRAS[x.key]!;
              return <Row key={x.key} first={!i} title={w.name} value={x.on ? "On" : "Off"} sub={`${w.does}${w.lab && experimental === false ? " Needs Experimental, which is off." : ""}`} hint={`Opens a review to turn it ${x.on ? "off" : "on"}`}
                onPress={can ? () => onAsk({ what: "extra", key: x.key, from: x.on, to: !x.on }) : undefined} />;
            })}</Group></View>
        );
      })}
      {newer.length > 0 && <View><Label>New on this desktop</Label><Group>{newer.map((x, i) => <Row key={x.key} first={!i} title={x.label} value={x.on ? "On" : "Off"} sub="This app doesn't know it yet. Change it on the desktop." />)}</Group></View>}
    </>
  );
}

function Savers({ all, can, onAsk }: { all: Parts["savers"]; can: boolean; onAsk: (c: Change) => void }) {
  return (
    <>
      <Note>Ways to spend fewer tokens on Claude's turns. A trial shows whether one helps on this desktop.</Note>
      {all.map((s) => {
        const w = SAVERS[s.key], trial = trialWords(s);
        if (!w) return <Group key={s.key}><Row first title={s.label} value={SAVER_WORDS[s.mode].label} sub="This app doesn't know it yet. Change it on the desktop." /></Group>;
        return (
          <View key={s.key} style={{ gap: 4 }}><Label>{w.name}</Label><Note>{w.does}</Note>
            <Group radio label={w.name}>
              {SAVER_MODES.map((m, i) => <PickRow key={m} first={!i} label={SAVER_WORDS[m].label} sub={SAVER_WORDS[m].sub} on={s.mode === m} disabled={!can} onPress={() => { if (m !== s.mode) onAsk({ what: "saver", key: s.key, from: s.mode, to: m }); }} />)}
            </Group>
            {trial && <Note>{trial}</Note>}</View>
        );
      })}
    </>
  );
}

/** Only read. Nothing here can be pressed, on purpose: GIT_WHY. */
function GitShown({ now }: { now: Parts["git"] }) {
  return (
    <>
      <Note>Whether agents may commit and push, where neither the chat nor its project has a level of its own.</Note>
      <Group><Row first title={GIT_WORDS[now.level].label} sub={`${GIT_WORDS[now.level].sub}. ${now.picked ? "Set for this desktop" : "Mystical's own, as nobody picked one"}.`} /></Group>
      <Label>Why it is only shown</Label>
      <Cares of={[GIT_STAYS]} />
      {GIT_WHY.map((x) => <Note key={x}>{x}</Note>)}
      <Label>What a level can't do</Label>
      {GIT_LIMITS.map((x) => <Note key={x}>{x}</Note>)}
    </>
  );
}

function Review({ plan, where, onBack, onYes }: { plan: Plan; where: string; onBack: () => void; onYes: () => void }) {
  const { c } = useLook(), r = reviewOf(plan), sent = useRef(false);
  return (
    <Page step="review" title={r.title} where={where} first={false} onBack={onBack} after
      foot={<Buttons><Button grow label="Cancel" onPress={onBack} /><Button grow primary label={r.button} onPress={() => { if (!sent.current) { sent.current = true; onYes(); } }} /></Buttons>}>
      {/* First: below the facts it would start under the fold on a small phone. */}
      <Cares of={r.cares} />
      <Group>
        {r.facts.map(([k, v], i) => (
          <View key={k} accessible accessibilityLabel={`${k}: ${v}`} style={{ gap: 3, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
            <Txt size={13} color={c.txd}>{k}</Txt><Txt w={k === "After" ? "700" : "500"} lead={1.4} color={k === "After" ? c.txb : c.txh}>{v}</Txt>
          </View>
        ))}
      </Group>
    </Page>
  );
}

function Ended({ act, where, onBack, onSettle, onLook }: { act: Act; where: string; onBack: () => void; onSettle: () => void; onLook: () => void }) {
  const e = endingOf(act), { c } = useLook(), unsure = act.phase === "unsure";
  return (
    <Page step={`ended:${act.phase}`} title={nameOf(act.plan)} where={where} first={false} onBack={onBack}
      foot={act.phase === "sending" ? undefined : unsure
        ? <Buttons><Button grow label={act.fate ? "I've seen it" : "I'll check there myself"} disabled={act.looking} onPress={onSettle} /><Button grow primary label={act.fate || act.trouble ? "Look again" : "Look what it is now"} disabled={act.looking} onPress={onLook} /></Buttons>
        : <Buttons><Button grow primary label="Done" onPress={onSettle} /></Buttons>}>
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Txt size={18} w="700" color={e.tone === "ok" ? c.ok : e.tone === "bad" ? c.err : e.tone === "care" ? c.warn : c.txb}>{e.title}</Txt>
        <Txt lead={1.45}>{e.body}</Txt>
      </View>
      {unsure && <Note>This one setting can't be changed from here again until you close this with the button below.</Note>}
    </Page>
  );
}
