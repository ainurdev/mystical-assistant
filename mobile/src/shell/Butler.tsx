/* The Butler tab of the right panel: #71's board, and under it the way back to an ordinary chat. */
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Role } from "../../../shared/butlerSetup/index.ts";
import type { Butlers } from "../../../shared/butler/index.ts";
import { ButlerPanel, useButler, type ButlerPanelProps } from "../butler";
import { ButlerRoleRow } from "../butlerSetup";
import { useLook } from "../sidebar";

export function ButlerTab({ onRole, may, ...board }: ButlerPanelProps & { /** This phone has full access there, by all the app heard. */ may: boolean; onRole: (chat: { nodeId: string; chatId: string }, to: Role) => void }) {
  const { c } = useLook(), { bottom } = useSafeAreaInsets(), { nodeId, chatId } = board, now = useButler(nodeId, chatId)?.now;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}><ButlerPanel {...board} /></View>
      {may && now?.board && now.desktop?.rights.level === "admin" && now.access.why === null && (
        <View style={{ borderTopWidth: 1, borderTopColor: c.line, paddingBottom: bottom }}>
          <ButlerRoleRow first isButler={!now.board.butler.former} onPress={(to) => onRole({ nodeId, chatId }, to)} />
        </View>
      )}
    </View>
  );
}

/** For ButlerRole's `onChanged`, beside the lists: the open board reads itself again. */
export async function readBoard(butlers: Butlers, { nodeId, chatId }: { nodeId: string; chatId: string }): Promise<void> {
  const desk = await butlers.desk(nodeId, chatId);
  try { await desk.open(); } finally { butlers.release(desk); }
}
