/* The Usage tab beside a chat: what the desktop's provider accounts have left, what this chat
   used, and the desktop's week. Three scopes, so each part says whose figures it holds.

   Opening the tab, coming back to the app and "Look again" read the desktop's own records. Only
   the button under "Limits" makes the desktop ask Claude, Codex or Kimi, and it says so first.
   Nothing here runs on a timer but the words that count minutes. */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  accountOf, ago, change, CLOSED, contextWords, count, createWeekShare, creditsLine, full, kindRows, limitTone, nowIn, projectNames, resetLine, sayUsageProblem, share, some, span,
  spokenSpan, STATE, sumOf, todayIn, topProjects, weekName, type Account, type Context, type Slot, type Spent, type Closed, type Usage, type UsageBook, type Week,
} from "../../../shared/usage/index.ts";
import { Button, Group, Txt, useLook } from "../sidebar";
import { ShareReview } from "./ShareReview";
import { Bar, Fact, Hours, Note, Pair, Row, Section, Segments, Trouble } from "./parts";

export interface UsageDetailProps {
  /** One for the app, kept. */
  book: UsageBook;
  /** The app's own record of it. `state` is only used to call shared figures the last known. */
  machine: { id: string; name: string; state?: string };
  /** The chat's project, as the desktop keys it. */
  project: string;
  chatId: string;
  /** Project key → the name it has on that desktop, where the app knows it. */
  names?: Record<string, string>;
}

export function UsageDetail(p: UsageDetailProps) {
  // Another desktop or chat is another panel.
  return <Panel key={JSON.stringify([p.machine.id, p.chatId])} {...p} />;
}

function Panel({ book, machine, project, chatId, names }: UsageDetailProps) {
  const inset = useSafeAreaInsets(), desktop = machine.name, [which, setWhich] = useState<"this" | "last">("this");
  const u = useSyncExternalStore(book.subscribe, () => book.get(machine.id)), now = useMinutes();
  const look = () => void book.refresh(machine.id, { id: chatId, project }, which);
  useEffect(() => {
    const read = () => void book.refresh(machine.id, { id: chatId, project }, which);
    read();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") read(); });
    return () => sub.remove();
  }, [book, machine.id, chatId, project, which]);

  const review = useMemo(() => createWeekShare(book, (message) => { void Share.share({ message }).catch(() => {}); }), [book]);
  const pending = useSyncExternalStore(review.subscribe, review.get), ask = { machine, which, names };
  useEffect(() => {
    const off = review.watch(), sub = AppState.addEventListener("change", (s) => { if (s !== "active") review.left(); });
    return () => { sub.remove(); off(); };
  }, [review]);
  useEffect(() => review.update(ask));

  const mine = u.chatId === chatId, had = u.week.value ?? u.lastWeek.value ?? u.limits.value ?? (mine ? u.spent.value ?? u.context.value : null);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingHorizontal: 16, paddingBottom: inset.bottom + 24, gap: 10 }}>
      {u.problem && <View style={{ paddingTop: 14, gap: 8 }}><Trouble problem={u.problem} desktop={desktop} onRetry={look} />{had && <Note>What follows is the last this phone read.</Note>}</View>}
      {u.level === null && !u.problem && <View style={{ paddingTop: 14 }}><Note say>{`Asking ${desktop}…`}</Note></View>}
      {u.level === "run" && <View style={{ paddingTop: 14 }}><Note>{`This phone may only run its own chats on ${desktop}, so it can't see usage there. On ${desktop} you can give it more access.`}</Note></View>}
      {(u.level === "work" || u.level === "admin") && (
        <>
          {u.level === "admin" ? <LimitsPart u={u} desktop={desktop} chat={mine ? u.context.value?.chat ?? null : null} now={now} onRead={() => void book.readLimits(machine.id, { asked: true })} />
            : <Section title={`Limits on ${desktop}`} scope="Every account signed in there"><Note>{`Limits and the week need full access. This phone has work access on ${desktop}.`}</Note></Section>}
          <ChatPart context={mine ? u.context : null} spent={mine ? u.spent : null} desktop={desktop} now={now} onLook={look} />
          {u.level === "admin" && <WeekPart slot={which === "last" ? u.lastWeek : u.week} which={which} onWhich={setWhich} desktop={desktop} names={names} now={now} onLook={look} onShare={() => review.open(ask)} closed={pending.closed} />}
        </>
      )}
      {pending.review && <ShareReview review={pending.review} desktop={desktop} onCancel={review.cancel} onShare={() => { review.confirm(ask); }} />}
    </ScrollView>
  );
}

