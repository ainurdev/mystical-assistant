/* A task's request, read whole from its own turn, with its buttons under it. The desk gives a
   card a new key each time it is shown, and this is keyed by it: what was ticked goes, and the
   buttons take no tap for a moment.

   Only Allow once and Deny. The wider scopes belong to the chat, where the turn is on screen. */
import { useState } from "react";
import { View } from "react-native";
import { showsWhole, type OpenCard } from "../../../shared/butler/index.ts";
import { asking } from "../../../shared/sessions/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { AskButton, Buttons, Choice, Field, Hint, Prose, useArmed, useDead, usePanel } from "./bits";

export function Card({ card }: { card: OpenCard }) {
  const { c } = useLook(), { kind } = card.ref.card;
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 12, paddingTop: 12 }}>
      <Txt size={13} w="700" color={c.ask}>{`#${card.task.seq} ${card.task.title}`}</Txt>
      {kind === "permission" ? <Permission card={card} /> : kind === "question" ? <Question card={card} /> : <Elsewhere card={card} />}
    </View>
  );
}

const waitWord = (card: OpenCard, name: string): string | null => (card.state === "sending" ? `Sending to ${name}…` : card.state === "checking" ? "Looking what became of it…" : null);

function Permission({ card }: { card: OpenCard }) {
  const { c, theme } = useLook(), { desk, name } = usePanel();
  const { card: ask } = card.ref, a = asking(ask, name), whole = showsWhole(ask);
  const [say, setSay] = useState("");
  const armed = useArmed(), dead = useDead() || !armed, wait = waitWord(card, name);
  return (
    <>
      <Txt size={16} w="700" color={c.txb} lead={1.35}>{a.title}</Txt>
      {a.mono ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.s, backgroundColor: c.panel3 }}>
          <Txt selectable mono size={13} lead={1.5} color={c.txh}>{a.body}</Txt>
        </View>
      ) : <Prose text={a.body} />}
      {!!a.cwd && <Txt mono size={12} color={c.txd}>{`In ${a.cwd}`}</Txt>}
      {!!a.why && <Txt size={13} lead={1.45} color={c.txm}>{a.why}</Txt>}
      {!!a.warn && <Txt size={13.5} lead={1.4} w="600" color={c.warn}>{a.warn}</Txt>}
      <Field value={say} onChange={setSay} label="What to do instead, sent with Deny" hint="What to do instead (goes with Deny)" disabled={!!wait} />
      {wait ? <Button label={wait} disabled grow onPress={() => {}} /> : (
        <Buttons>
          <Button label="Deny" grow disabled={dead} onPress={() => void desk.answerPermission(card.key, "deny", say)} />
          <AskButton label="Allow once" disabled={dead || !whole || !!say.trim()} onPress={() => void desk.answerPermission(card.key, "allow")} />
        </Buttons>
      )}
      {!whole && <Hint icon="monitor">{`Not all of it can be shown here, so it can only be denied. Allow it on ${name}.`}</Hint>}
      {!!say.trim() && <Hint>{"Your words only go with Deny. Clear them to allow it."}</Hint>}
    </>
  );
}

function Question({ card }: { card: OpenCard }) {
  const { c } = useLook(), { desk, name } = usePanel(), questions = card.ref.card.questions ?? [];
  const [picks, setPicks] = useState(() => questions.map(() => ({ labels: [] as string[], notes: "" })));
  const armed = useArmed(), dead = useDead() || !armed, wait = waitWord(card, name);
  const set = (i: number, p: { labels?: string[]; notes?: string }) => setPicks((all) => all.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const full = questions.length > 0 && picks.every((p) => p.labels.length || p.notes.trim());
  if (!questions.length) return <Elsewhere card={card} />;
  return (
    <>
      {questions.map((q, i) => {
        const p = picks[i] ?? { labels: [], notes: "" };
        return (
          <View key={i} accessibilityRole={q.multiSelect ? undefined : "radiogroup"} style={{ gap: 7 }}>
            <Txt size={16} w="700" color={c.txb} lead={1.35}>{q.question}</Txt>
            {q.multiSelect && <Txt size={13} color={c.txd}>Pick one or more.</Txt>}
            {q.options.map((o) => {
              const on = p.labels.includes(o.label);
              return <Choice key={o.label} label={o.label} sub={o.description} more={o.preview} on={on} many={q.multiSelect} disabled={!!wait}
                onPress={() => set(i, { labels: q.multiSelect ? (on ? p.labels.filter((l) => l !== o.label) : [...p.labels, o.label]) : [o.label] })} />;
            })}
            <Field value={p.notes} onChange={(notes) => set(i, { notes })} label={`Your own words for: ${q.question}`} hint="Or say it in your own words" disabled={!!wait} />
          </View>
        );
      })}
      <Buttons>
        <AskButton label={wait ?? (full ? "Send answer" : questions.length > 1 ? "Answer each one first" : "Pick one to answer")} disabled={!!wait || !full || dead}
          onPress={() => void desk.answerQuestion(card.key, questions.map((q, i) => ({ header: q.header, labels: picks[i]?.labels ?? [], ...(picks[i]?.notes.trim() ? { notes: picks[i]!.notes.trim() } : {}) })))} />
      </Buttons>
    </>
  );
}

/** A key or password, or a kind newer than this app. */
function Elsewhere({ card }: { card: OpenCard }) {
  const { name } = usePanel(), { kind, summary } = card.ref.card;
  return (
    <>
      <Hint icon="monitor">{`${kind === "secret" ? "The agent asks for a key or password" : "This app doesn't know this kind of request"}. Answer it on ${name}.`}</Hint>
      {!!summary && <Hint>{summary}</Hint>}
    </>
  );
}
