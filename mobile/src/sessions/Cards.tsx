/* The card above the composer: an approval or a question, whole, with its buttons always in
   reach. What you tick here is kept only while the card is on screen. A card shown anew has a
   new key, so its buttons start over, dead for a moment: a tap meant for the card before it
   must not land on this one. */
import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { helperCard, type HelperCard } from "../../../shared/node/index.ts";
import { asking, type CardView, type ChatSession, type Snapshot } from "../../../shared/sessions/index.ts";
import { fade, mix } from "../../../shared/themes";
import { Button, Icon, IconButton, LaneDot, Tap, Txt, useLook } from "../sidebar";
import { TAP } from "./glyph";
import { Markdown } from "./Markdown";
import { clockOf } from "./rows";

const ARM_MS = 600;

function AskButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const { c, theme } = useLook();
  return (
    <Tap label={label} disabled={disabled} onPress={onPress} down={{ opacity: 0.8 }}
      style={{ minHeight: TAP, flexGrow: 1, flexShrink: 1, paddingHorizontal: 16, paddingVertical: 8, alignItems: "center", justifyContent: "center", borderRadius: theme.radius.m,
        borderWidth: 1, borderStyle: disabled ? "dashed" : "solid", borderColor: disabled ? c.line2 : c.ask, backgroundColor: disabled ? "transparent" : c.ask }}>
      <Txt w="600" color={disabled ? c.txd : c.canvas} style={{ textAlign: "center" }}>{label}</Txt>
    </Tap>
  );
}

function Shell({ kind, view, count, folded, title, children, foot }: { kind: string; view: CardView; count: number; folded: boolean; title: string; children: ReactNode; foot: ReactNode }) {
  const { c, theme, height, scale } = useLook();
  const [mine, setMine] = useState<boolean | null>(null);
  const shut = mine ?? folded;
  // What is asked comes before what happened to it, so the note never pushes the command away from Allow.
  // Typing folds it; once the keyboard goes, it is as you left it.
  useEffect(() => { setMine(null); }, [folded]);
  const at = view.ref.card.at ? `, asked at ${clockOf(view.ref.card.at)}` : "";
  return (
    <View accessibilityLabel="Needs you" style={{ flexShrink: 1, maxHeight: height * Math.min(0.72, 0.54 * Math.max(1, scale)), marginHorizontal: 10, borderWidth: 1, borderBottomWidth: 0, borderTopWidth: 3, borderColor: mix(c.ask, 0.55, c.line2), borderTopColor: c.ask,
      borderTopLeftRadius: theme.radius.l, borderTopRightRadius: theme.radius.l, backgroundColor: c.panel }}>
      <View accessibilityLiveRegion="assertive" style={{ flexDirection: "row", alignItems: "center", gap: 9, minHeight: TAP, paddingLeft: 14 }}>
        <LaneDot lane="ask" />
        <Txt size={13} w="700" color={c.ask} lines={2} style={{ flex: 1 }}>{shut ? title : `${kind}${count > 1 ? `, 1 of ${count}` : ""}${at}`}</Txt>
        <IconButton icon={shut ? "chevron-right" : "chevron-down"} label={shut ? "Show the whole card" : "Fold the card"} onPress={() => setMine(!shut)} />
      </View>
      {!shut && (
        <>
          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 4, gap: 8 }}>
            {children}
            {!!view.note && <Txt size={13.5} lead={1.4} color={c.warn}>{view.note}</Txt>}
          </ScrollView>
          <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 13 }}>{foot}</View>
        </>
      )}
    </View>
  );
}

interface CardProps { view: CardView; session: ChatSession; now: Snapshot; desktop: string; count: number; folded: boolean }

function useArmed(): boolean {
  const [on, set] = useState(false);
  useEffect(() => { const t = setTimeout(() => set(true), ARM_MS); return () => clearTimeout(t); }, []);
  return on;
}
/** The buttons' own words while an answer is on its way. */
const busyWord = (v: CardView, desktop: string): string | null => (v.state === "sending" ? `Sending to ${desktop}…` : v.state === "checking" ? "Looking what became of it…" : null);

