/* The device runs an ordinary chat asked for: one row, and a page with what the chat records of each.
   It reads what the chat already has and asks for nothing. */
import { useEffect, useState } from "react";
import { View } from "react-native";
import type { Problem } from "../../../shared/node/index.ts";
import {
  ageWords, deviceTool, endsAccess, markTitle, markWords, problemWords, sendCardWords, sentEffects, sentLimits, sentSteps, sentSummary, RUN_TOOL, type SentMark, type SentRuns as Runs,
} from "../../../shared/deviceRuns/index.ts";
import { Button, Icon, Tap, Txt, useLook, type Machine } from "../sidebar";
import { Note, Page, Section, useSeconds, useTone } from "./parts";

export interface SentRunsProps {
  machine: Pick<Machine, "id" | "name">;
  chatId: string;
  /** Null while the chat isn't read, and when this phone may not read it. */
  runs: Runs | null;
  /** Why the chat isn't up to date, if it isn't. */
  problem: Problem | null;
  /** When the chat was last read, epoch seconds by this phone's clock. */
  readAt: number | null;
}

/** Nothing at all for a chat that asked for no run. */
export function SentRuns(p: SentRunsProps) {
  const { machine, chatId, runs, problem } = p;
  // Another desktop can have a chat with the same id, and a lost access ends what was read before.
  if (!runs || runs.nodeId !== machine.id || runs.chatId !== chatId || (problem && endsAccess(problem))) return null;
  return <Mine key={`${machine.id}/${chatId}`} {...p} runs={runs} />;
}

function Mine({ machine, runs, problem, readAt }: SentRunsProps & { runs: Runs }) {
  const { c } = useLook(), [open, setOpen] = useState(false), text = sentSummary(runs), desktop = machine.name;
  if (!text) return null;
  return (
    <>
      <Tap label={`Device runs of this chat: ${text}`} hint="Shows what is recorded of them" onPress={() => setOpen(true)}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.panel2 }}>
        <Icon name="monitor" size={18} color={c.info} />
        <Txt size={14} lead={1.4} color={c.txm} style={{ flex: 1 }}><Txt size={14} w="600" color={c.txh}>Device runs</Txt>{`  ${text}`}</Txt>
        <Icon name="chevron-right" size={17} />
      </Tap>
      {open && <Details runs={runs} desktop={desktop} problem={problem} readAt={readAt} onClose={() => setOpen(false)} />}
    </>
  );
}

const SHOWN = 20;
function Details({ runs, desktop, problem, readAt, onClose }: { runs: Runs; desktop: string; problem: Problem | null; readAt: number | null; onClose: () => void }) {
  const now = useSeconds(), [most, setMost] = useState(SHOWN);
  const read = `From this chat on ${desktop}, read ${readAt === null ? "at a time this phone doesn't know" : ageWords(readAt, now)}.`;
  return (
    <Page title="Device runs of this chat" where={`Asked for on ${desktop}`} onClose={onClose}>
      <Note say={!!problem} tone={problem ? "bad" : "quiet"}>{problem ? `${problemWords(problem, desktop)} ${read} More may have happened since.` : read}</Note>
      <Section title="What the chat records, newest first">
        {runs.marks.slice(0, most).map((m) => <Mark key={m.key} mark={m} now={now} />)}
        {runs.marks.length > most && <View style={{ alignItems: "flex-start" }}><Button label={`Show more (${runs.marks.length - most})`} onPress={() => setMost(most + SHOWN)} /></View>}
        {runs.partial && <Note tone="care">Earlier messages of this chat aren't loaded, so there may be more.</Note>}
        {sentLimits(desktop).map((x) => <Note key={x}>{x}</Note>)}
      </Section>
      <Section title="What a run sends, and what comes back">{sentEffects(desktop).map((x) => <Note key={x}>{x}</Note>)}</Section>
      <Section title={`On ${desktop}`}>{sentSteps(desktop).map((x) => <Note key={x}>{x}</Note>)}</Section>
    </Page>
  );
}

function Mark({ mark: m, now }: { mark: SentMark; now: number }) {
  const { c, theme } = useLook(), tone = useTone(), says = markWords(m), title = markTitle(m), age = ageWords(m.at, now);
  return (
    <View accessible accessibilityLabel={`${title}, ${age}. ${says.text}`} style={{ gap: 3, padding: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt w="600" color={c.txh}>{title}</Txt>
      <Txt size={14} lead={1.4} color={tone(says.tone)}>{`${says.text}.`}</Txt>
      <Txt size={13} color={c.txd}>{age}</Txt>
    </View>
  );
}

/** In an approval card, above its buttons, when the card asks to send a device run. Null for every other card. It adds no button. */
export function SendRunNote({ card, desktop }: { card: { kind: string; tool_name?: string }; desktop: string }) {
  const { c } = useLook(), words = sendCardWords(desktop), on = card.kind === "permission" && deviceTool(card.tool_name) === RUN_TOOL;
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [on]);
  if (!on) return null;
  return (
    <View testID="send-run-note" style={{ gap: 6 }}>
      {/* The files come first: at large text the rest may need a scroll. */}
      {[words[0]!, words[2]!].map((x) => <Txt key={x} size={14} w="600" lead={1.4} color={c.warn}>{x}</Txt>)}
      {all ? [words[1]!, ...words.slice(3)].map((x) => <Note key={x}>{x}</Note>) : <View style={{ alignItems: "flex-start" }}><Button label="What else it does" onPress={() => setAll(true)} /></View>}
    </View>
  );
}
