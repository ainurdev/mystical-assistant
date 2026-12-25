/**
 * Which agent, and which of its logins, runs a chat, and whether a profile would change that.
 *
 * That is no setting. bridge/profiles.py `bind` at 89bc66d1, with Experimental on there, takes such
 * a pick at once: the whole history goes to the other agent with the next prompt, and nobody is
 * asked. No profile means Claude, so "None" does it too in a chat on another agent. With
 * Experimental off it refuses a chat that ran, one from VS Code or a terminal included, but moves
 * one that hasn't. So such a pick never leaves from here, whatever the chat has behind it: it
 * belongs to a review (shared/profiles' AgentPage), which shows what goes where first.
 *
 * Another login of Claude is "login": the session goes on there, so that review doesn't know it
 * and the desktop takes it without a word. All the same the chat's next turns are read, and paid
 * for, by another account. So it needs a yes that named both logins. The desktop tells them apart
 * by slot only: "" and "1" are both its own ~/.claude (accounts.DEFAULT_SLOT), and that is also what
 * a chat without a profile runs on. Whose account sits in a slot no route here says.
 *
 * What the screen remembers is no evidence: the desktop's list may be the saved one of its last
 * run. Right before a write its history is read, which comes straight from the store, and it has
 * to agree with the profiles. Anything missing or at odds is "unknown", and then nothing is sent.
 *
 * shortcut: the desktop takes no "only if it is still so", so somebody who moves the chat between
 * that read and the write isn't noticed before. The answer then shows another agent, and asks.
 */
import type { Chat, Profile } from "../../../shared/node/index.ts";

export interface Who { agent: string; /** For Claude the slot, "1" for the desktop's default. */ account: string; profile: string | null }
/** "login": another login of Claude. */
export type AgentChange = "same" | "login" | "other" | "unknown";
/** What a warning about another login named. */
export interface Logins { from: string; to: string }

/** Null: not a login as that agent has them. */
export function loginOf(agent: string | undefined, account: unknown): string | null {
  if (!agent || typeof account !== "string") return null;
  return agent !== "claude" ? account : account === "" ? "1" : /^[1-9]\d{0,2}$/.test(account) ? account : null;
}
/** Never the id another agent's login goes by there. */
export const sayLogin = (w: Pick<Who, "agent" | "account">): string => (w.agent === "claude" ? (w.account === "1" ? "the default login" : `login ${w.account}`) : w.account ? "a login of its own" : "the default login");

/** Null: it isn't said, or the chat and its profile say different things. */
export function whoRuns(row: Pick<Chat, "agent" | "account" | "profile_id"> | null | undefined, profiles: readonly Profile[] | null | undefined): Who | null {
  if (!row?.agent || row.profile_id === undefined || !profiles) return null;
  const own = row.profile_id ? profiles.find((p) => p.id === row.profile_id) : null, account = loginOf(row.agent, row.account);
  if (own === undefined || account === null || (own?.agent ?? "claude") !== row.agent || loginOf(row.agent, own?.account ?? "") !== account) return null;
  return { agent: row.agent, account, profile: row.profile_id || null };
}
/** Where a profile puts a chat. `to` null: no profile, so Claude's default login. */
export function goesTo(to: Pick<Profile, "id" | "agent" | "account"> | null): Who | null {
  const agent = to ? to.agent : "claude", account = loginOf(agent, to ? to.account : "");
  return account === null ? null : { agent, account, profile: to?.id ?? null };
}
export function agentChange(is: Who | null, to: Pick<Profile, "id" | "agent" | "account"> | null): AgentChange {
  const then = goesTo(to);
  if (!is || !then) return "unknown";
  return sameRunner(is, then) ? "same" : is.agent === "claude" && then.agent === "claude" ? "login" : "other";
}
export const sameRunner = (a: Who | null, b: Who | null): boolean => !!a && !!b && a.agent === b.agent && a.account === b.account;

export const OTHER_AGENT = "That would move this chat to another agent or login. It goes through Change agent, which shows first what moves along.";
export const NO_AGENT = "It isn't certain which agent and login run this chat now, so its profile can't be changed from here.";
export const OTHER_LOGIN = "That would put this chat on another Claude login. Choose it under Profile, which names both logins first.";
