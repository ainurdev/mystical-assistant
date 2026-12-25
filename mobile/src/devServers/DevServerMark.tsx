/* One line for a chat whose agent used Run: when, and the way to the panel. A ring in the resting
   grey, never the green of something that runs: this is a record, not a status. */
import { View } from "react-native";
import { lastAsked, sayAskedShort, type RowLike } from "../../../shared/devServers/index.ts";
import { Icon, Tap, Txt, useLook } from "../sidebar";

/** Nothing for a chat that never used it. `now`: epoch seconds. */
export function DevServerMark({ rows, now, onPress }: { rows: readonly RowLike[]; now: number; onPress: () => void }) {
  const { c } = useLook(), asked = lastAsked(rows);
  if (!asked) return null;
  const line = sayAskedShort(asked, now);
  return (
    <Tap label={`${line}. Last seen in this chat, not live.`} hint="Opens the project's dev servers" onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 6 }}>
      <View style={{ width: 9, height: 9, borderRadius: 5, borderWidth: 1.5, borderColor: c.txl }} />
      <View style={{ flex: 1, gap: 1 }}><Txt size={14} color={c.txh}>{line}</Txt><Txt size={12.5} color={c.txd}>Last seen, not live</Txt></View>
      <Icon name="chevron-right" size={18} />
    </Tap>
  );
}
