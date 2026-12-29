/* The Butler tab of the right panel: #71's board. Making it an ordinary chat again isn't here: that is rare, and it is in the chat's Session tab
   beside this one (RoleRow in Agents.tsx), where a chat is made a Butler too. */
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Role } from "../../../shared/butlerSetup/index.ts";
import type { Butlers } from "../../../shared/butler/index.ts";
import { ButlerPanel, useButler, type ButlerPanelProps } from "../butler";

/** `may` and `onRole` were for the role's row under the board. App.tsx still passes them; they do nothing. */
export function ButlerTab({ may: _may, onRole: _onRole, ...board }: ButlerPanelProps & { may?: boolean; onRole?: (chat: { nodeId: string; chatId: string }, to: Role) => void }) {
  const { bottom } = useSafeAreaInsets(), notice = !!useButler(board.nodeId, board.chatId)?.now.notice;
  // The list ends clear of the phone's own bar by itself. A notice is under it, and has its button there.
  return <View style={{ flex: 1, paddingBottom: notice ? bottom : 0 }}><ButlerPanel {...board} /></View>;
}

/** For ButlerRole's `onChanged`, beside the lists: the open board reads itself again. */
export async function readBoard(butlers: Butlers, { nodeId, chatId }: { nodeId: string; chatId: string }): Promise<void> {
  const desk = await butlers.desk(nodeId, chatId);
  try { await desk.open(); } finally { butlers.release(desk); }
}
