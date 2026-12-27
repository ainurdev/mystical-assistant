/** What the screens say. Pure, so the checks read it too. */
import type { Level } from "../node/index.ts";
import type { NewReview, Role, RoleOutcome, RoleReview, RunsOn, SetupProblem } from "./client.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

export const agentWord = (agent: string): string => (agent === "claude" ? "Claude" : agent === "codex" ? "Codex" : agent);
/** The agent, the profile and the login its turns run on. */
export const runsLine = (r: RunsOn): string =>
  [agentWord(r.agent), r.profile?.name && `profile “${r.profile.name}”`, !r.account ? "the default login" : r.agent === "claude" ? `login ${r.account}` : r.account].filter(Boolean).join(", ");
// The same words as #74's shared/profiles/modes.ts. An id means nothing without its agent.
const FREE = "Commands run and files change without asking you.";
const MODES: Record<string, Record<string, readonly [line: string, care?: true]>> = {
  claude: {
    plan: ["Plan. Makes a plan and asks before carrying it out."], default: ["Ask first. Asks before anything the desktop hasn't already allowed."],
    dontAsk: ["Don't ask. What the desktop already allows runs, and the rest is refused.", true], acceptEdits: ["Accept edits. Files change without asking you. Asks before other commands."],
    auto: ["Auto. The agent decides which commands it asks you about."], bypassPermissions: [`Bypass. ${FREE}`, true],
  },
  codex: {
    "read-only": ["Read only. Changes no files. Asks before it goes further."], ask: ["Ask first. Asks before commands it doesn't trust."],
    auto: ["Auto. Works in the project without asking you, and asks before it goes outside."], "full-access": [`Full access. ${FREE}`, true],
  },
};
/** `care`: it asks nothing, may ask nothing, or nobody said. */
export function modeOf(r: Pick<RunsOn, "agent" | "mode">): { line: string; care: boolean } {
  if (!r.mode) return { line: "Not known before it is made. The desktop decides, and commands may run without asking you.", care: true };
  const agents = Object.hasOwn(MODES, r.agent) ? MODES[r.agent]! : {}, row = Object.hasOwn(agents, r.mode) ? agents[r.mode] : undefined;
  return row ? { line: row[0], care: !!row[1] } : { line: `${r.mode}. This app doesn't know this mode. Commands may run without asking you.`, care: true };
}

const tools = (agent: string): string => (agent === "claude"
  ? "Its tools for editing files are off. It keeps the shell, and is told to use it only for reading. That last part is an instruction, not a lock."
  : `${agentWord(agent)} keeps its tools for editing files. It is only told not to use them.`);
const WORK = "What you ask of it, it hands to agents in chats of their own, several at once. They can be on other machines paired with that desktop. Each uses its login's limits or credit.";
const MODE = "The chats it starts take over its permission mode and a Git level set in it.";
const QUIET = "Nothing starts and nothing is spent by this. The first turn is your next message.";

export function newNotes(f: Omit<NewReview, "notes"> & { level: Level; doubt: boolean }): string[] {
  const n = f.others?.length ?? 0;
  return [
    ...(f.doubt ? ["The answer to an earlier try was lost, so there may be a new Butler here already, or it may still come. Look on the desktop before you make another."] : []),
    ...(n ? [`This project has ${n === 1 ? `a Butler already: “${f.others![0]!}”` : `${n} Butlers already`}. This makes one more.`] : f.others ? [] : ["This phone may not list the chats there, so it can't tell whether the project has a Butler already."]),
    QUIET, WORK, tools(f.runs.agent), MODE,
    "It works in the project's main checkout, where it only reads.",
    `It shows as a Butler on ${f.desktop} and on every device that lists its chats. It isn't pinned.`,
    ...(f.level === "admin" ? [] : [f.level === "work"
      ? "This phone's access doesn't let you answer what its tasks ask. Do that on the desktop."
      : "This phone's access doesn't let you open its tasks' chats or answer what they ask. Do that on the desktop."]),
  ];
}

export function roleNotes(f: Omit<RoleReview, "notes"> & { finished: number; pinned: boolean; name: string; retroReady: boolean }): string[] {
  const { desktop } = f;
  if (f.to === "butler") return [
    QUIET, WORK, tools(f.runs.agent), MODE,
    "Its messages, branch and files stay as they are.",
    ...(f.finished ? [`It was a Butler before. Its old board comes back, with ${f.finished === 1 ? "1 finished task" : `${f.finished} finished tasks`}. The chats of its tasks keep their own permission mode and Git level, but a Git level picked for this Butler later goes over theirs.`] : []),
    `It shows as a Butler on ${desktop} and on every device that lists its chats. It isn't pinned.`,
  ];
  const kept = [f.pinned && "its pin", f.name && `its name “${f.name}”`, "any picture it was given"].filter(Boolean) as string[];
  return [
    `Nothing starts by this. From its next turn it is an ordinary chat that works by itself${f.runs.agent === "claude" ? " and may edit files again" : ""}.`,
    `It loses ${kept.length > 1 ? `${kept.slice(0, -1).join(", ")} and ${kept.at(-1)!}` : kept[0]!}. Making it a Butler again doesn't bring them back.`,
    ...(f.finished ? [`${f.finished === 1 ? "Its finished task stays" : `Its ${f.finished} finished tasks stay`} on its board, which can then only be read here.`] : []),
    ...(f.retroReady ? ["Its Retro stays as it is, unsent."] : []),
    "Its limits, follow-ups and messages stay on the desktop.",
    `It stops showing as a Butler on ${desktop} and on every device that lists its chats.`,
  ];
}

export function saySetupProblem(p: Exclude<SetupProblem, { kind: "blocked" }>, desktop: string): string {
  switch (p.kind) {
    case "unavailable": return p.why === "experimental_off" ? `Butlers are switched off on ${desktop}. Turn them on there, under Settings, Experimental.` : `Mystical on ${desktop} is too old for this. Update it there.`;
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done. Look there before you try again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include this. Do it there, or change the access there under Settings, Nodes.`;
    case "not_found": return `${desktop} doesn't have that any more, or this phone may not see it.`;
    default: return sentence(p.message);
  }
}

export const IS: Record<Role, string> = { butler: "a Butler", chat: "an ordinary chat" };
/** After a role change that nothing proves. */
export const unsureWord = (desktop: string, { answer }: Pick<RoleOutcome, "answer">): string =>
  `${answer === "error" ? `${desktop} answered with an error` : answer ? `${desktop}'s answer doesn't clearly fit this chat` : `${desktop}'s answer was lost`}, so it isn't known whether this was done. It was not sent again.`;
export const unsureMore = (desktop: string, { answer, now }: Pick<RoleOutcome, "answer" | "now">): string =>
  now ? `When this phone looked just now, the chat was still ${IS[now]}.${answer ? "" : " The change may still arrive."}`
    : `What the chat is now couldn't be read for certain. ${answer ? "Part of the change may have been made. " : ""}Look at the chat on ${desktop}.`;
/** Under a change that shows there, though its answer didn't say so. */
export const unheardWord = (desktop: string, { answer }: Pick<RoleOutcome, "answer">): string =>
  `${answer === "error" ? `${desktop} answered with an error` : answer ? `${desktop}'s answer couldn't be made out` : "The answer was lost"}, but the chat shows the change.`;
