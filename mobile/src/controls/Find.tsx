/* Finding what was said in one chat, and showing a found message where it was said. */
import { useEffect, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { controlRights, messageKey, type ControlProblem, type MessageRef, type SearchHit } from "../../../shared/node/index.ts";
import type { Snapshot } from "../../../shared/sessions/index.ts";
import { knownRow, sift, whose } from "../../../shared/automaticPrompts/index.ts";
import { knownLoss } from "../../../shared/butlerActivity/index.ts";
import { safeHit, type SafeHit } from "../../../shared/deviceRuns/index.ts";
import { provenHit, WITHHELD } from "../../../shared/turnOutcomes/index.ts";
import { Button, Group, Tap, Txt, useLook } from "../sidebar";
import { Note, Sheet } from "./parts";
import type { PhoneControls } from "./phone.ts";
import { marked, readMessage, type Found } from "./search.ts";
import { plural, sayControl } from "./words.ts";

const WAIT_MS = 350;
type Hit = SafeHit & { who: ReturnType<typeof whose> };
const whatOf = (h: Hit): string => (!h.kind || h.withheld ? "Found" : h.kind === "text" ? "It said" : h.kind === "result" ? "It answered" : h.who === "mystical" ? "Mystical sent" : WHAT[h.kind][h.who]);
const WHAT = { prompt: { you: "You asked", someone: "Asked" }, steer: { you: "You added", someone: "Added" } } as const;

function Marked({ text, words, size = 14 }: { text: string; words: string; size?: number }) {
  const { c } = useLook();
  return <Txt size={size} lead={1.45} color={c.tx}>{marked(text, words).map((p, i) => (p.on ? <Txt key={i} size={size} lead={1.45} w="700" color={c.txb} style={{ backgroundColor: c.sel }}>{p.text}</Txt> : p.text))}</Txt>;
}

/** Takes a person to a found message's place in its chat. `said`: its words as they were shown, so that a changed one is refused. */
export type ShowMessage = (m: MessageRef, said: string) => void;

/** The message with its turn round it, read from the desktop. */
export function MessageView({ controls, message, words, desktop, onShow }: {
  controls: PhoneControls; message: MessageRef; words: string; desktop: string; onShow?: ShowMessage;
}) {
  const { c, theme } = useLook();
  const key = messageKey(message);
  const [got, setGot] = useState<{ of: string; found?: Found; why?: string } | null>(null), [again, setAgain] = useState(0), there = useRef(false);
  useEffect(() => { there.current = true; return () => { there.current = false; }; }, [key]);
  useEffect(() => {
    let on = true;
    void readMessage(controls.app.desktop(message.nodeId), message).then((r) => {
      if (on) setGot(r.ok ? { of: key, found: r.value } : { of: key, why: r.problem.kind === "not_found" ? "That message isn't in the chat any more." : sayControl(r.problem, desktop) });
    });
    return () => { on = false; };
    // `key` stands for all of `message`.
  }, [controls, key, desktop, again]);
  const now = got?.of === key ? got : null;
  if (!now) return <Txt color={c.txd} style={{ paddingVertical: 14 }}>{`Reading it from ${desktop}…`}</Txt>;
  if (!now.found) return <Note tone="warn" action={<View style={{ flexDirection: "row" }}><Button label="Read again" onPress={() => { setGot(null); setAgain(again + 1); }} /></View>}>{now.why ?? ""}</Note>;
  const { prompt, byMystical, paired, promptHit, parts } = now.found;
  const said = promptHit ? prompt : parts.find((p) => p.hit)?.text;
  const block = (k: string, who: string, text: string, hit: boolean) => (
    <View key={k} testID={hit ? "found-message" : undefined} style={{ gap: 4, marginTop: 10, padding: 12, borderWidth: hit ? 2 : 1, borderColor: hit ? c.acc : c.line, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
      <Txt size={12.5} color={hit ? c.acc : c.txd}>{who}</Txt>
      {hit ? <Marked text={text} words={words} size={15} /> : <Txt lead={1.45} lines={4}>{text}</Txt>}
    </View>
  );
  return (
    <View>
      {onShow && said && said !== WITHHELD && <View style={{ flexDirection: "row", paddingTop: 4 }}><Button primary label="Show it in the chat" onPress={() => { if (there.current) onShow(message, said); }} /></View>}
      {!!prompt.trim() && block("prompt", byMystical ? "Mystical sent" : paired ? "Asked" : "You asked", prompt, promptHit)}
      {parts.map((p) => (
        <View key={p.key}>
          {p.steps > 0 && <Txt size={13} color={c.txd} style={{ paddingTop: 10, paddingHorizontal: 2 }}>{`${plural(p.steps, "step")} of work`}</Txt>}
          {block(p.key, { you: "You added", someone: "Added", agent: "It said", other: "Added by another agent or by Mystical" }[p.who], p.text, p.hit)}
        </View>
      ))}
    </View>
  );
}

/** A message opened from the sidebar's search: `ChatContext.ref.target`, over its chat. */
export function MessageSheet({ controls, message, words, desktop, onClose, onShow }: {
  controls: PhoneControls; message: MessageRef | null; words: string; desktop: string; onClose: () => void; onShow?: ShowMessage;
}) {
  const [last, setLast] = useState(message);
  if (message && message !== last) setLast(message);
  return <Sheet open={!!message} title="Found message" tall onClose={onClose}>{last && <MessageView controls={controls} message={last} words={words} desktop={desktop} onShow={onShow} />}</Sheet>;
}

type State = { of: string; hits: Hit[] } | { of: string; problem: ControlProblem } | null;

export function FindInChat({ controls, now, desktop, onShow }: { controls: PhoneControls; now: Snapshot; desktop: string; onShow?: ShowMessage }) {
  const { c, theme, face } = useLook();
  const [words, setWords] = useState(""), [state, setState] = useState<State>(null), [open, setOpen] = useState<MessageRef | null>(null);
  const shown = useRef(now);
  useEffect(() => { shown.current = now; });
  const q = words.trim(), long = [...q].length >= 2, { nodeId, chat, title } = now;
  // What was found goes with the access to the chat, and doesn't come back with it: it is looked for anew.
  const lost = !chat || knownLoss(now, undefined);
  if ((lost && (state || open)) || (open && (open.nodeId !== nodeId || open.chatId !== chat?.id))) { setState(null); setOpen(null); }
  const may = !lost && !!now.desktop && controlRights(now.desktop.rights.level).search, id = chat?.id, project = chat?.project;
  /** The words, in this chat on this desktop: another's finds are never its own. */
  const of = JSON.stringify([nodeId, id, q]);
  const judge = (h: SearchHit, s: Snapshot): Hit[] => {
    const known = knownRow(s.rows, h.message?.turnId, s.senders), own = sift(h, q, s.chat, known);
    const safe = own && safeHit(own.hit, (n) => [...(controls.lists(n) ?? []), ...(s.chat ? [s.chat] : [])], own.from);
    return safe ? [{ ...(safe.withheld ? safe : provenHit(safe, () => s.rows)), who: whose(h, known) }] : [];
  };
  useEffect(() => {
    if (!long || !may || id === undefined || project === undefined) return;
    let on = true;
    const t = setTimeout(() => {
      void controls.app.desktop(nodeId).controls.searchChat({ id, project, title }, q).then((r) => { if (on) setState(r.ok ? { of, hits: r.value.flatMap((h) => judge(h, shown.current)) } : { of, problem: r.problem }); });
    }, WAIT_MS);
    return () => { on = false; clearTimeout(t); };
  }, [controls, nodeId, id, project, title, q, long, may]);
  if (lost) return <Note>{`This phone can't read this chat on ${desktop} now, so it finds nothing in it.`}</Note>;
  if (!may) return <Note>{`This phone's access on ${desktop} doesn't include search.`}</Note>;
  if (open) {
    return <View><View style={{ flexDirection: "row" }}><Button label="Back to the results" onPress={() => setOpen(null)} /></View><MessageView controls={controls} message={open} words={q} desktop={desktop} onShow={onShow} /></View>;
  }
  const at = state?.of === of ? state : null, off = at && "problem" in at && at.problem.kind === "unavailable" ? at.problem : null;
  // Judged anew on each draw: a turn's row can come or change, and then what it doesn't show goes from here too.
  const hits = at && "hits" in at ? at.hits.flatMap((h) => (h.withheld ? [h] : h.kind === "prompt" && now.rows.some((r) => r.k === "prompt" && r.turn === h.message?.turnId) ? judge(h, now) : [{ ...provenHit(h, () => now.rows), who: h.who }])) : [];
  return (
    <View>
      <TextInput value={words} onChangeText={setWords} autoFocus placeholder="Words in this chat" placeholderTextColor={c.txd} accessibilityLabel="Words to find in this chat" autoCapitalize="none" autoCorrect={false} returnKeyType="search"
        selectionColor={c.acc} cursorColor={c.acc} keyboardAppearance={theme.light ? "light" : "dark"}
        style={[{ minHeight: 48, marginBottom: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel3, color: c.txb, fontSize: 16 }, face("400")]} />
      {off ? <Note tone="warn">{sayControl(off, desktop)}</Note>
        : !q ? null : !long ? <Txt size={14} color={c.txd}>Type two letters or more.</Txt>
          : !at ? <Txt size={14} color={c.txd}>Searching…</Txt>
            : "problem" in at ? <Note tone="warn">{sayControl(at.problem, desktop)}</Note>
              : !hits.length ? <Txt size={14} lead={1.45} color={c.txd}>{`${desktop} found no "${q}" here.${/[^\x00-\x7f]|["\\]/.test(q) ? " It can still be in an answer: with letters or quotes like these only what you asked is searched well." : " Try fewer words if you expected it."}`}</Txt> : null}
      {hits.length > 0 && (
        <Group>
          {hits.map((h, i) => (
            <Tap key={h.message ? messageKey(h.message) : i} label={`${whatOf(h)}: ${h.snippet}`} disabled={!h.message || !h.opens} onPress={() => setOpen(h.message)}
              style={{ gap: 3, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
              <Txt size={12.5} color={c.txd}>{whatOf(h)}</Txt>
              <Marked text={h.snippet} words={h.withheld ? "" : q} />
            </Tap>
          ))}
        </Group>
      )}
    </View>
  );
}
