/* What the bell opens: one desktop's notices, in the sidebar's own sheet (slot "notifications").

   It reads when it opens, when the app comes back to the front and when that desktop answers again.
   Reading marks nothing. Marking read has a page of its own, because it changes the bell of
   everybody at that desktop. What waits on you, and what the desktop sends where, aren't here: the
   Attention tab and the desktop's own settings page have them. */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AccessibilityInfo, AppState, BackHandler, ScrollView, View, type HostInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  clock, effects, ending, isToday, sameLooking, sayAbout, sayEarlier, sayKind, sayProblem, sayWhen, sayWhere, STATE, stateOf,
  type Act, type Notice, type NoticeProblem, type NoticesBook, type Plan,
} from "../../../shared/notices/index.ts";
import { Button, Group, Icon, Label, PickRow, Tap, Txt, useLook, type Machine, type OpenChat } from "../sidebar";

export interface NoticesSheetProps {
  book: NoticesBook;
  machines: readonly Machine[];
  /** The desktop the sidebar is on. Null: all of them, and the first that answers is shown. */
  start?: string | null;
  /** Why this phone may not see that desktop's notices, by what any part of the app heard last: less access, off its list,
   *  another machine at its address. Null: nothing speaks against it, so the desktop is asked. */
  barred: (machine: string) => NoticeProblem | null;
  /** Called only for a chat that desktop listed at that press. */
  onOpenChat: (chat: OpenChat) => void;
  /** To the Attention tab. */
  onAttention?: () => void;
  /** To the page that says what that desktop sends where. */
  onSettings?: (machine: string) => void;
}

export function NoticesSheet(p: NoticesSheetProps) {
  const { machines, start } = p;
  const [picked, setPicked] = useState<string | null>(start ?? null);
  const at = machines.find((m) => m.id === picked) ?? machines.find((m) => m.state === "online") ?? machines[0];
  if (!at) return <View style={{ padding: 16 }}><Note>Pair a desktop to see its notices.</Note></View>;
  const pick = machines.length > 1 && (
    <Group radio label="Desktop">
      {machines.map((m, i) => <PickRow key={m.id} first={!i} label={m.name} on={m.id === at.id} onPress={() => setPicked(m.id)}
        sub={m.state === "offline" ? "Doesn't answer" : m.state === "removed" ? "Removed this phone" : m.state === "online" ? undefined : "Connecting"} />)}
    </Group>
  );
  // Another desktop is another page: nothing of the first one's review or press goes along.
  return <Desk key={at.id} {...p} at={at} pick={pick} />;
}