/** The time, every half minute, for "4 min ago". It asks nobody anything. */
function useMinutes(): number {
  const [now, set] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => set(Date.now()), 30_000); return () => clearInterval(t); }, []);
  return now;
}
/** How old a part is, and that it is old when the last look failed. */
function Age({ slot, now }: { slot: Slot<unknown>; now: number }) {
  if (slot.at === null) return null;
  // `now` moves every half minute, so a reading can be a little ahead of it.
  const when = ago(slot.at, Math.max(now, slot.at));
  return slot.fresh ? <Note>{`Read from the desktop ${when}${slot.loading ? ", reading again…" : ""}`}</Note> : <Note tone="care">{`Last known, read ${when}${slot.loading ? ", reading again…" : ""}`}</Note>;
}

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

// ── Limits ───────────────────────────────────────────────────────────────────

function LimitsPart({ u, desktop, chat, now, onRead }: { u: Usage; desktop: string; chat: Context | null; now: number; onRead: () => void }) {
  const { value, loading, problem, fresh } = u.limits, own = value ? accountOf(value, chat) : null;
  const asks = `${desktop} may contact Claude, Codex and Kimi for this, with the accounts signed in there. It sends them no prompt. This phone only asks when you tap.`;
  return (
    <Section title={`Limits on ${desktop}`} scope="Every account signed in there, for all chats">
      {value?.accounts.map((a, i) => <AccountBox key={`${a.provider} ${a.account} ${i}`} a={a} own={a === own} desktop={desktop} now={now} />)}
      {value && !value.accounts.length && !value.unreadable && <Note>{`${desktop} listed no account to read.`}</Note>}
      {!!value?.unreadable && <Note tone="care">{`${some(value.unreadable, "account")} came in a form this app can't read.`}</Note>}
      {value && !fresh && <Note tone="care">These are the last known limits.</Note>}
      {value?.accounts.some((a) => a.reading) && <Note>{`${desktop} is still fetching newer figures. Read again in a moment.`}</Note>}
      {problem && !u.problem && <Note say tone="bad">{sayUsageProblem(problem, desktop)}</Note>}
      <Note>{asks}</Note>
      <View style={{ alignItems: "flex-start" }}><Button label={loading ? `Asking ${desktop}…` : value ? "Read limits again" : `Read limits from ${desktop}`} disabled={loading} onPress={onRead} /></View>
    </Section>
  );
}

function AccountBox({ a, own, desktop, now }: { a: Account; own: boolean; desktop: string; now: number }) {
  const { c } = useLook(), credits = creditsLine(a.credits), state = STATE[a.state];
  const lines: [string, string][] = [];
  if (a.reason) lines.push([a.reason, c.err]);
  if (a.error) lines.push([a.error, c.warn]);
  if (credits) lines.push([credits, c.txm]);
  if (a.freeResets) lines.push([`${some(a.freeResets, "free reset")} left`, c.txm]);
  if (a.readAt !== null) lines.push([`${desktop} read this ${ago(a.readAt * 1000, now)}`, c.txm]);
  const who = [a.who, a.plan && `${a.plan} plan`].filter(Boolean).join(", ");
  return (
    <Group>
      <Row first spoken={[a.label, who, own && "this chat uses it", state, ...lines.map(([s]) => s)].filter(Boolean).join(". ")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 12 }}>
          <Txt w="700" color={c.txb} style={{ flexShrink: 1 }}>{a.label}</Txt>
          {!!state && <Txt size={13.5} w="600" color={a.state === "blocked" ? c.err : a.state === "failed" ? c.warn : c.txm}>{state}</Txt>}
        </View>
        {!!who && <Txt size={13} color={c.txm}>{who}</Txt>}
        {own && <Txt size={13} w="600" color={c.txh}>This chat uses it</Txt>}
        {lines.map(([s, color], i) => <Txt key={i} size={13} color={color}>{s}</Txt>)}
      </Row>
      {a.windows.map((w, i) => {
        const name = upper(w.name), used = w.percent === null ? "Use not given" : `${share(w.percent, 100)} used`, line = `${used}. ${resetLine(w.resets, now)}`;
        return <Row key={i} spoken={`${name}, ${line}`}><Txt size={14.5} w="500" color={c.txh}>{name}</Txt><Bar part={w.percent} tone={limitTone(w)} /><Txt size={13} color={c.txm}>{line}</Txt></Row>;
      })}
    </Group>
  );
}

// ── This chat ────────────────────────────────────────────────────────────────

const tokens = (n: number | null): string => (n === null ? "Not known" : count(n));
const spokenTokens = (n: number | null): string => (n === null ? "not known" : some(n, "token"));
const time = (s: number | null): string => (s === null ? "Not known" : span(s));

