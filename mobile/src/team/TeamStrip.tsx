/* One line for above a chat's message box: an agent that waits for an answer, messages on hold, or
   who is at work. It opens the Agents tab. It reads nothing by itself. */
import { View } from "react-native";
import { teamLine, type Board } from "../../../shared/team/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";

export interface TeamStripProps { /** The last one read, or null. */ board: Board | null; onOpen: () => void }

export function TeamStrip({ board, onOpen }: TeamStripProps) {
  const { c } = useLook(), line = board && teamLine(board);
  return !line ? null : (
    <Tap label={line.text} hint="Opens the Agents tab" onPress={onOpen} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.line }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: line.tone === "care" ? c.ask : c.ok }} />
      <Txt size={14} lines={2} color={line.tone === "care" ? c.txh : c.txm} style={{ flex: 1 }}>{line.text}</Txt>
      <Icon name="chevron-right" size={16} />
    </Tap>
  );
}
