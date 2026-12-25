/* One line above a chat. On a Butler's chat it says how its board stands and opens it. On a
   task's chat opened from a board it leads back there. On any other chat it draws nothing. */
import { View } from "react-native";
import { boardLine, type From } from "../../../shared/butler/index.ts";
import { Icon, Tap, Txt, useLook, type OpenChat } from "../sidebar";
import { TAP } from "./bits";
import { useButler, useButlers } from "./context";

export interface ButlerStripProps {
  nodeId: string;
  chatId: string;
  /** Opens the right panel on the Butler tab: () => nav.openDetail(BUTLER_TAB.key). */
  onOpenBoard: () => void;
  /** nav.openChat, for the way back from a task. */
  onOpenChat: (chat: OpenChat) => void;
  /** isButlerRow() of the chat's list row. False: nothing is asked. Left out or null: its board is asked for. */
  isButler?: boolean | null;
  /** butlerOf() of that row, so a task's chat leads back also when it wasn't opened from the board. */
  taskOf?: From | null;
}

export function ButlerStrip({ nodeId, chatId, onOpenBoard, onOpenChat, isButler, taskOf }: ButlerStripProps) {
  const mine = useButlers().openedFrom(nodeId, chatId), from = taskOf ?? mine;
  return from ? <Line icon="chevron-left" text={`Task #${from.seq}, back to its Butler`} hint="Opens the Butler's chat" onPress={() => onOpenChat({ machine: nodeId, id: from.chatId })} />
    : isButler === false ? null : <Board nodeId={nodeId} chatId={chatId} onPress={onOpenBoard} />;
}

function Board({ nodeId, chatId, onPress }: { nodeId: string; chatId: string; onPress: () => void }) {
  const at = useButler(nodeId, chatId), board = at?.now.board;
  if (!board) return null;
  const needs = board.tasks.some((t) => t.cards.length || t.live === "needs");
  return <Line icon="concierge-bell" hot={needs} text={boardLine(board)} hint="Opens the Butler's board" onPress={onPress} />;
}

function Line({ icon, text, hint, hot, onPress }: { icon: "chevron-left" | "concierge-bell"; text: string; hint: string; hot?: boolean; onPress: () => void }) {
  const { c } = useLook();
  return (
    <Tap label={text} hint={hint} onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: TAP, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.line, backgroundColor: c.panel2 }}>
      <Icon name={icon} size={18} color={hot ? c.ask : icon === "concierge-bell" ? c.butler : c.txm} />
      <View style={{ flex: 1 }}><Txt size={13.5} w="600" color={hot ? c.ask : c.txh}>{text}</Txt></View>
      {icon === "concierge-bell" && <Icon name="chevron-right" size={17} color={c.txd} />}
    </Tap>
  );
}