const HOW = { explicit: "The agent named this folder.", mapped: "It is set for this project there.", same: "It is the same place there." } as const;
/** What would start, as far as the card tells, and why it can only be denied here. */
function Helpers({ card, desktop }: { card: HelperCard; desktop: string }) {
  const { c } = useLook(), { start } = card;
  const line = (name: string, value: string, mono = false) => (
    <View accessible accessibilityLabel={`${name}: ${value}`}><Txt size={13} color={c.txd}>{name}</Txt><Txt selectable mono={mono} size={mono ? 13 : 15} lead={1.45} color={c.txb}>{value}</Txt></View>
  );
  return (
    <View testID="helper-card" style={{ gap: 8 }}>
      <Txt size={13.5} lead={1.4} w="600" color={c.warn}>{`This starts helpers, and can only be denied on this phone: ${card.message}.`}</Txt>
      {start ? <>{line("Machine, as it is called", start.machine)}{line("Folder there", start.folder, true)}{line(start.label, `${HOW[start.how]} ${start.why}`)}{line("What is done with it", start.use)}</> : line("Would start on", card.bar === "local" ? `${desktop}, in a folder the card doesn't name` : "Not certain from this card")}
      {card.tasks.map((t, i) => <View key={i}>{line(`${t.name}, ${t.writes ? "writes in a copy of its own" : "told to change nothing"}`, `${t.preview}${t.cut ? "… (there may be more)" : ""}`)}</View>)}
    </View>
  );
}

function Permission({ view, session, now, desktop, count, folded }: CardProps) {
  const { c, theme } = useLook();
  const armed = useArmed(), a = asking(view.ref.card, desktop), wait = busyWord(view, desktop);
  const dead = !armed || now.link !== "online" || !!now.busy;
  // Helpers: what would start isn't all on the card, so no Allow is offered, in no scope. Deny is.
  const helpers = helperCard(view.ref.card), scopes = helpers ? [] : view.ref.card.scopes ?? [];
  return (
    <Shell kind="Approval" view={view} count={count} folded={folded} title={a.title} foot={
      wait ? <Button label={wait} disabled grow onPress={() => {}} /> : (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button label="Deny" grow disabled={dead} onPress={() => void session.answerPermission(view.key, "deny")} />
            {!helpers && <AskButton label="Allow once" disabled={dead} onPress={() => void session.answerPermission(view.key, "allow")} />}
          </View>
          {scopes.length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {scopes.includes("turn") && <Button label="Allow for this turn" grow disabled={dead} onPress={() => void session.answerPermission(view.key, "allow", "turn")} />}
              {scopes.includes("chat") && <Button label="Allow in this chat" grow disabled={dead} onPress={() => void session.answerPermission(view.key, "allow", "chat")} />}
            </View>
          )}
        </View>
      )}>
      <Txt size={16} w="700" color={c.txb} lead={1.35}>{helpers ? "Start helpers?" : a.title}</Txt>
      {helpers ? null : a.mono ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
          <Txt selectable mono size={13} lead={1.5} color={c.txh}>{a.body}</Txt>
        </View>
      ) : <Markdown text={a.body} />}
      {!!a.cwd && <Txt mono size={12} color={c.txd}>{`In ${a.cwd}`}</Txt>}
      {!!a.why && <Txt size={13} lead={1.45} color={c.txm}>{a.why}</Txt>}
      {!!helpers && <Helpers card={helpers} desktop={desktop} />}
      {!!a.warn && <Txt size={13.5} lead={1.4} w="600" color={c.warn}>{a.warn}</Txt>}
    </Shell>
  );
}

interface Pick { labels: string[]; notes: string }

