import { Bot, ClipboardList, FilePen, Hand, ShieldHalf, ShieldOff, ShieldX, type LucideIcon } from "lucide-react";

/** One icon per permission mode (Composer's PERMS), so a mode reads at a
 *  glance where there is no room for its name: a Tab's badge, the composer's
 *  MODE chip. Before these, all six wore the one shield.
 *
 *  Plan writes a plan and runs nothing (a clipboard); Manual stops and asks
 *  (a raised hand); Don't Ask denies what isn't pre-approved (a shield that
 *  refuses); Accept Edits lets file edits through (a pen on a file); Auto has
 *  a classifier decide (a bot); Bypass drops every check (a shield switched
 *  off). A mode this list doesn't know (another agent's) keeps the shield. */
export const MODE_ICON: Record<string, LucideIcon> = {
  plan: ClipboardList,
  default: Hand,
  dontAsk: ShieldX,
  acceptEdits: FilePen,
  auto: Bot,
  bypassPermissions: ShieldOff,
};

export function ModeIcon({ mode, size = 12 }: { mode: string | null | undefined; size?: number | string }) {
  const I = (mode && MODE_ICON[mode]) || ShieldHalf;
  return <I size={size} aria-hidden />;
}
