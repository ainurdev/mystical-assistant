/* A critique of the page: what is known of one, and the review before any request for one. Opening
   this, coming back to it and waiting on it ask nothing: every request can start a run that uses tokens. */
import { ScrollView, View } from "react-native";
import {
  CRITIC, critiqueAge, critiqueChanged, critiqueConfirm, critiqueFacts, critiqueLine, critiqueOpen, critiqueTitle, CRITIQUE_NOTES, CRITIQUE_SENDING, kindFor, line, NO_LOOK, noCritique, sayBoardProblem, severityLine,
  type BoardDesk, type BoardProblem, type BoardView,
} from "../../../shared/designBoards/index.ts";
import { Button, Txt, useLook } from "../sidebar";
import { Fact, Note, Page } from "./parts";

export function CritiqueStep({ desk, v, desktop, problem, onProblem, onBack }: { desk: BoardDesk; v: BoardView; desktop: string; problem: BoardProblem | null; onProblem: (p: BoardProblem | null) => void; onBack: () => void }) {
  const { c, theme } = useLook(), r = v.critic, got = v.critique, said = problem && <Note say tone="bad">{sayBoardProblem(problem, desktop)}</Note>;
  if (r) {
    const changed = critiqueChanged(r), sending = v.busy === "send";
    const ask = async () => {
      onProblem(null);
      const a = await desk.confirmCritique(r);
      // A changed review is on screen by now and says itself what is different.
      if (!a.ok && !desk.get().critic?.changed.length) onProblem(a.problem);
    };
    return (
      <Page title={critiqueTitle[r.kind]} sub={line(r.page)} back="Back, ask nothing" onBack={onBack} foot={<><Button label="Cancel" disabled={sending} onPress={onBack} /><Button label={sending ? CRITIQUE_SENDING : critiqueConfirm[r.kind]} primary disabled={v.busy !== null} onPress={() => void ask()} /></>}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {said}
          {changed && <Note say tone="care">{changed}</Note>}
          {critiqueFacts(r).map(([name, value]) => <Fact key={name} name={name} value={value} />)}
          {CRITIQUE_NOTES.map((n) => <Note key={n} tone="care">{n}</Note>)}
        </ScrollView>
      </Page>
    );
  }
  const none = v.board && noCritique(v.board, v.page, v.now), kind = kindFor(got), age = critiqueAge(got, v.now), busy = v.busy !== null;
  const foot = got?.k === "unsure" ? <Button label="I read this, ask nothing" disabled={busy} onPress={() => { onProblem(null); desk.closeCritique(true); }} />
    : none || got?.k === "asking" ? undefined
      : <Button label={v.busy === "review" ? "Reading…" : critiqueOpen[kind]} disabled={busy} onPress={() => void desk.reviewCritique().then((a) => onProblem(a.ok ? null : a.problem))} />;
  return (
    <Page title="Critique" sub={line(v.page)} back="Back" onBack={onBack} foot={foot}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        {said}
        <Note say tone={got?.k === "unsure" || got?.k === "failed" ? "care" : "quiet"}>{critiqueLine(got, desktop)}</Note>
        {age && <Note tone="care">{age}</Note>}
        {got?.k === "done" && (
          <>
            <Note>{CRITIC}</Note>
            {!!got.verdict && <Txt size={16} w="600" lead={1.4} color={c.txb}>{got.verdict}</Txt>}
            {got.problems.map((p, i) => (
              <View key={i} accessible style={{ gap: 4, padding: 12, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m }}>
                <Txt size={13} color={c.txm}>{severityLine(p)}</Txt>
                {!!p.where && <Txt size={15} w="600" lead={1.35} color={c.txb}>{p.where}</Txt>}
                {!!p.fix && <Txt size={15} lead={1.4} color={c.tx}>{p.fix}</Txt>}
              </View>
            ))}
          </>
        )}
        {none ? <Note tone="care">{none}</Note> : <Note>{NO_LOOK}</Note>}
      </ScrollView>
    </Page>
  );
}