function ChatPart({ context, spent, desktop, now, onLook }: { context: Slot<{ chat: Context | null }> | null; spent: Slot<Spent> | null; desktop: string; now: number; onLook: () => void }) {
  const v = spent?.value ?? null, problem = spent?.problem ?? context?.problem ?? null, busy = !spent || !context || spent.loading || context.loading;
  return (
    <Section title="This chat" scope="Since it started">
      {context?.value && <ContextBox chat={context.value.chat} desktop={desktop} log={v?.from === "log" ? v : null} />}
      {v?.from === "log" && <LogBox v={v} />}
      {v?.from === "turns" && (
        <>
          <Group>
            <Fact first name="Turns" value={full(v.turns)} />
            <Fact name="Time in turns" value={time(v.seconds)} spoken={v.seconds === null ? "not known" : spokenSpan(v.seconds)} sub={v.waiting ? `${span(v.waiting)} of it waiting on you` : null} />
            {v.tokens ? <TokenFacts t={v.tokens} /> : <Fact name="Tokens" value="Not known" sub="Its turns didn't report any" />}
          </Group>
          <Note>{`From the finished turns ${desktop} kept. It has no detailed log for this chat.`}</Note>
        </>
      )}
      {v?.from === "nothing" && <Note>{`${desktop} has no turn of this chat on record yet.`}</Note>}
      {!v && busy && !problem && <Note>Reading…</Note>}
      {problem && <Trouble problem={problem} desktop={desktop} onRetry={onLook} />}
      {v && spent && <Age slot={spent} now={now} />}
    </Section>
  );
}

function ContextBox({ chat, desktop, log }: { chat: Context | null; desktop: string; log: Extract<Spent, { from: "log" }> | null }) {
  const { c } = useLook();
  if (!chat) return <Note>{`${desktop} doesn't list this chat, so how full its context is isn't known.`}</Note>;
  const { value, part, tone, lines } = contextWords(chat, desktop);
  const more = [...lines, log?.peak != null && `Most so far ${count(log.peak)} tokens`, log?.compactions ? `Compacted ${some(log.compactions, "time")}` : null].filter((s): s is string => !!s);
  return (
    <Group>
      <Row first spoken={`Context in use, ${value}. ${more.join(". ")}`}>
        <Pair name="Context in use" value={value} strong />
        <Bar part={part} tone={tone} />
        {more.map((s) => <Txt key={s} size={13} color={c.txm}>{s}</Txt>)}
      </Row>
    </Group>
  );
}

function LogBox({ v }: { v: Extract<Spent, { from: "log" }> }) {
  const { c } = useLook(), kinds = v.total ? kindRows(v.kinds) : [], t = v.time;
  const times = ([["Agent thinking and writing", t.claude], ["Tools, and waiting for permission", t.tools], ["Helpers, while it waited", t.helpers], ["Between turns", t.you], ["Away", t.away]] as const).filter(([, s]) => s !== 0);
  return (
    <>
      <Group>
        <Fact first name="Tokens in all" value={tokens(v.total)} spoken={spokenTokens(v.total)} sub={v.reread === null || v.fresh === null ? null : `${count(v.reread)} read again from cache, ${count(v.fresh)} new`} />
        {v.helpers && v.helpers.count > 0 && <Fact name="Helpers" value={full(v.helpers.count)} sub={[v.helpers.tokens === null ? "tokens not known" : `${count(v.helpers.tokens)} tokens`, v.helpers.running && `${full(v.helpers.running)} at work now`].filter(Boolean).join(", ")} />}
      </Group>
      {kinds.length > 0 && (
        <Group>
          <Row first spoken="Where the tokens went, estimated by the desktop"><Txt size={14.5} w="600" color={c.txh}>Where they went</Txt><Txt size={13} color={c.txm}>An estimate by the desktop</Txt></Row>
          {kinds.map((k) => <Row key={k.name} spoken={`${k.name}, about ${share(k.tokens, v.total!)}, ${spokenTokens(k.tokens)}`}><Pair name={k.name} value={`${share(k.tokens, v.total!)}, ${count(k.tokens)}`} /><Bar part={100 * k.tokens / v.total!} /></Row>)}
        </Group>
      )}
      {times.length > 0 && <Group>{times.map(([name, s], i) => <Fact key={name} first={!i} name={name} value={time(s)} spoken={s === null ? "not known" : spokenSpan(s)} />)}</Group>}
    </>
  );
}
function TokenFacts({ t }: { t: { in: number; out: number; cacheWritten: number; cacheRead: number } }) {
  return <>{([["Tokens in", t.in], ["Tokens out", t.out], ["Written to cache", t.cacheWritten], ["Read from cache", t.cacheRead]] as const).map(([name, n]) => <Fact key={name} name={name} value={count(n)} spoken={spokenTokens(n)} />)}</>;
}

// ── The week ─────────────────────────────────────────────────────────────────

