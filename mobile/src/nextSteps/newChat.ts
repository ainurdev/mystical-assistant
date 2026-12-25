/* Whether a suggestion's words may go into the New chat sheet now. The sheet holds one draft for all desktops,
   and it is the person's: words in it are never replaced or added to. */
import type { Level } from "../../../shared/node/index.ts";
import type { StartReview } from "../../../shared/nextSteps/index.ts";

export interface Lists {
  machines: readonly { id: string; name: string; state: string; canStart?: boolean }[];
  projects: readonly { machine: string; id: string }[];
}

/** Why not, or null. `kept`: what the sheet holds. */
export function blocked({ board }: StartReview, lists: Lists, level: Level | null, kept: { text?: string; sending?: boolean }): string | null {
  const m = lists.machines.find((x) => x.id === board.nodeId);
  if (!m || m.state !== "online" || m.canStart === false || level !== "admin") return `${m?.name ?? "That desktop"} can't start a chat from this phone now.`;
  if (!lists.projects.some((p) => p.machine === m.id && p.id === board.project)) return `New chat doesn't list this project on ${m.name}. Start it there.`;
  if (kept.sending) return "A new chat is being started. Wait until it is done.";
  if (kept.text?.trim()) return "New chat still holds words you wrote. Start or clear them first. They were left as they are.";
  return null;
}
