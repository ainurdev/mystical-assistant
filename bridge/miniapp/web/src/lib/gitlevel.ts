/** Whether the agent may commit or push (bridge/gitlevel.py): the level in force for a chat,
 *  and what the session popover's GIT row says about it. Pure, for the row and its check.
 *
 *  OFF refuses, ASK puts an Allow/Deny card up first, COMMIT lets commits through and asks
 *  for a push, PUSH lets both through. The chat's pick wins, then its project's, then this
 *  machine's, then ASK. You, by hand, are never held. */

export type GitLevel = "off" | "ask" | "commit" | "push";
export type GitScope = "chat" | "project" | "machine";

export interface GitLevelState {
  level: GitLevel;
  source: GitScope | "default";
  levels: GitLevel[];
  default: GitLevel;
  machine: GitLevel | null;
  project: GitLevel | null;
  chat: GitLevel | null;
  project_key: string | null;
  /** The machine these levels are on, for another machine's chat listed here (its levels are its own). */
  on_machine?: string;
}

export const GIT_LEVELS: { id: GitLevel; label: string; tip: string }[] = [
  { id: "off", label: "Off", tip: "The agent doesn't commit or push" },
  { id: "ask", label: "Ask", tip: "A commit or push asks you first, with a card" },
  { id: "commit", label: "Commit", tip: "Commits go through; a push asks you first" },
  { id: "push", label: "Push", tip: "Commits and pushes go through" },
];

const NAME: Record<GitLevel, string> = { off: "Off", ask: "Ask", commit: "Commit", push: "Push" };

/** The line under the row: where the level in force comes from, and what the next scope up says. */
export function gitLevelSays(s: GitLevelState): string {
  const up = s.project ? `project ${NAME[s.project]}` : s.machine ? `machine ${NAME[s.machine]}` : `default ${NAME[s.default]}`;
  if (s.source === "chat") return `this chat only · else ${up}`;
  if (s.source === "project") return `this project's · ${s.machine ? `machine ${NAME[s.machine]}` : `default ${NAME[s.default]}`} elsewhere`;
  if (s.source === "machine") return "this machine's · set a project or chat to differ";
  return "the default · set a project or chat to differ";
}
