/* The Agents tab of the open chat (#82). Drawn only while it is looked at, so it reads nothing out of sight, and
   not at all once this phone's say there ended. A press on an agent leads to that agent's own chat and its cards. */
import type { Ask, Desk, TeamClient } from "../../../shared/team/index.ts";
import type { Desktops } from "../data/desktops";
import { useChatSession } from "../sessions";
import type { ChatContext } from "../sidebar";
import { TeamDetail } from "../team";
import { accessAt } from "./latest";
import { teamPlace } from "./team";
import { Closed } from "./WorkTabs";

export function TeamTab({ on, at, desktops, client, desk, begin, onBegun, onOpenChat }: { on: boolean; at: ChatContext; desktops: Desktops; client: TeamClient; desk: Desk; begin?: Ask | null; onBegun?: () => void; onOpenChat: (chatId: string) => void }) {
  const { machine: nodeId, id } = at.ref, open = useChatSession(nodeId, id);
  if (!on) return null;
  const place = teamPlace(at.machine?.name ?? "That desktop", accessAt(desktops, nodeId), open.session ? open.now : null);
  if (!place.ok || !at.machine) return <Closed>{place.ok ? "" : place.say}</Closed>;
  return <TeamDetail client={client} desk={desk} machine={at.machine} chatId={id} begin={begin} onBegun={onBegun} onOpenChat={onOpenChat} />;
}