function Desk({ book, at, pick, barred, onOpenChat, onAttention, onSettings }: NoticesSheetProps & { at: Machine; pick: ReactNode }) {
  const id = at.id, name = at.name;
  useSyncExternalStore(book.subscribe, book.version);
  const shut: NoticeProblem | null = at.state === "removed" ? { kind: "refused", why: "unpaired", message: "" } : barred(id);
  const closed = shut !== null, latestShut = useRef(shut), online = at.state === "online";
  const { feed: known, at: readAt, problem: failed, loading } = book.get(id), feed = closed ? null : known, problem = shut ?? failed;
  const fresh = book.fresh(id) && !closed && online, act = book.act(id), now = useSeconds();
  const [plan, setPlan] = useState<Plan | null>(null), [ended, setEnded] = useState(false), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const turn = useRef(0);

  useEffect(() => { latestShut.current = shut; });
  useEffect(() => { if (latestShut.current) book.shut(id, latestShut.current); else void book.open(id); }, [book, id, closed, online]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") { turn.current++; setBusy(false); setPlan(null); book.rest(); }
      if (s === "active" && !closed) void book.open(id);
    });
    return () => { turn.current++; sub.remove(); };
  }, [book, id, closed]);
  // A review of what this phone may no longer see goes, and doesn't come back by itself.
  const gone = !feed;
  useEffect(() => { if (gone) setPlan(null); }, [gone]);

  const page = ended && act ? "ended" : plan && !gone ? "review" : "list";
  const back = () => { if (page === "review") setPlan(null); else if (page === "ended") { if (act?.phase === "done" || act?.phase === "failed") book.settle(id); setEnded(false); } };
  const latest = useRef(back);
  useEffect(() => { latest.current = back; });
  useEffect(() => {
    if (page === "list") return;
    // Asked before the shell's own, which would close the whole sheet.
    const sub = BackHandler.addEventListener("hardwareBackPress", () => { latest.current(); return true; });
    return () => sub.remove();
  }, [page]);

  async function visit(n: Notice) {
    if (busy) return;
    const mine = ++turn.current;
    setBusy(true); setWrong(null);
    const got = await book.visit(id, n);
    if (mine !== turn.current) return;
    setBusy(false);
    if (got && "chat" in got) onOpenChat(got.chat);
    else if (got) setWrong("problem" in got ? sayProblem(got.problem, name) : sayWhere(n, got.why, "read", name));
  }
  async function review() {
    if (busy) return;
    if (act && (act.phase === "sending" || act.phase === "unsure")) return setEnded(true);
    const mine = ++turn.current;
    setBusy(true); setWrong(null);
    const got = await book.review(id);
    if (mine !== turn.current) return;
    setBusy(false);
    if (got.ok) setPlan(got.value); else if (got.problem.kind === "nothing" || got.problem.kind === "conflict") setWrong(sayProblem(got.problem, name));
  }
  const send = (of: Plan) => { if (book.send(of, { confirmed: true })) { setPlan(null); setEnded(true); } };

  if (page === "ended" && act) return <Ended act={act} desktop={name} onBack={back} onLook={() => void book.look(id)} onSettle={() => { book.settle(id); setEnded(false); void book.open(id); }} />;
  if (page === "review" && plan) return (
    <Page key="review" title="Mark as read?" foot={<><Button primary label={`Mark ${plan.rows.length} as read on ${name}`} disabled={!online} onPress={() => send(plan)} /><Button label="Don't mark" onPress={back} /></>}>
      {effects(plan.rows.length, name).map((x) => <Note key={x} tone="care">{x}</Note>)}
      <Group>{plan.rows.map((n, i) => <Row key={n.id} n={n} first={!i} now={now} which={sameLooking(plan.rows, now).get(n.id)} />)}</Group>
    </Page>
  );

  const rows = feed?.rows ?? [], alike = sameLooking(rows, now), unread = rows.filter((n) => stateOf(n, now) === "new").length;
  const section = (label: string, of: Notice[]) => of.length > 0 && (
    <View><Label>{label}</Label>
      <Group>{of.map((n, i) => {
        const state = stateOf(n, now), way = fresh ? book.way(id, n) : { why: n.chat ? "later" as const : "none" as const };
        return "chat" in way ? <Row key={n.id} n={n} first={!i} now={now} which={alike.get(n.id)} disabled={busy} onPress={() => void visit(n)} />
          : <Row key={n.id} n={n} first={!i} now={now} which={alike.get(n.id)} note={sayWhere(n, way.why, state, name)} />;
      })}</Group></View>
  );
  return (
    <Page key="list">
      {pick}
      {problem && <Note say tone="bad">{`${sayProblem(problem, name)}${feed ? ` These are as they were at ${clock(readAt)}.` : ""}`}</Note>}
      {!problem && !feed && <Note say>{`Reading the notices of ${name}…`}</Note>}
      {!problem && feed && <Note say>{loading ? `Reading ${name} again…` : fresh ? `As it is on ${name}, read at ${clock(readAt)}.` : `As it was on ${name} at ${clock(readAt)}.`}</Note>}
      {wrong && <Note say tone="bad">{wrong}</Note>}
      {!closed && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button label={feed ? "Read again" : "Try again"} disabled={loading || busy} onPress={() => { setWrong(null); void book.open(id); }} />
          {act ? <Button label={act.phase === "unsure" ? "See what isn't known" : "See your last request"} onPress={() => setEnded(true)} />
            : unread > 0 && <Button label={`Mark ${unread} as read…`} disabled={!fresh || busy || loading} onPress={() => void review()} />}
        </View>
      )}
      {section("Today", rows.filter((n) => isToday(n.at, now)))}
      {section("Earlier", rows.filter((n) => !isToday(n.at, now)))}
      {feed && !rows.length && <Note>{`${name} has no notices from the last 7 days.`}</Note>}
      {!!feed?.skipped && <Note>{`${feed.skipped} more couldn't be read by this app. They are in the bell on ${name}.`}</Note>}
      {feed?.full && <Note>{`${name} sends its newest 200. Older ones are left out.`}</Note>}
      <Note>What waits on you is in the Attention tab, not here.</Note>
      {(onAttention || onSettings) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {onAttention && <Button label="Go to Attention" onPress={onAttention} />}
          {onSettings && !closed && <Button label="What it sends" onPress={() => onSettings(id)} />}
        </View>
      )}
    </Page>
  );
}

