/**
 * Which agent, and which of its logins, runs a chat, and whether a profile would change that.
 *
 * That is no setting. bridge/profiles.py `bind` at 89bc66d1, with Experimental on there, takes such
 * a pick at once: the whole history goes to the other agent with the next prompt, and nobody is
 * asked. No profile means Claude, so "None" does it too in a chat on another agent. With
 * Experimental off it refuses a chat that ran, one from VS Code or a terminal included, but moves
 * one that hasn't. So such a pick never leaves from here, whatever the chat has behind it: it
 * belongs to a review (shared/profiles' AgentPage), which shows what goes where first. Claude's
 * logins share their sessions, so another of those stays a plain pick.
 *
 * What the screen remembers is no evidence: the desktop's list may be the saved one of its last
 * run. Right before a write its history is read, which comes straight from the store, and it has
 * to agree with the profiles. Anything missing or at odds is "unknown", and then nothing is sent.
 *
 * shortcut: the desktop takes no "only if it is still so", so somebody who moves the chat between
 * that read and the write isn't noticed before. The answer then shows another agent, and asks.
 */
import type { Chat, Profile } from "../../../shared/node/index.ts";

export interface Who { agent: string; /** Always "" for Claude: there it makes no difference. */ account: string; profile: string | null }
export type AgentChange = "same" | "other" | "unknown";

/** Null: it isn't said, or the chat and its profile say different things. */
export function whoRuns(row: Pick<Chat, "agent" | "account" | "profile_id"> | null | undefined, profiles: readonly Profile[] | null | undefined): Who | null {
  if (!row?.agent || row.profile_id === undefined || !profiles) return null;
  const claude = row.agent === "claude", own = row.profile_id ? profiles.find((p) => p.id === row.profile_id) : null;
  if (own === undefined || (own?.agent ?? "claude") !== row.agent) return null;
  if (!claude && (typeof row.account !== "string" || own?.account !== row.account)) return null;
  return { agent: row.agent, account: claude ? "" : row.account!, profile: row.profile_id || null };
}
/** `to` null: no profile, so Claude. */
export function agentChange(is: Who | null, to: Pick<Profile, "agent" | "account"> | null): AgentChange {
  const agent = to ? to.agent : "claude";
  if (!is || !agent || (agent !== "claude" && typeof to?.account !== "string")) return "unknown";
  return agent === is.agent && (agent === "claude" || to?.account === is.account) ? "same" : "other";
}
export const sameRunner = (a: Who | null, b: Who | null): boolean => !!a && !!b && a.agent === b.agent && a.account === b.account;

export const OTHER_AGENT = "That would move this chat to another agent or login. It goes through Change agent, which shows first what moves along.";
export const NO_AGENT = "It isn't certain which agent and login run this chat now, so its profile can't be changed from here.";
