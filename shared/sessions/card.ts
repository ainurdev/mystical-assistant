/** What a permission card asks, in full: the words above the buttons. */
import { onPlace, placeNote, UNKNOWN_PLACE, type Card, type Place } from "../node/index.ts";

export interface Asking {
  title: string;
  /** All of what would be done, as far as the desktop sent it. */
  body: string;
  /** Set in the mono face: a command or its input. A plan is prose. */
  mono: boolean;
  cwd?: string;
  /** What is known of the machine it is for, when that isn't the desktop itself. */
  where?: string;
  /** The agent's own reason. */
  why?: string;
  /** Read before an Allow: what is shown isn't all of it. */
  warn?: string;
}
const MOST = 20_000;

/** `desktop`: the one this phone talks to, where the card can be read. `place`: where the turn that asks runs. */
export function asking(card: Card, desktop: string, place: Place = UNKNOWN_PLACE): Asking {
  const input = card.input ?? {}, tool = card.tool_name || "a tool";
  const short = card.detail || card.summary || "";
  const command = typeof input.command === "string" ? input.command : "";
  const plan = card.tool_name === "ExitPlanMode" && typeof input.plan === "string" ? input.plan : "";
  const more = { ...(card.cmd?.cwd ? { cwd: card.cmd.cwd } : {}), ...(card.cmd?.reason ? { why: card.cmd.reason } : {}) };
  const warns: string[] = [], on = onPlace(place, desktop), where = placeNote(place, desktop);
  let body: string;
  if (plan) body = plan;
  // A masked command has a value hidden on purpose, so the raw input isn't shown beside it.
  else if (card.cmd?.masked) { body = short; warns.push("Hidden values are left out."); }
  else if (command) body = command;
  else {
    const rest = Object.keys(input).length ? JSON.stringify(input, null, 2) : "";
    body = [short, rest === short ? "" : rest].filter(Boolean).join("\n");
  }
  if (card.cmd && !card.cmd.complete) warns.push(`This isn't the whole command. Read it on ${desktop} before you allow it.`);
  if (card.unclear) warns.push("The agent didn't say exactly what this does.");
  if (body.length > MOST) { body = body.slice(0, MOST); warns.push(`This is cut here. Read the rest on ${desktop} before you allow it.`); }
  return {
    title: plan ? "Go ahead with this plan?" : card.cmd || command ? `Run this command${on}?` : `Allow ${tool}${on}?`,
    body: body || "The desktop sent no details.", mono: !plan, ...more, ...(where ? { where } : {}), ...(warns.length ? { warn: warns.join(" ") } : {}),
  };
}
