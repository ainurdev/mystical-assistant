/* The Work tab of the open chat, drawn only while that desktop lets this phone do everything (flowHub.ts), and the line above
   the message box while a flow or review that was started from here has no known end, or this phone can't tell whether one was. */
import { useEffect, useReducer, useSyncExternalStore } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { FlowsDetail } from "../flows";
import { useStore, type PhoneControls } from "../controls";
import { useChatSession } from "../sessions";
import { Button, Txt, useLook, type ChatContext } from "../sidebar";
import type { Flows } from "./flowHub.ts";

export function FlowsTab({ at, flows, onOpenChat }: { at: ChatContext; flows: Flows; onOpenChat: (chat: { machine: string; id: string }) => void }) {
  const { c } = useLook(), { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id);
  useSyncExternalStore(flows.subscribe, flows.version);
  const name = at.machine?.name ?? "That desktop", gate = flows.gate(name, nodeId, open.session ? open.now.received ?? null : null);
  if (gate.state === "open" && at.machine) return <FlowsDetail client={flows.on(nodeId)} desk={flows.desk} machine={at.machine} chatId={id} onOpenChat={(chat) => onOpenChat({ machine: nodeId, id: chat })} />;
  return (
    <View style={{ padding: 16, gap: 12, alignItems: "flex-start" }}>
      <Txt testID="flows-closed" color={c.txm} accessibilityLiveRegion="polite">{gate.state === "open" ? `${name} isn't known here.` : gate.why}</Txt>
      {gate.state === "ask" && <Button label="Show it again" onPress={() => { flows.enter(nodeId); }} />}
    </View>
  );
}

/** Beside the message box. It asks nobody: looking is opening the chat, and only a person can say that they did. */
export function StartNote({ controls, nodeId, chatId }: { controls: PhoneControls; nodeId: string; chatId: string }) {
  const { c } = useLook(), { height } = useWindowDimensions(), [, again] = useReducer((n: number) => n + 1, 0);
  useStore(controls.starts);
  const s = controls.startOf(nodeId, chatId), until = s?.state === "wait" ? s.until : null;
  useEffect(() => { if (until === null) return; const t = setTimeout(again, Math.max(0, until - Date.now()) + 50); return () => clearTimeout(t); }, [until]);
  if (!s) return null;
  return (
    <View testID="start-note" style={{ paddingHorizontal: 8, paddingTop: 4, gap: 6, alignItems: "flex-start" }}>
      {/* It asks to look at the chat: in large text it would take the whole screen, so past a fifth of it these words scroll. */}
      <ScrollView persistentScrollbar style={{ flexGrow: 0, maxHeight: height / 5 }}>
        <Txt size={13} lead={1.35} color={c.warn} accessibilityLiveRegion="polite">
          {controls.startSaid(nodeId, chatId)}
        </Txt>
      </ScrollView>
      {s.state === "look" && <Button label="I looked. Let messages go" onPress={() => { controls.startSeen(nodeId, chatId); }} />}
    </View>
  );
}