function Questions({ view, session, now, desktop, count, folded }: CardProps) {
  const { c, theme, face } = useLook();
  const armed = useArmed(), wait = busyWord(view, desktop), questions = view.ref.card.questions ?? [];
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => ({ labels: [], notes: "" })));
  const set = (i: number, p: Partial<Pick>) => setPicks((all) => all.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const full = questions.length > 0 && picks.every((p) => p.labels.length || p.notes.trim());
  const send = () => void session.answerQuestion(view.key, questions.map((q, i) => ({ header: q.header, labels: picks[i]?.labels ?? [], ...(picks[i]?.notes.trim() ? { notes: picks[i].notes.trim() } : {}) })));
  return (
    <Shell kind="Question" view={view} count={count} folded={folded} title={questions[0]?.question ?? "Question"} foot={
      <View style={{ flexDirection: "row" }}>
        <AskButton label={wait ?? (full ? "Send answer" : questions.length > 1 ? "Answer each one first" : "Pick one to answer")} disabled={!!wait || !full || !armed || now.link !== "online" || !!now.busy} onPress={send} />
      </View>}>
      {questions.map((q, i) => {
        const p = picks[i] ?? { labels: [], notes: "" };
        return (
          <View key={i} accessibilityRole={q.multiSelect ? undefined : "radiogroup"} style={{ gap: 7, marginTop: i ? 10 : 0 }}>
            <Txt size={16} w="700" color={c.txb} lead={1.35}>{q.question}</Txt>
            {q.multiSelect && <Txt size={13} color={c.txd}>Pick one or more.</Txt>}
            {q.options.map((o) => {
              const on = p.labels.includes(o.label);
              return (
                <Tap key={o.label} role={q.multiSelect ? "checkbox" : "radio"} state={{ checked: on }} disabled={!!wait} label={o.description ? `${o.label}, ${o.description}` : o.label}
                  onPress={() => set(i, { labels: q.multiSelect ? (on ? p.labels.filter((l) => l !== o.label) : [...p.labels, o.label]) : [o.label] })}
                  style={{ flexDirection: "row", gap: 12, minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11, borderWidth: 1, borderColor: on ? c.ask : c.line2, borderRadius: theme.radius.s, backgroundColor: on ? mix(c.ask, 0.12, c.panel2) : c.panel2 }}>
                  <View style={{ width: 20, height: 20, borderRadius: q.multiSelect ? 5 : 10, borderWidth: on ? 6 : 2, borderColor: on ? c.ask : c.txl }} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt color={c.txb}>{o.label}</Txt>
                    {!!o.description && <Txt size={13} color={c.txm}>{o.description}</Txt>}
                    {!!o.preview && <Txt mono size={12} color={c.txm}>{o.preview}</Txt>}
                  </View>
                </Tap>
              );
            })}
            <TextInput value={p.notes} editable={!wait} onChangeText={(notes) => set(i, { notes })} multiline placeholder="Or say it in your own words" placeholderTextColor={c.txd}
              accessibilityLabel={`Your own words for: ${q.question}`}
              style={[{ minHeight: TAP, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: c.txb, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel2 }, face("400")]} />
          </View>
        );
      })}
    </Shell>
  );
}

/** A key request, or a kind newer than this app. It can't be answered here, and says where it can. */
function Elsewhere({ view, desktop, count, folded }: CardProps) {
  const { c } = useLook();
  const secret = view.ref.card.kind === "secret";
  return (
    <Shell kind="Needs you" view={view} count={count} folded={folded} title={`Answer this on ${desktop}`} foot={null}>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Icon name="monitor" size={18} />
        <Txt lead={1.45} style={{ flex: 1 }}>{`${secret ? "The agent asks for a key or password" : "This app doesn't know this kind of card"}. Answer it on ${desktop}.`}</Txt>
      </View>
      {!!view.ref.card.summary && <Txt size={13.5} color={c.txm}>{view.ref.card.summary}</Txt>}
    </Shell>
  );
}

export function CardDock(p: Omit<CardProps, "view" | "count">) {
  const { cards } = p.now, view = cards[0];
  if (!view) return null;
  const One = view.ref.card.kind === "permission" ? Permission : view.ref.card.kind === "question" ? Questions : Elsewhere;
  return <One key={view.key} {...p} view={view} count={cards.length} />;
}

export function Held({ session, now, desktop, onElsewhere, busy }: { session: ChatSession; now: Snapshot; desktop: string; onElsewhere: () => void; busy: boolean }) {
  const { c, theme } = useLook();
  if (!now.held) return null;
  const dead = busy || !!now.busy || now.link !== "online";
  return (
    <View accessibilityLiveRegion="polite" style={{ marginHorizontal: 10, marginBottom: 8, padding: 14, gap: 10, borderWidth: 1, borderColor: fade(c.warn, 0.5), borderRadius: theme.radius.l, backgroundColor: c.panel }}>
      <Txt w="600" color={c.txb}>{`Not sent. ${desktop} thinks this belongs in a new chat.`}</Txt>
      {!!now.held.reason && <Txt size={13.5} lead={1.4} color={c.txm}>{now.held.reason}</Txt>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button label="Send it here" grow disabled={dead} onPress={() => void session.send({ force: true, shown: now.mode.key })} />
        <Button label={busy ? "Starting…" : "Start a new chat"} primary grow disabled={dead} onPress={onElsewhere} />
      </View>
    </View>
  );
}
