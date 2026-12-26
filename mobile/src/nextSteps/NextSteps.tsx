/* What a desktop suggests to do next in one project (AUTO-09), as a page over the Project tab.

   Opening it reads the list once. Nothing reads again by itself, and nothing here writes: a suggestion
   ends as words in the New chat sheet, where a person starts it. A new look costs an agent run whose
   folder this phone can't make sure of, so the page only says where on the desktop to start it.

   The page belongs to one project of one desktop, by its key. All it read goes with it. */
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Level } from "../../../shared/node/index.ts";
import type { Checkout } from "../../../shared/projects/index.ts";
import { EFFORT, plain, say, sayAge, sayStepsProblem, type Board, type NextSteps, type StartReview, type Step, type StepsProblem, type StepsResult } from "../../../shared/nextSteps/index.ts";
import { Note, Page, Path, useAct } from "../projects/parts";
import { Button, Group, Icon, Label, Tap, Txt, useLook } from "../sidebar";

/** In the Project tab. It reads nothing. */
export function NextStepsRow({ desktop, onPress }: { desktop: string; onPress: () => void }) {
  return <View style={{ paddingTop: 18 }}><Group><Line title={say.title} sub={say.row(desktop)} first onPress={onPress} /></Group></View>;
}

export interface NextStepsPageProps {
  client: NextSteps<Checkout>;
  project: { id: string; name: string };
  desktop: string;
  /** What that desktop lets this phone do now. */
  level: Level | null;
  online: boolean;
  /** The app's list still has this project on this desktop. */
  listed: boolean;
  open: boolean;
  onClose: () => void;
  /** Puts the words in New chat, at this checkout. Returns why not, and then has changed nothing. */
  onWrite: (r: StartReview<Checkout>) => string | null;
}

export function NextStepsPage(p: NextStepsPageProps) {
  // A new client is a new pairing. That, lowered access and a project off the list take all that was read, a review too.
  const [last, setLast] = useState({ client: p.client, n: 0 });
  if (last.client !== p.client) setLast({ client: p.client, n: last.n + 1 });
  return <Steps key={`${p.client.nodeId}|${p.project.id}|${last.n}|${p.level === "admin"}|${p.listed}`} {...p} />;
}

