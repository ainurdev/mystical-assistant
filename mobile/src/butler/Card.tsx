/* A task's request, read whole from its own turn: the very card its chat shows, with the same rules
   (sessions/Cards.tsx, shared/cardDetails), in a screen of its own. The desk gives it a new key each
   time it is shown, so its buttons start over.

   Only Allow once and Deny. The wider scopes belong to the chat, where the turn is on screen. */
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import type { Draft, OpenCard } from "../../../shared/butler/index.ts";
import { LiveCard } from "../sessions";
import { Txt, useLook } from "../sidebar";
import { Plain } from "../themeEffects/stage";
import { usePanel } from "./bits";

export function Card({ card }: { card: OpenCard }) {
  const { c } = useLook(), { desk, now, name } = usePanel();
  const holder = useMemo(() => ({
    answerPermission: (key: string, choice: "allow" | "deny", _scope?: "turn" | "chat", words?: string) => desk.answerPermission(key, choice, words),
    answerQuestion: desk.answerQuestion,
  }), [desk]);
  // The desk keeps what is typed, so that this same request, read again after an answer that didn't get through, has it still.
  const [draft, setDraft] = useState<Draft>(() => desk.draftOf(card.key) ?? { say: "", picks: [] });
  const put = useCallback((d: Draft) => { setDraft(d); desk.keepDraft(card.key, d); }, [desk, card.key]);
  const words = useMemo(() => ({ text: draft.say, set: (say: string) => put({ say, picks: [] }) }), [draft.say, put]);
  const keep = useCallback((picks: Draft["picks"]) => put({ say: "", picks }), [put]);
  return (
    <View style={{ flex: 1, gap: 8, paddingTop: 10 }}>
      <Plain why="card" />
      <Txt size={13} w="700" color={c.ask} lines={2} style={{ paddingHorizontal: 14 }}>{`#${card.task.seq} ${card.task.title}`}</Txt>
      <LiveCard view={card} session={holder} now={{ nodeId: now.nodeId, link: now.link, busy: now.busy ?? !now.access.answer }} desktop={name} count={1} folded={false} words={words} kept={{ picks: draft.picks, keep }} tall once />
    </View>
  );
}