function Ended({ act, desktop, onBack, onLook, onSettle }: { act: Act; desktop: string; onBack: () => void; onLook: () => void; onSettle: () => void }) {
  const e = ending(act, desktop), unsure = act.phase === "unsure";
  return (
    <Page key="ended" title={e.title} foot={<>
      {unsure && <Button primary label="Look at the bell" disabled={act.looking} onPress={onLook} />}
      {unsure && <Button label="I've seen it" disabled={act.looking} onPress={onSettle} />}
      <Button label="Back to the notices" onPress={onBack} />
    </>}>
      <Note say tone={e.tone}>{e.body}</Note>
    </Page>
  );
}

/** One notice. It opens its chat, or says under it where to go. A screen reader hears it as one thing, state first. */
function Row({ n, now, first, which, note, disabled, onPress }: { n: Notice; now: number; first: boolean; which?: string; note?: string; disabled?: boolean; onPress?: () => void }) {
  const { c } = useLook(), state = stateOf(n, now), says = sayKind(n.kind), about = sayAbout(n), when = sayWhen(n.at, now), more = sayEarlier(n.earlier);
  const box = { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.line } as const;
  const small = (x: string) => <Txt size={13} lead={1.4} color={c.txd}>{x}</Txt>;
  const inner = (
    <>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}>
          {state !== "read" && <Txt size={13.5} w="700" color={state === "new" ? c.acc : c.txd}>{STATE[state]}</Txt>}
          <Txt size={13.5} w="600" color={c.txm}>{says}</Txt>
        </View>
        <Txt w="500" color={state === "new" ? c.txb : c.txh}>{about}</Txt>
        {small([when, which, more].filter(Boolean).join(" · "))}
        {!!note && small(note)}
      </View>
      {onPress && <Icon name="chevron-right" size={17} />}
    </>
  );
  const label = [STATE[state], says, about, when, which, more, note].filter(Boolean).join(". ");
  return onPress ? <Tap label={label} hint="Opens its chat" disabled={disabled} onPress={onPress} style={box}>{inner}</Tap> : <View accessible accessibilityLabel={label} style={box}>{inner}</View>;
}

function Note({ children, tone = "quiet", say }: { children: string; tone?: "quiet" | "ok" | "bad" | "care"; say?: boolean }) {
  const { c } = useLook();
  return <Txt size={14} lead={1.45} color={tone === "bad" ? c.err : tone === "care" ? c.warn : tone === "ok" ? c.ok : c.txm} accessibilityLiveRegion={say ? "polite" : "none"}>{children}</Txt>;
}

/** The body scrolls as one, its buttons with it: in large text nothing is out of reach. */
function Page({ title, foot, children }: { title?: string; foot?: ReactNode; children: ReactNode }) {
  const { c } = useLook(), inset = useSafeAreaInsets(), head = useRef<HostInstance>(null);
  useEffect(() => {
    const t = setTimeout(() => { if (head.current) AccessibilityInfo.sendAccessibilityEvent(head.current, "focus"); }, 100);
    return () => clearTimeout(t);
  }, [title]);
  return (
    <ScrollView style={{ flexGrow: 1, flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: inset.bottom + 20, gap: 12 }}>
      {!!title && <Txt ref={head} size={18} w="700" color={c.txb} accessibilityRole="header">{title}</Txt>}
      {children}
      {foot && <View style={{ gap: 8 }}>{foot}</View>}
    </ScrollView>
  );
}

/** The time in seconds, moving on every half minute, so a copy says that it is one. */
function useSeconds(): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 30_000); return () => clearInterval(t); }, []);
  return now;
}
