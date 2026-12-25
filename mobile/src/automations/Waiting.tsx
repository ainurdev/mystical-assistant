/* Chats on this desktop that stopped to wait for something. Only a wait for another chat can be
   ended from outside; the rest is here to be seen. Going on is off when the chat that waits isn't
   known to work in the main checkout. Ending the wait never is. */
import { useEffect } from "react";
import { View } from "react-native";
import { agoOrIn, heldWords, type Ask, type AutomationsClient, type Wait } from "../../../shared/automations/index.ts";
import { Button, Group } from "../sidebar";
import { Buttons, Note, Row, Trouble, useRead } from "./parts";

const WHY: Record<Wait["kind"], string> = { chat: "Waits for another chat", checks: "Waits for its checks", helpers: "Waits for its helpers", other: "Waits" };

export function Waiting({ client, desktop, seen, onAsk, onOpenChat }: { client: AutomationsClient; desktop: string; /** Changes when something sent has ended. */ seen: string; onAsk: (a: Ask) => void; onOpenChat?: (id: string) => void }) {
  const got = useRead<Wait[]>(() => client.waits()), { reload } = got;
  useEffect(() => { if (seen) reload(); }, [seen, reload]);
  if (!got.value) return got.problem ? <Trouble problem={got.problem} desktop={desktop} onRetry={reload} /> : <Note>{`Asking ${desktop}…`}</Note>;
  const now = Date.now() / 1000;
  return (
    <View style={{ gap: 12 }}>
      {got.problem && <Trouble problem={got.problem} desktop={desktop} onRetry={reload} />}
      {got.value.map((w) => (
        <Group key={w.chatId}>
          <Row first title={w.title ?? "A chat without a title"} onPress={onOpenChat && (() => onOpenChat(w.chatId))}
            sub={[w.project, `${WHY[w.kind]}${w.since ? `, since ${agoOrIn(w.since, now)}` : ""}`, w.kind === "chat" && w.label, w.then && `Then: ${w.then}`].filter(Boolean).join("\n")} />
          {w.kind === "chat" && <View style={{ padding: 12, paddingTop: 0, gap: 12 }}>{!!w.held && <Note tone="care">{`${w.held} ${heldWords(desktop)}`}</Note>}<Buttons><Button grow label="Go on now" disabled={!!w.held} onPress={() => onAsk({ do: "wake", wait: w })} /><Button grow label="End the wait" onPress={() => onAsk({ do: "unwait", wait: w })} /></Buttons></View>}
        </Group>
      ))}
      {!got.value.length && <Note>{`No chat on ${desktop} waits for another one, or for checks.`}</Note>}
      <Note>{`A chat that waits for a time, a pull request, a build or a port isn't in this list: ${desktop} doesn't tell a phone about those yet.`}</Note>
      <Button label="Look again" disabled={got.loading} onPress={reload} />
    </View>
  );
}
