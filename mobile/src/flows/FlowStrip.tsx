/* One line for above a chat's message box: what its flow, review or goal is at, when there is
   something to know. It opens the Work tab. It reads nothing by itself. */
import { View } from "react-native";
import { councilWords, flowLine, goalWords, type Board } from "../../../shared/flows/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";

export interface FlowStripProps { /** The last one read, or null. */ board: Board | null; onOpen: () => void }

export function FlowStrip({ board: b, onOpen }: FlowStripProps) {
  const { c } = useLook();
  if (!b) return null;
  const f = b.flow.ok ? b.flow.value.flow : null, set = b.flow.ok ? b.flow.value.set : null, r = b.council.ok ? b.council.value : null, g = b.chat.goal;
  const needs = set?.status === "approve" ? `Its parts wait for your yes on ${b.desktop}` : r?.status === "stopped" ? `Review: ${councilWords(r)}` : g?.state === "blocked" ? `Goal: ${goalWords(g)}` : b.offer.ok && b.offer.value ? "The agent offers a review" : null;
  const line = needs ?? (r && ["reviewing", "fixing"].includes(r.status) ? councilWords(r) : f && !f.end ? flowLine(f, b.busy) : g?.state === "active" ? `Goal: ${goalWords(g)}` : null);
  return !line ? null : (
    <Tap label={line} hint="Opens the Work tab" onPress={onOpen} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: needs ? c.ask : c.ok }} />
      <Txt size={14} lines={2} color={needs ? c.txh : c.txm} style={{ flex: 1 }}>{line}</Txt>
      <Icon name="chevron-right" size={16} />
    </Tap>
  );
}
