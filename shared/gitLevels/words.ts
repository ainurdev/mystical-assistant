/** What the Git level pages say. Pure. The four levels are worded as in shared/settings (#79), which contract/gitLevels compares. */
import type { GitFrom, GitKnown, GitLevelProblem, GitTarget } from "./client.ts";
import type { GitLevel } from "./wire.ts";

export const LEVEL_WORDS: Record<GitLevel, { label: string; sub: string }> = {
  off: { label: "Never", sub: "Agents can't commit or push" },
  ask: { label: "Ask each time", sub: "A card asks you before each commit and each push" },
  commit: { label: "Commit freely, ask to push", sub: "Commits go through. Only a push asks" },
  push: { label: "Commit and push freely", sub: "Neither asks" },
};
export const FROM_WORDS: Record<GitFrom, string> = { chat: "set for this chat", project: "set for its project", machine: "set for the whole desktop", default: "Mystical's own, as nobody picked one" };

/** Why a level is unknown (the first four), or why it is only shown here. */
export const WHY = {
  copy: "This is a copy of a chat on another machine. Its level is that machine's, and this desktop doesn't tell a phone what it is. Look at it and change it on that machine, or in this chat on the desktop.",
  teammate: "This is a teammate's chat. Nobody can start a turn in it here, so no level of yours holds for it.",
  unplaced: "This desktop doesn't say plainly whose chat this is or where it runs, so its level isn't shown. Look at it on the desktop.",
  remoteProject: "This project is on another machine. Its level is that machine's. Look at it and change it there.",
  chat: "This phone can't change it. If a chat is a Butler, a change also replaces the levels set for its tasks, or takes them away, and the desktop only looks at that after saving. So nobody can promise this phone that a change stays in this chat. Change it on the desktop, beside the message field.",
  butler: "This phone can't change it. This chat is a Butler: a change of its level also replaces the level set for each of its tasks, and taking it away takes theirs away. Look at its tasks first, then change it on the desktop, beside the message field.",
  task: "This phone can't change it. This chat is a Butler's task, and a later change of that Butler's level replaces this one. Change it on the desktop, beside the message field.",
  elsewhere: "This phone can't change it. This chat's turns run on another machine. A level set here goes there with the next turn, maybe days later, and if the chat is a Butler there by then, it replaces the levels set for its tasks. See what it is on that machine first, then change it on the desktop, beside the message field.",
  device: "This phone can't change it. Another of your devices started this chat, and can set its level again with each message. Change it on that device.",
  project: "This phone can't change it. On this desktop chats follow a project's level, and one with a level of its own keeps it. But a chat whose turns run on another machine takes the level there, maybe days later, and if it is a Butler there, that replaces the levels set for its tasks. This phone can't see every such chat: old and archived ones aren't listed. Look first which of its chats run on other machines and what they are there, then change it on the desktop, beside the message field of one of its chats.",
  /** For a change that was asked for all the same. */
  never: "This phone only shows Git levels of chats and projects. Nothing was sent. Change it on the desktop, beside the message field.",
} as const;

export const NOT_A_LOCK = [
  "Claude and Codex are checked before each command. Any other agent is held by Never only, and only through Git's own hooks: a command that skips those gets through.",
  "It isn't a lock. An agent runs with your own access on that desktop, and one that sets out to can get around it.",
  "It holds agents only. Your own commits and pushes, there or from this phone, never ask.",
  "A chat's permission mode doesn't lift it: one that never asks still stops here. A card is answered in the chat, and this page answers none.",
] as const;
export const NOTHING_PICKED = "A desktop whose saved levels are damaged says the same.";

export const levelWords = (l: GitLevel): string => LEVEL_WORDS[l].label;
export const exactDesktop = (a: { desktop: string; nodeId: string }): string => `${a.desktop} (${a.nodeId.slice(0, 6)})`;
export const exactTarget = (t: GitTarget): string => (t.scope === "chat" ? `id …${t.chatId.slice(-6)}` : t.key);
export const agentWords = (a: string | null): string => (a === null ? "This chat's agent" : ({ claude: "Claude", codex: "Codex", gemini: "Gemini CLI", kimi: "Kimi Code" } as Record<string, string>)[a] ?? a.slice(0, 40));
const checked = (a: string | null): boolean => a === "claude" || a === "codex";
/** What a level can't do for this chat's agent, or null. */
export const gapWords = (s: Pick<GitKnown, "target" | "agent">, l: GitLevel): string | null => (l === "push" ? null
  : l === "off" ? (s.target.scope === "project" ? "Chats on other agents than Claude and Codex are held by Git's own hooks only. A command that skips those gets through, also on Never."
    : checked(s.agent) ? null : `${agentWords(s.agent)} is held by Git's own hooks only. A command that skips those gets through, also on Never.`)
  : s.target.scope === "project" ? "Chats on other agents than Claude and Codex aren't asked. They may commit and push without a card, unless this is Never."
    : checked(s.agent) ? null : `${agentWords(s.agent)} isn't checked before each command. It may commit and push without a card, unless this is Never.`);

export const triesAgain = (p: GitLevelProblem): boolean => p.kind === "unreachable" || p.kind === "desktop" || p.kind === "changed" || p.kind === "conflict" || (p.kind === "refused" && p.why !== "unpaired");
export function problemWords(p: GitLevelProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached, so its Git level isn't known.`;
    case "access": return `Unknown. This phone's access on ${desktop} doesn't include reading Git levels, so it can't show them. Look at them on the desktop. Someone can raise this phone's access there, under Paired devices.`;
    case "wrong_machine": return `Another machine answered in place of ${desktop}. Nothing of it is shown.`;
    case "address": return `The address of ${desktop} needs a look, in its connection page.`;
    case "refused": return p.why === "unpaired" ? `${desktop} has removed this phone.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "not_found": return `That isn't on ${desktop} any more, or this version of Mystical there can't show it.`;
    case "unavailable": return `${desktop} has no Git levels this app knows. Update Mystical there.`;
    case "uncertain": case "desktop": return `${desktop} gave no answer this app can read, so its Git level isn't known.`;
    case "conflict": case "invalid": return `${desktop} didn't take this question.`;
    case "held": case "changed": return p.message;
  }
}
