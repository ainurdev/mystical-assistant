/* A chat, read only: its last turns as the desktop has them. A stand-in for the real transcript
   and composer, which take this slot; it draws what `shared/node` gives and sends nothing. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isKnown, type KnownEvent, type Problem, type RunEvent } from "../../../shared/node/index.ts";
import { sentence } from "../data/rows";
import type { Desktops } from "../data/desktops";
import { Button, Txt, useLook, type ChatContext } from "../sidebar";

interface Line { key: string; kind: "you" | "agent" | "quiet"; text: string }
interface Page { lines: Line[]; older: boolean; running: boolean }

const TAIL = 5, AGAIN_MS = 2000;

/** One event as a line. A kind this build doesn't know gets a plain one: leaving it out would hide work. */
function lineOf(e: RunEvent): Omit<Line, "key"> | null {
  if (!isKnown(e)) return { kind: "quiet", text: `Something this app can't show yet (${e.type})` };
  const k = e as KnownEvent;
  switch (k.type) {
    case "text": return { kind: "agent", text: k.text };
    case "tool": return { kind: "quiet", text: `${k.name}: ${k.summary}` };
    case "error": return { kind: "quiet", text: `Error: ${k.message}` };
    case "stopped": return { kind: "quiet", text: "Stopped" };
    case "steer": return { kind: "you", text: k.text };
    case "result": return { kind: k.is_error ? "quiet" : "agent", text: k.result };
    case "permission": case "question": return { kind: "quiet", text: "It asked for your answer. This build can't answer yet; use the desktop." };
    default: return null;                 // progress and answers that the lines above already imply
  }
}
const linesOf = (turn: string, prompt: string | null, events: RunEvent[]): Line[] => [
  ...(prompt === null ? [] : [{ key: `${turn}:you`, kind: "you" as const, text: prompt }]),
  ...events.flatMap((e, i) => { const l = lineOf(e); return l?.text ? [{ ...l, key: `${turn}:${i}` }] : []; }),
];

async function readPage(desktops: Desktops, at: ChatContext): Promise<Page | Problem | null> {
  const { machine, id } = at.ref, d = desktops.client(machine), own = desktops.own(at.ref);
  if (!d) return null;
  if (at.machine?.lists !== "own") {
    const got = await d.chat(id, { tail: TAIL });
    if (!got.ok) return got.problem;
    const { turns, events, has_older } = got.value, shown = turns.slice(-TAIL);
    return { older: !!has_older, running: turns.at(-1)?.status === "running",
      lines: shown.flatMap((t) => linesOf(t.id, t.prompt, events.filter((e) => e.turn_id === t.id))) };
  }
  // The desktop refuses this phone the chat, but not the turn it started there.
  if (!own?.job) return { lines: [], older: false, running: false };
  const got = await d.run(own.job);
  return got.ok ? { older: false, running: !got.value.exited, lines: linesOf(own.job, own.title, got.value.events) } : got.problem;
}

export function ChatView({ at, desktops }: { at: ChatContext; desktops: Desktops }) {
  const { c, theme } = useLook();
  const inset = useSafeAreaInsets();
  const [page, setPage] = useState<Page | null>(null), [problem, setProblem] = useState<Problem | null>(null);
  const name = at.machine?.name ?? "That desktop", unsure = desktops.own(at.ref)?.unsure;
  const now = useRef(at);
  useEffect(() => { now.current = at; });

  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      const got = await readPage(desktops, now.current);
      if (!on) return;
      if (got && "kind" in got) setProblem(got);
      else {
        setProblem(null); setPage(got);
        // The desktop shows a turn in a chat we weren't sure of: that may well be the message.
        if (unsure && got?.lines.length) void desktops.settle(now.current.ref);
        if (got?.running) timer = setTimeout(go, AGAIN_MS);
      }
    };
    void go();
    return () => { on = false; clearTimeout(timer); };
    // Again when the desktop comes back, or tells us more or less than before.
  }, [desktops, at.machine?.state, at.machine?.lists, unsure]);

  const list = useRef<ScrollViewInstance>(null), landed = useRef(false);
  const toEnd = useCallback(() => { if (!landed.current && page) { landed.current = true; list.current?.scrollToEnd({ animated: false }); } }, [page]);
  return (
    <ScrollView ref={list} onContentSizeChange={toEnd} contentContainerStyle={{ gap: 14, padding: 16, paddingLeft: 16 + inset.left, paddingRight: 16 + inset.right, paddingBottom: inset.bottom + 20 }}>
      {page?.older && <Txt size={13} color={c.txd}>{`The last ${TAIL} turns. Older ones are on ${name}.`}</Txt>}
      {!page && !problem && <Txt color={c.txd}>Reading the chat…</Txt>}
      {page?.lines.map((l) => l.kind === "you" ? (
        <View key={l.key} style={{ padding: 12, borderRadius: theme.radius.m, borderWidth: 1, borderColor: c.line, backgroundColor: c.panel }}><Txt color={c.txb} lead={1.45} selectable>{l.text}</Txt></View>
      ) : <Txt key={l.key} size={l.kind === "quiet" ? 13 : 15} color={l.kind === "quiet" ? c.txd : c.tx} lead={1.45} selectable>{l.text}</Txt>)}
      {unsure && <Unsure at={at} desktops={desktops} name={name} prompt={unsure.prompt} />}
      {page && !page.lines.length && !unsure && (
        <Txt color={c.txd}>{at.machine?.lists === "own" ? `This phone's access on ${name} doesn't include reading this chat.` : "Nothing in this chat yet."}</Txt>
      )}
      {problem && <Txt color={c.err} accessibilityRole="alert">{sentence(problem, name)}</Txt>}
      {page && <Txt size={13} color={c.txd}>{page.running ? "Working…" : "Read only in this build."}</Txt>}
    </ScrollView>
  );
}

/** A first message nobody confirmed. Looking is all this offers: sending it again takes a new chat. */
function Unsure({ at, desktops, name, prompt }: { at: ChatContext; desktops: Desktops; name: string; prompt: string }) {
  const { c, theme } = useLook();
  const [said, setSaid] = useState(""), [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    const fate = await desktops.settle(at.ref);
    setSaid(fate === "not_seen" ? `${name} doesn't have it now. It could still arrive.` : fate === "unknown" ? `${name} can't say from here. Look on ${name} itself.` : "");
    setBusy(false);
  };
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: theme.radius.m, borderWidth: 1, borderStyle: "dashed", borderColor: c.warn }}>
      <Txt w="600" color={c.warn}>May not have been sent</Txt>
      <Txt color={c.txb} lead={1.45} selectable>{prompt}</Txt>
      <Txt size={13.5} color={c.txm} lead={1.45}>{`${name} didn't answer when this went out. It won't be sent again by itself.`}</Txt>
      {!!said && <Txt size={13.5} color={c.txm} accessibilityLiveRegion="polite">{said}</Txt>}
      <Button label={busy ? "Looking…" : `Check on ${name}`} disabled={busy} onPress={() => { void look(); }} />
    </View>
  );
}
