/* The action under a background command's row. It sends nothing and asks no desktop: it opens the page. */
import { memo, useMemo } from "react";
import { View } from "react-native";
import type { RunEvent } from "../../../shared/node/index.ts";
import { manageLabel, nameOf, refOf, type CommandRef } from "../../../shared/backgroundControls/index.ts";
import { Tap, Txt, useLook } from "../sidebar";

export interface ManageBackgroundProps {
  nodeId: string;
  project: string | null;
  chatId: string;
  /** The row as #89 made it. Only its key, turn and outcome are looked at. */
  row: { readonly key: string; readonly turn: string; readonly outcome: string };
  /** The `background` event that row came from. */
  event: RunEvent;
  /** This phone may drive the chat: `snapshot.access === "drive"`. */
  may: boolean;
  onManage: (ref: CommandRef) => void;
}

/** Nothing once the command has ended or its turn is over. What still runs there, the page asks. */
export const ManageBackground = memo(function ManageBackground({ nodeId, project, chatId, row, event, may, onManage }: ManageBackgroundProps) {
  const { c, theme } = useLook(), { key, turn } = row;
  const ref = useMemo(() => (project === null ? null : refOf({ nodeId, project, chatId }, { key, turn }, event)), [nodeId, project, chatId, key, turn, event]);
  if (!may || !ref || row.outcome !== "running") return null;
  const e = event as { text?: unknown; command?: unknown };
  return (
    <View style={{ flexDirection: "row", marginTop: 6 }}>
      <Tap label={manageLabel(nameOf(e.text, e.command))} hint="Shows what it does by itself, and lets you stop it" onPress={() => onManage(ref)}
        style={{ minHeight: 48, flexShrink: 1, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: c.line2, borderRadius: theme.radius.m, backgroundColor: c.panel }}>
        <Txt size={14} w="600" color={c.txb}>Stop or change…</Txt>
      </Tap>
    </View>
  );
});
