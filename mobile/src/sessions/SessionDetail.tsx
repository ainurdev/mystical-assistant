/* The right panel's Session tab: where this chat runs, and what this phone may do there. */
import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { loginName } from "../../../shared/profiles/index.ts";
import { shownBranch } from "../../../shared/node/index.ts";
import { placeWords, receivedWords, sayMode, type Snapshot } from "../../../shared/sessions/index.ts";
import { Group, Label, Txt, useLook } from "../sidebar";
import { useChatSession } from "./context";

const LEVEL = { run: "Run chats it starts itself", work: "Read all chats, use files, Git and terminals", admin: "Everything, settings too" } as const;
const ACCESS: Record<Snapshot["access"], string> = {
  unknown: "Not known yet", drive: "Read it, write in it, answer and stop it", read: "Read it only",
  mirror: "Read it only: a copy of another machine's chat", none: "Nothing",
  received: "Nothing but its name: it is a teammate's",
};
const LINK: Record<Snapshot["link"], string> = { opening: "Connecting", online: "Connected", retrying: "Reconnecting", offline: "Not connected", away: "Paused" };

const AGENTS: Record<string, string> = { claude: "Claude", codex: "Codex" };
const sayAgent = ({ agent, account }: { agent: string; account: string }) => (agent ? `${AGENTS[agent] ?? agent}. ${loginName(agent, account)}` : "Not named");

export function SessionDetail({ nodeId, chatId, machineName, above, children }: { nodeId: string; chatId: string; machineName?: string; /** What can be done to this chat, first. Under the same rule as `children`, and it scrolls along: at large text it is longer than the screen. It gets the chat's own row; a helper's chat has none of it, as it is in no list: main and its desktop look after it. */ above?: (chat: Snapshot["chat"]) => ReactNode; /** What other parts of the app offer for this chat. Not there for a teammate's, or one not known yet. */ children?: ReactNode }) {
  const { c } = useLook();
  const at = useChatSession(nodeId, chatId);
  if (!at.session) return null;
  const { now } = at, name = now.desktop?.info.name ?? machineName ?? "The desktop", place = placeWords(now.chat, nodeId, name, now.place?.state === "known"), branch = now.chat && shownBranch(now.chat);
  const rows: [string, string][] = [
    ["Runs on", now.received ? name : place.on], ["Connection", LINK[now.link]], ["Project", now.project?.replace(/^\//, "") || "Not known yet"],
    ...(branch ? [["Branch", branch] as [string, string]] : []),
    ...(now.chat && !now.received ? [[now.mode.now || !now.mode.id ? "Permission mode" : "Permission mode when last seen", `${sayMode(now.mode.id, name, now.mode).label}. ${sayMode(now.mode.id, name, now.mode).text}`] as [string, string]] : []),
    ...(now.access === "drive" && now.mode.key ? [["Agent", now.mode.who ? sayAgent(now.mode.who) : `This phone's access on ${name} doesn't show which agent or login this chat uses.`] as [string, string]] : []),
    ["This phone, in this chat", (now.access === "drive" && place.may) || ACCESS[now.access]], [`This phone, on ${name}`, now.desktop ? LEVEL[now.desktop.rights.level] : "Not known yet"],
    ...(now.madeHere ? [["Started", `On this phone. ${name} doesn't notify you about it, and doesn't carry it on after a restart.`] as [string, string]] : []),
  ];
  const ours = !now.received && ["drive", "read", "mirror"].includes(now.access);
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 28 }}>
      {above && ours && now.chat?.origin !== "helper" && <View style={{ paddingTop: 14 }}>{above(now.chat)}</View>}
      <Label>This session</Label>
      <Group>
        {rows.map(([k, v], i) => (
          <View key={k} accessible style={{ gap: 2, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
            <Txt size={13} color={c.txd}>{k}</Txt><Txt color={c.txh}>{v}</Txt>
          </View>
        ))}
      </Group>
      <Txt size={13} lead={1.45} color={c.txd} style={{ paddingTop: 10 }}>{now.received ? receivedWords(now.received, name) : place.works}</Txt>
      {children && ours && <View style={{ gap: 8, paddingTop: 14 }}>{children}</View>}
    </ScrollView>
  );
}
