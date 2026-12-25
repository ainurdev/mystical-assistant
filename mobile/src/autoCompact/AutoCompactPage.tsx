/* Where one chat compacts by itself: what is set, the points to pick from, and a review before the one write.
   It never touches the message box, the queue or a card: the page lies over the chat. shared/autoCompact/client.ts has the rules. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  ABOUT, cares, choices, contextWords, COST, effectWords, exactChat, exactDesktop, LAST_WINS, limitWords, loginWords, MODEL, NO_POINT, pendingWords, pointName, pointSub, pointWords, problemWords, projectWords,
  savedWords, SCOPE, WHEN, type CompactOpen, type CompactProblem, type CompactReview, type CompactSeen, type Point,
} from "../../../shared/autoCompact/index.ts";
import { Button, Group, Label, PickRow, Txt } from "../sidebar";
import type { AutoCompact } from "./autoCompact";
import { Buttons, Cares, Fact, Note, Page } from "./parts";

export interface AutoCompactPageProps {
  compact: AutoCompact; nodeId: string; chatId: string;
  /** The desktop's name as the sidebar shows it, until it says its own. */
  desktop: string;
  /** Why this phone may not change it there now, by what the app heard. The page then drops all it had and asks nothing, also not when this ends: that takes a tap. */
  barred: CompactProblem | null;
  onClose: () => void;
}

export function AutoCompactPage(p: AutoCompactPageProps) {
  // The same chat id on another desktop is another chat.
  return <One key={`${p.nodeId}|${p.chatId}`} {...p} />;
}

