/* One job: how it stands, what it may do there, and the way to its chat. It decides nothing. A job
   that waits for a yes gets the place on the desktop where one is given, and why that isn't here. */
import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import type { Problem } from "../../../shared/node/index.ts";
import {
  acceptMeans, accessWords, ageWords, connectionName, endsAccess, evidenceWords, kindName, kindOf, laneOf, latest, meaning, sayProblem, stateWords, steps, titleOf, WHY_NOT_HERE,
  type Board, type Job, type RivendellJobsClient,
} from "../../../shared/rivendellJobs/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Note, Page, Section, useTone } from "./parts";

const openLabel = (j: Job): string => (laneOf(j) === "needs" ? "Open its chat to answer" : j.state === "sent" || j.state === "unreported" ? "Read the answer in its chat" : "Open its chat");

export function JobPage({ client, desktop, board, job: j, trouble, onClose, onOpenChat, onLost }: {
  client: RivendellJobsClient; desktop: string;
  /** Null while the desktop is asked again: nothing of the job is drawn then. */
  board: Board | null; job: Job | null;
  /** The last reading failed, so this may be old. */
  trouble: Problem | null;
  onClose: () => void; onOpenChat?: (chatId: string, nodeId: string) => void;
  /** The way to the chat found that this phone is no longer let in. */
  onLost: (p: Problem) => void;
}) {
  const { c } = useLook(), tone = useTone();
  const [opening, setOpening] = useState(false), [refused, setRefused] = useState<Problem | null>(null), [only] = useState(latest), chatId = j?.chatId ?? null;
  useEffect(() => {
    // Leaving the app calls off a chat that was about to open: it would open on somebody who came back for something else.
    // So does another desktop, a job that went away or got another chat, and an access that ended.
    const stop = () => { only.cancel(); setOpening(false); };
    const sub = AppState.addEventListener("change", (s) => { if (s === "background") stop(); });
    return () => { stop(); sub.remove(); };
  }, [client, chatId, only]);
  if (!board || !j) {
    return <Page title={board ? "This job is gone" : "Rivendell job"} where={desktop} onClose={onClose}><Note say tone={trouble ? "bad" : "quiet"}>{trouble ? sayProblem(trouble, desktop) : board ? `${desktop} doesn't list it any more.` : `Asking ${desktop}…`}</Note></Page>;
  }
  const open = async () => {
    if (only.busy || !onOpenChat) return;
    const mine = only.begin();
    setOpening(true); setRefused(null);
    const r = await client.check(j);
    if (!only.finish(mine)) return;
    setOpening(false);
    if (r.ok) { onClose(); onOpenChat(r.value.chatId, r.value.nodeId); } else if (endsAccess(r.problem)) onLost(r.problem); else setRefused(r.problem);
  };
  const state = stateWords(j), decide = steps(j, desktop), kind = kindOf(j.kind), evidence = evidenceWords(j), ended = laneOf(j) === "ended" || laneOf(j) === "look";
  const facts = [["Connection", connectionName(board, j)], ["Repository", j.where], ["Whose", j.offered === true ? "A teammate's. The desktop doesn't tell this app the name" : null], [ended ? "Last change" : "Since", ageWords(j.at, Date.now() / 1000)]].filter((f): f is [string, string] => !!f[1]);
  return (
    <Page title={titleOf(j)} where={`${kindName(j.kind, j.step)} on ${desktop}`} onClose={onClose}>
      {trouble && <Note say tone="bad">{`${sayProblem(trouble, desktop)} This may be old.`}</Note>}
      <View style={{ gap: 4 }}>
        <Txt size={16} w="600" lead={1.4} color={tone(state.tone)} accessibilityLiveRegion="polite">{state.text}</Txt>
        {j.earlier && <Note>An earlier try. The same job ran again later in another chat.</Note>}
        {meaning(j, desktop).map((x) => <Note key={x}>{x}</Note>)}
      </View>
      {j.chatId && onOpenChat && (
        <View style={{ gap: 6 }}>
          <Button primary label={opening ? "Looking for its chat…" : openLabel(j)} disabled={opening} onPress={() => void open()} />
          {refused && <Note say tone="bad">{sayProblem(refused, desktop)}</Note>}
        </View>
      )}
      {decide && (
        <Section title="To decide, use the desktop">
          <Note>{WHY_NOT_HERE}</Note>
          {decide.map((x, i) => <Note key={x}>{`${i + 1}. ${x}`}</Note>)}
        </Section>
      )}
      <Section title="What it does">
        {kind && <Note>{kind.does}</Note>}
        <Note tone={kind?.access === "none" ? "quiet" : "care"}>{accessWords(j)}</Note>
        {decide && acceptMeans(j).map((x) => <Note key={x}>{x}</Note>)}
        {evidence && <Note>{evidence}</Note>}
      </Section>
      <Section title="About it">
        {facts.map(([k, v]) => <Txt key={k} size={14} lead={1.45} color={c.txm}>{`${k}: ${v}`}</Txt>)}
      </Section>
      {(j.state === "failed" || j.state === "person") && <Note>{`This app doesn't run a job again. Some kinds have RUN AGAIN under their chat on ${desktop}.`}</Note>}
    </Page>
  );
}