function WeekPart({ slot, which, onWhich, desktop, names, now, onLook, onShare, closed }: { slot: Slot<Week>; which: "this" | "last"; onWhich: (w: "this" | "last") => void; desktop: string; names?: Record<string, string>; now: number; onLook: () => void; onShare: () => void; closed: Closed | null }) {
  const w = slot.value;
  return (
    <Section title={`Week on ${desktop}`} scope="All its projects, by its own clock">
      <Segments label="Which week" on={which} of={[["this", "This week"], ["last", "Last week"]]} onPick={onWhich} />
      {w && <WeekBody w={w} which={which} desktop={desktop} names={names} now={now} onShare={onShare} />}
      {closed && <Note say tone="care">{CLOSED[closed]}</Note>}
      {!w && !slot.problem && <Note>Reading…</Note>}
      {slot.problem && <Trouble problem={slot.problem} desktop={desktop} onRetry={onLook} />}
      {w && <Age slot={slot} now={now} />}
    </Section>
  );
}

function WeekBody({ w, which, desktop, names, now, onShare }: { w: Week; which: "this" | "last"; desktop: string; names?: Record<string, string>; now: number; onShare: () => void }) {
  const { c } = useLook(), [all, setAll] = useState(false), at = nowIn(w, now), today = todayIn(w, now);
  const called = projectNames(w.projects.map((p) => p.key), names), { shown, rest } = topProjects(w.projects, all ? null : 6), more = rest.length ? sumOf(rest.map((p) => p.seconds)) : null;
  // The desktop compares with the whole week before, which says nothing while this one still runs.
  const before = which === "last" ? change(w.seconds, w.before.seconds) : w.before.seconds ? `${span(w.before.seconds)} in the whole week before` : null;
  const project = (key: string, name: string, s: number | null, sub: string) => (
    <Row key={key} spoken={`${name}, ${s === null ? "time not known" : spokenSpan(s)}, ${sub}`}><Pair name={name} value={time(s)} /><Bar part={s === null || !w.seconds ? null : 100 * s / w.seconds} /><Txt size={13} color={c.txm}>{sub}</Txt></Row>
  );
  const counted = (n: number | null, one: string) => (n === null ? `${one}s not known` : some(n, one));
  if (w.turns === 0) return <Note>{`${weekName(w)}: nothing ran on ${desktop}.`}</Note>;
  return (
    <>
      {which === "this" && !at && <Note tone="care">This week was read before it ended. Look again for the new one.</Note>}
      <Group>
        <Row first spoken={weekName(w)}><Txt size={14.5} w="700" color={c.txb}>{weekName(w)}</Txt></Row>
        <Fact name="Agent time" value={time(w.seconds)} spoken={w.seconds === null ? "not known" : spokenSpan(w.seconds)} sub={["Finished turns, side by side ones added up", before].filter(Boolean).join(". ")} />
        {at && <Fact name="Today" value={today ? time(today.seconds) : "Not known"} spoken={today ? spokenSpan(today.seconds) : "not known"} sub={today ? some(today.turns, "turn") : null} />}
        <Fact name="Turns" value={w.turns === null ? "Not known" : full(w.turns)} sub={w.chats === null ? "Chats not known" : `In ${some(w.chats, "chat")}`} />
      </Group>
      {shown.length > 0 && (
        <Group>
          <Row first spoken="Where the time went"><Txt size={14.5} w="600" color={c.txh}>Where the time went</Txt></Row>
          {shown.map((p) => project(p.key, called.get(p.key) ?? p.key, p.seconds, `${counted(p.turns, "turn")}, ${counted(p.chats, "chat")}`))}
          {rest.length > 0 && project("\n", some(rest.length, "other project"), more, "Together")}
        </Group>
      )}
      {(rest.length > 0 || all) && <View style={{ alignItems: "flex-start" }}><Button label={all ? "Show fewer projects" : "Show every project"} onPress={() => setAll(!all)} /></View>}
      <Group><Hours week={w} at={at} /></Group>
      <Group>
        {w.tokens ? <><Row first spoken="Tokens, as far as turns reported them"><Txt size={14.5} w="600" color={c.txh}>Tokens</Txt><Txt size={13} color={c.txm}>As far as turns reported them</Txt></Row><TokenFacts t={w.tokens} /></>
          : <Fact first name="Tokens" value="Not known" sub="No turn reported any" />}
      </Group>
      {!!w.stopped?.length && (
        <Group>
          <Row first spoken="Turns that stopped early"><Txt size={14.5} w="600" color={c.txh}>Turns that stopped early</Txt></Row>
          {w.stopped.map((s, i) => <Fact key={i} name={upper((s.label || s.code || "No reason given").toLowerCase())} value={full(s.count)} />)}
        </Group>
      )}
      <View style={{ alignItems: "flex-start" }}><Button label="Share as a table" onPress={onShare} /></View>
    </>
  );
}
