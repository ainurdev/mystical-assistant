/* Which command fits a few words. One page with its own steps: write, read what goes, see the answer.
   Nothing is asked while somebody types, and the answer is only words: nothing here can use it. The
   message box isn't read or touched. What was written goes with the page. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { createSuggester, saySuggestProblem, SUGGEST_MAX, suggestReview, type Board, type FlowsClient } from "../../../shared/flows/index.ts";
import { Button, type Machine } from "../sidebar";
import { Buttons, Fact, Field, machineWords, Note, Page } from "./parts";

export function SuggestPage({ client, board, machine, first, onBack }: { client: FlowsClient; board: Board; machine: Machine; first: boolean; onBack: () => void }) {
  const [s] = useState(() => createSuggester(client)), now = useSyncExternalStore(s.subscribe, s.now), desktop = machine.name;
  useEffect(() => { s.see(board); }, [s, board]);
  useEffect(() => () => s.drop(), [s]);
  const page = { step: `suggest ${now.at}`, where: `${machineWords(machine)}, ${board.chat.title ?? "this chat"}`, first: first && now.at === "write", onBack: () => { if (!s.back()) onBack(); } };
  const can = suggestReview(board, now.text), again = <Button grow label="Change the words" onPress={() => { s.back(); }} />;
  switch (now.at) {
    case "write": return (
      <Page {...page} title="Ask for a command" foot={<Button grow primary label="Look before you ask" disabled={!can.ok} onPress={() => s.look(board)} />}>
        <Field tall label="What do you want to do, in a few words?" value={now.text} maxLength={SUGGEST_MAX} onChange={s.write} wrong={now.why ?? (now.text.trim() && !can.ok ? can.why : null)} />
        <Note>{`${desktop} can say which /command fits. Nothing is sent while you type, and your message in the chat stays as it is.`}</Note>
      </Page>
    );
    case "look": return (
      <Page {...page} title="Send these words?" foot={<Buttons><Button grow primary label={`Ask ${desktop}`} onPress={s.ask} />{again}</Buttons>}>
        <Fact label="The words, as they go" value={now.review.text} />
        <Fact label="To" value={machineWords(machine)} />
        <Fact label="With them" value={`The project's name there, ${now.review.project}, to see which commands it has.`} />
        <Fact label="What for" value="Its fixed rules look for a command that fits. No model reads the words, and no agent starts." />
        <Note>Your message, its files and what was said in this chat don't go along. So the desktop's own box, which knows the chat, may suggest something else.</Note>
      </Page>
    );
    case "asking": return <Page {...page} title="Asked"><Note say>{`Waiting for ${desktop} to answer. If you go back, its answer isn't shown.`}</Note></Page>;
    case "failed": return (
      <Page {...page} title="No suggestion came" foot={<Buttons><Button grow label="Look before you ask again" onPress={() => s.look(board)} />{again}</Buttons>}>
        <Note say tone="bad">{saySuggestProblem(now.problem, desktop)}</Note>
      </Page>
    );
    case "answer": return (
      <Page {...page} title={now.got ? "A command that may fit" : "No command to suggest"} foot={again}>
        <Fact label="For" value={now.review.text} />
        {now.got ? <>
          <Fact mono label="Command" value={now.got.command} />
          <Fact label="Why" value={now.got.why} />
          <Fact label="What it is" value={now.got.about} />
          <Fact label="Others" value={now.got.others.map((x) => (x.why ? `${x.command}: ${x.why}` : x.command)).join("\n")} />
          <Note>Only a suggestion. Nothing was started, and nothing was put in your message. To use it, write it there yourself.</Note>
        </> : <Note say>{`${desktop} found none for these words. It doesn't say why: no rule may fit, or the commands aren't installed there.`}</Note>}
      </Page>
    );
  }
}