function Steps({ client, project, desktop, level, online, listed, open, onClose, onWrite }: NextStepsPageProps) {
  const { c, theme } = useLook(), { busy, run } = useAct(), may = level === "admin" && listed;
  const [board, setBoard] = useState<Board | null>(null), [problem, setProblem] = useState<StepsProblem | null>(null), [review, setReview] = useState<StartReview<Checkout> | null>(null), [said, setSaid] = useState<string | null>(null);
  /** Back, or closing the page, ends what was asked before it: a late answer opens no review and writes nothing. */
  const round = useRef(0), going = useRef(false), next = () => ++round.current;
  /** What is on screen now. A control of a page or a review that is gone does nothing, however late it is pressed. */
  const shown = useRef({ open, board, review });
  useEffect(() => { shown.current = { open, board, review }; });
  useEffect(() => () => { round.current++; shown.current = { open: false, board: null, review: null }; }, []);

  const failed = (x: StepsProblem) => {
    setReview(null); setProblem(x);
    if (x.kind === "access" || x.kind === "refused" || x.kind === "off" || x.kind === "not_found") setBoard(null);
  };
  const act = <T,>(on: { board: Board | null; review: StartReview<Checkout> | null }, ask: () => Promise<StepsResult<T>>, then: (v: T) => void) => {
    // A second tap in the same frame, which `run` would drop, must not end the first one's round.
    const now = shown.current;
    if (going.current || !now.open || now.board !== on.board || now.review !== on.review) return;
    going.current = true;
    const mine = next();
    setProblem(null); setSaid(null);
    run(() => ask().finally(() => { going.current = false; }), (r) => { if (mine !== round.current) return; if (r.ok) then(r.value); else failed(r.problem); });
  };
  const read = () => act({ board: shown.current.board, review: null }, () => client.board(project.id), setBoard);
  const first = useRef(read);
  useEffect(() => { if (open && may) first.current(); }, [open, may]);

  const back = () => { next(); if (review) setReview(null); else onClose(); };
  const shut = !online || busy;
  const show = (s: Step) => act({ board, review: null }, () => client.reviewStart(board!, s), setReview);
  const use = (r: StartReview<Checkout>) => act({ board, review: r }, () => client.confirmStart(r), (now) => { const no = onWrite(now); if (no) setSaid(no); else setReview(null); });

  const start = review, trouble = online && problem && <Note say tone={problem.kind === "stale" || problem.kind === "off" || problem.kind === "desk" ? "care" : "bad"}>{sayStepsProblem(problem, desktop)}</Note>;
  return (
    <Page open={open} title={say.title} on={`${project.name}, on ${desktop}`} onClose={back}>
      <View testID="next-steps" style={{ paddingTop: 14, gap: 6 }}>
        {!may ? <Note>{listed ? say.level(desktop) : sayStepsProblem({ kind: "not_found", message: "" }, desktop)}</Note> : (
          <>
            <Note>{say.only(desktop)}</Note>
            {!online && <Note say tone="bad">{say.offline(desktop)}</Note>}
            {trouble}
            {!board && busy && <Note>{say.reading(desktop)}</Note>}
            {board && !board.on && <Note tone="care">{sayStepsProblem({ kind: "off", message: "" }, desktop)}</Note>}
            {board?.on && (
              <>
                {board.generated === null ? !board.refreshing && <Note>{say.never(desktop)}</Note>
                  : <Txt size={13.5} color={c.txm}>{`Made ${sayAge(board.generated, Date.now() / 1000)}. The project may have moved on since.`}</Txt>}
                {board.refreshing && <Note say>{say.looking(desktop)}</Note>}
                {board.steps.length > 0 && (
                  <Group>{board.steps.map((s, i) => (
                    <Line key={s.id} first={!i} disabled={shut} title={plain(s.title)} sub={plain(s.why)}
                      more={[EFFORT[s.effort], s.branch && `on ${plain(s.branch, 80)}`, plain(s.evidence, 160)].filter(Boolean).join(" · ")} onPress={() => show(s)} />
                  ))}</Group>
                )}
                {!board.steps.length && !board.left && board.generated !== null && <Note>{say.empty}</Note>}
                {board.left > 0 && <Note>{say.left(board.left)}</Note>}
              </>
            )}
            <View style={{ flexDirection: "row", paddingTop: 10 }}><Button label={busy ? `Asking ${desktop}…` : "Read again"} disabled={shut} onPress={read} /></View>
            {board?.on && <><Label>A new look</Label><Note>{say.again(desktop)}</Note><Note>{say.why(desktop)}</Note></>}
          </>
        )}
      </View>
      {/* Inside the page: iOS shows a second one only from the first. */}
      <Page open={!!start} title="Use this suggestion" on={`${project.name}, on ${desktop}`} onClose={back}>
        {start && (
          <View testID="next-review" style={{ gap: 6 }}>
            <Label>New chat in</Label>
            <Txt w="600" color={c.txb}>{`${desktop}, ${project.name}, ${start.checkout.branch ? `on ${start.checkout.branch}` : "on no branch"}`}</Txt>
            <Path>{start.checkout.path}</Path>
            <Note>{say.main}</Note>
            <Label>Its words</Label>
            <Note tone="care">{say.from}</Note>
            <Txt testID="next-words" selectable lead={1.45} color={c.txb} style={{ padding: 12, borderWidth: 1, borderColor: c.line, borderRadius: theme.radius.m, backgroundColor: c.panel3 }}>{start.words}</Txt>
            <Note>{say.startNote(desktop)}</Note>
            {said && <Note say tone="care">{said}</Note>}
            {!online && <Note say tone="bad">{say.offline(desktop)}</Note>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
              <Button label="Back" onPress={back} />
              <Button primary label={busy ? `Asking ${desktop}…` : "Put in New chat"} disabled={shut} onPress={() => use(start)} />
            </View>
          </View>
        )}
      </Page>
    </Page>
  );
}

function Line({ title, sub, more, first, disabled, onPress }: { title: string; sub?: string; more?: string; first?: boolean; disabled?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={[title, sub, more].filter(Boolean).join(". ")} disabled={disabled} onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: first ? 0 : 1, borderTopColor: c.line }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Txt w="500" color={disabled ? c.txd : c.txh}>{title}</Txt>
        {!!sub && <Txt size={13.5} lead={1.4} color={c.txm}>{sub}</Txt>}
        {!!more && <Txt size={13} lead={1.4} color={c.txd}>{more}</Txt>}
      </View>
      {!disabled && <Icon name="chevron-right" size={18} color={c.txd} />}
    </Tap>
  );
}