function One({ compact, nodeId, chatId, desktop, barred, onClose }: AutoCompactPageProps) {
  const [client] = useState(() => compact.at(nodeId));
  const [seen, setSeen] = useState<CompactSeen | null>(null), [problem, setProblem] = useState<CompactProblem | null>(null), [busy, setBusy] = useState<"read" | "review" | "save" | null>("read");
  const [review, setReview] = useState<CompactReview | null>(null), [saved, setSaved] = useState<Point | undefined>(undefined), [before, setBefore] = useState<Point | undefined>(undefined);
  // Whatever comes in for an earlier wave is for a page nobody is on any more. Set before anything waits, so a second tap does nothing.
  const wave = useRef(0), on = useRef(false);

  const [stopped, setStopped] = useState(false), idle = useRef(false), shut = !!barred;
  useLayoutEffect(() => {
    if (!shut) return;
    idle.current = true; wave.current++; on.current = false;
    client.leave();
    setStopped(true); setBusy(null); setSeen(null); setReview(null); setProblem(null); setSaved(undefined); setBefore(undefined);
  }, [client, shut]);

  /** By a person's tap, or while nothing stopped it. */
  async function read(after?: Point) {
    if (shut) return;
    idle.current = false; setStopped(false);
    const mine = ++wave.current, was = client.pending(chatId);
    on.current = false;
    setBusy("read"); setReview(null); setSaved(undefined);
    const got = await client.see(chatId);
    if (mine !== wave.current) return;
    setBusy(null);
    // What can't be read now isn't shown as if it still held.
    setSeen(got.ok ? got.value : null); setProblem(got.ok ? null : got.problem);
    if (after !== undefined) setSaved(after);
    else if (was && !client.pending(chatId)) { setSaved(was.to); setBefore(was.from); }
  }
  async function pick(to: Point) {
    if (on.current) return;
    on.current = true;
    const mine = ++wave.current;
    setBusy("review"); setProblem(null); setSaved(undefined);
    const got = await client.review(chatId, to);
    if (mine !== wave.current) return;
    on.current = false;
    setBusy(null);
    if (got.ok) { setSeen(got.value.chat); setReview(got.value); } else { setProblem(got.problem); setSeen(null); }
  }
  async function save(r: CompactReview) {
    if (on.current) return;
    on.current = true;
    const mine = ++wave.current;
    setBusy("save");
    const got = await client.confirm(r, { confirmed: true });
    if (mine !== wave.current) return;
    if (got.ok) { setBefore(got.value.from); void read(got.value.saved); return; }
    on.current = false;
    setBusy(null); setReview(null); setSeen(null); setProblem(got.problem);
  }
  /** Leaves the review. A yes that is still looking doesn't leave; one that was sent is told about by `pending`. */
  function back() { client.leave(); void read(); }

  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  useEffect(() => {
    if (!idle.current) void latest.current();
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") { away = true; wave.current++; client.leave(); }
      if (s === "active" && away) { away = false; if (!idle.current) void latest.current(); }
    });
    return () => { wave.current++; client.leave(); sub.remove(); };
  }, [client]);
  const name = seen?.desktop ?? desktop, pending = client.pending(chatId);
  const where = seen ? `${seen.title}\nOn ${exactDesktop(seen)}` : `On ${desktop} (${nodeId.slice(0, 6)})`;
  if (barred || stopped) return (
    <Page step="shut" title="When this chat compacts" where={`On ${desktop} (${nodeId.slice(0, 6)})`} first onBack={onClose}>
      <Note say tone={barred ? "bad" : undefined}>{barred ? problemWords(barred, desktop) : `This phone's access on ${desktop} is back. Nothing was read since, and a review from before doesn't count.`}</Note>
      {!barred && <Buttons><Button label="Look again" onPress={() => void read()} /></Buttons>}
    </Page>
  );
  if (review) return (
    <Page step="review" title="Change where this chat compacts?" where={where} first={false} onBack={back}>
      <Group>
        <Fact first name="Chat" value={exactChat(review.chat)} />
        <Fact name="Project" value={projectWords(review.chat)} />
        <Fact name="On" value={exactDesktop(review.chat)} />
        <Fact name="Now" value={pointWords(review.from)} />
        <Fact strong name="After" value={pointWords(review.to)} />
        <Fact name="Its context" value={contextWords(review.chat.tokens)} />
        <Fact name="Its next turn starts on" value={loginWords(review.chat.login)} />
        {review.chat.turnLogin !== null && <Fact name="The turn that runs now is on" value={loginWords(review.chat.turnLogin)} />}
      </Group>
      <Cares of={cares(review)} />
      <Note>{effectWords(review.from, review.to)}</Note>
      <Note>{WHEN}</Note>
      <Note>{COST}</Note>
      <Note>{limitWords(review.chat.atLimit)}</Note>
      {typeof review.to === "number" && <Note>{MODEL}</Note>}
      <Note>{LAST_WINS}</Note>
      {busy === "save" && <Note say>{`Looking once more, then saving on ${name}…`}</Note>}
      <Buttons>
        <Button primary label={`Save on ${name}`} disabled={busy !== null} onPress={() => void save(review)} />
        <Button label={busy === "save" ? "Leave this" : "Cancel"} onPress={back} />
      </Buttons>
    </Page>
  );
  return (
    <Page step="look" title="When this chat compacts" where={where} first onBack={onClose}>
      {busy && <Note say>{seen ? `Reading it once more on ${name}…` : `Asking ${name}…`}</Note>}
      {saved !== undefined && !busy && <Note say>{savedWords(saved, seen?.state === "open" ? seen.point : undefined)}</Note>}
      {problem && !busy && problem.kind !== "uncertain" && <Note say tone="bad">{problemWords(problem, name)}</Note>}
      {pending && !busy && <><Cares of={[pendingWords(pending, name)]} />{pending.looked && !pending.waiting && <Buttons><Button label="Go on without it" onPress={() => { client.release(chatId); void read(); }} /></Buttons>}</>}
      {(problem || pending) && !busy && <Buttons><Button label="Look again" onPress={() => void read()} /></Buttons>}
      {seen?.state === "closed" && <><Txt size={18} w="700">Not changed from here</Txt><Note>{seen.why}</Note></>}
      {seen?.state === "open" && <Open seen={seen} before={before} still={busy !== null || !!pending} onPick={(p) => void pick(p)} />}
      <Label>What this is</Label>
      <Note>{ABOUT}</Note>
      <Note>{COST}</Note>
    </Page>
  );
}

function Open({ seen, before, still, onPick }: { seen: CompactOpen; before: Point | undefined; still: boolean; onPick: (p: Point) => void }) {
  return (
    <>
      <Group>
        <Fact first strong name="Set now" value={pointWords(seen.point)} />
        <Fact name="Its context" value={contextWords(seen.tokens)} />
      </Group>
      {typeof seen.point !== "number" && <Note>{NO_POINT}</Note>}
      <Label>Compact by itself</Label>
      <Group radio label="Compact by itself">
        {choices(seen.point, before).map((p, i) => <PickRow key={String(p)} first={!i} label={pointName(p)} sub={pointSub(p)} on={p === seen.point} disabled={still} onPress={() => { if (p !== seen.point) onPick(p); }} />)}
      </Group>
      <Note>A tap shows what would change. Nothing is saved before you say so there.</Note>
      <Note>{SCOPE}</Note>
      <Note>{WHEN}</Note>
    </>
  );
}
