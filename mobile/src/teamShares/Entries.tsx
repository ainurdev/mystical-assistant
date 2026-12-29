/* The two ways in, for the shell to place. Neither asks the desktop for anything. */
import { mayReview, sayEntry, type TeamShares } from "../../../shared/teamShares/index.ts";
import { Group } from "../sidebar";
import { Row, useRoom } from "./parts";

export function TeamSharesRow({ shares, nodeId, desktop, first, onPress }: { shares: TeamShares; nodeId: string; desktop: string; first?: boolean; onPress: () => void }) {
  return <Row first={first} label={`Team shares on ${desktop}`} sub={sayEntry(useRoom(shares, nodeId), desktop)} onPress={onPress} />;
}

/** In a chat's own panel. Nothing for a teammate's chat, or a copy of another machine's. */
export function ReviewShareRow({ chat, onPress }: { chat: { origin?: string | null; mirror?: unknown } | null | undefined; onPress: () => void }) {
  return chat && mayReview(chat) ? <Group><Row first label="What sharing would include" sub="Looks only. Nothing is sent from this phone." onPress={onPress} /></Group> : null;
}
