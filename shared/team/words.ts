/** What the panel says, in one place, so a state has the same words everywhere and a check can read them. */
import { CLAUDE_MODES } from "../node/index.ts";
import type { Ask, Board, LimitChange, Plan, Prompt, Rules, Runs, TeamProblem } from "./ask.ts";
import { autoCares, heldOf, helpersOf, machineOf } from "./client.ts";
import type { Act } from "./desk.ts";
import { folderOf, type AgentRow, type GitSays, type HelpersRule, type Message, type TeamConfig } from "./wire.ts";

export type Tone = "quiet" | "care" | "bad" | "ok";
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const own = <T>(m: Record<string, T>, k: string): T | undefined => (Object.hasOwn(m, k) ? m[k] : undefined);

export const HELPERS_WORDS: Record<HelpersRule, string> = { off: "Off", ask: "Ask, with exceptions", auto: "Start without asking" };
export const LIMIT_WORDS: Record<LimitChange["key"], { name: string; hint: string }> = {
  helpers: { name: "Starting helpers", hint: "Whether this chat's main agent may start Mystical's helpers. An agent's own sub-agents aren't covered." },
  max_agents: { name: "Helpers at once", hint: "In this chat, on all logins and machines together." },
  per_account: { name: "At once on one login", hint: "Helpers of this chat on this desktop that share a login. One on another machine isn't counted when it starts." },
  max_hops: { name: "Messages between agents", hint: "Without a word from you. Then the messages go on hold." },
};

/** `status` as it reads next to a name. A card that waits comes first. */
export function statusWords(r: AgentRow): { text: string; tone: Tone } {
  if (r.needs) return { text: "Waits for your answer", tone: "care" };
  if (r.conflict) return { text: "Its changes don't fit the folder any more", tone: "care" };
  const w = own<{ text: string; tone: Tone }>({
    running: { text: "Working", tone: "ok" }, waiting: { text: "Waits for its own agents", tone: "quiet" }, idle: { text: "Not working now", tone: "quiet" }, done: { text: "Done", tone: "quiet" },
    failed: { text: "Failed", tone: "bad" }, stopped: { text: "Stopped", tone: "care" }, merged: { text: "Done, its changes are in the folder", tone: "ok" }, discarded: { text: "Its changes were thrown away", tone: "quiet" },
    unknown: { text: "Nobody can say whether it still works", tone: "quiet" },
  }, r.status);
  return w ?? { text: cap(r.status), tone: "quiet" };
}
export const kindWords = (r: AgentRow, messages: readonly Message[] = []): string => own({ main: "This chat's own agent", member: `Helper${machineOf(r, messages) ? ` on ${machineOf(r, messages)}` : ""}, ${r.write ? "writes in its own copy" : "set to read only"}`, subagent: `Claude's own agent${r.owner && r.owner !== "main" ? `, started by ${r.owner}` : ""}`, opaque: `${r.provider ?? "Another agent"}'s own agent` }, r.kind) ?? cap(r.kind);
export const onWords = (r: AgentRow): string => [r.provider, r.model, r.account ? `login “${r.account}”` : ""].filter(Boolean).join(", ");

/** Why the list may not be everything, or why it is empty. Never says "none" when nobody knows. */
export function rowsWords(b: Board): string | null {
  if (b.away && !b.away.told) return b.away.how === "copy" ? "This is a copy of a chat on another machine. Whether agents work for it is known only there." : `This chat's turns run on another machine, and ${b.desktop} got no agents from it. Either there are none, or it couldn't be reached.`;
  if (b.rows.length) return null;
  return b.team.state === "off" ? "None of Claude's own agents worked here. Helpers are off on that desktop." : "No other agent has worked for this chat.";
}
/** One line for above the message box, or null when there is nothing to know. */
export function teamLine(b: Board): { text: string; tone: Tone } | null {
  const needs = b.rows.filter((r) => r.needs), helpers = helpersOf(b.rows), at = b.rows.filter((r) => r.status === "running"), held = b.team.state === "on" && b.team.config.held ? heldOf(b.team.messages).length : null;
  if (needs.length) return { text: needs.length === 1 ? `${needs[0]!.name} waits for your answer` : `${many(needs.length, "agent")} wait for your answer`, tone: "care" };
  if (held !== null && (held || helpers.length)) return { text: held ? `On hold: ${many(held, "message")} between agents` : "Messages between agents are on hold", tone: "care" };
  if (at.length) return { text: at.length === 1 ? `${at[0]!.name} is working` : `${many(at.length, "agent")} at work`, tone: "ok" };
  return null;
}

export const whoWords = (name: string): string => (name === "you" ? "You" : name === "main" ? "Main" : name === "all" ? "everyone" : name);
export const messageHead = (m: Message): string => `${whoWords(m.sender)} to ${m.recipient === "you" ? "you" : m.recipient === "main" ? "main" : whoWords(m.recipient)}${m.kind === "brief" ? ", its task" : m.kind === "result" ? ", a report" : ""}`;
export const messageState = (m: Message): { text: string; tone: Tone } => own<{ text: string; tone: Tone }>({ held: { text: "Held", tone: "care" }, queued: { text: "Waits its turn", tone: "quiet" }, delivered: { text: "Handed over", tone: "quiet" }, dropped: { text: "Not delivered", tone: "bad" } }, m.state) ?? { text: cap(m.state), tone: "quiet" };

export const modeName = (m: string | null): string => (m === null ? "Unknown" : CLAUDE_MODES.find((x) => x.id === m)?.label ?? m);
/** Behind a state, where there is room for it. */
export const stateHint = (m: Message): string => own({ delivered: "It went into a running turn or an agent's queue, or is a task it was started with. That says nothing about whether it was read.", dropped: m.sender === "you" ? "Nobody got it." : "Nobody got it. Somebody dropped it, it said the same as one a moment before, or it had nobody to go to.", queued: "It goes out when a turn in this chat ends, and not while messages are on hold.", held: "It goes out with a release, with all the others." }, m.state) ?? "";
/** Apart from the mode on purpose: Bypass doesn't let an agent push, and Ask first doesn't stop one that may. */
export const gitWords = (g: GitSays | null): string => (!g ? "Git: not told" : own({ off: "It may not commit or push", ask: "A commit or push asks first", commit: "Commits go through, a push asks", push: "Commits and pushes go through" }, g.level) ?? `Git: ${g.level}`);
export const runWords = (r: Runs, desktop: string): string => [
  r.when === "into" ? "Works now, and gets it into its running turn. If that can't take it, it starts another." : "Doesn't work now, and starts a turn for it. With its own queue paused, it waits there.",
  `${cap(r.agent)}, ${r.account === null ? "login not told" : r.account ? `login “${r.account}”` : r.away ? "that machine's own login" : `${desktop}'s own login`}.`,
  `Mode: ${modeName(r.mode)}.`, r.away ? "Its turns run on another machine, in a folder there, by that machine's Git setting." : `${gitWords(r.git)}.`,
  ...(r.away ? [] : [r.folder ? `Its turns start in ${r.folder} on ${desktop}.` : `${desktop} doesn't say in which folder.`, ...(r.last ? [`Its commands last ran in ${r.last}.`] : [])]), toolsWords(r.toolsOff),
].join(" ");
export const toolsWords = (off: readonly string[] | null): string => (off === null ? "Tools: not told." : off.length ? `Tools switched off: ${off.join(", ")}.${off.some((x) => /^\d/.test(x)) ? " This phone doesn't show the words of a rule: read those on the desktop." : ""}` : "No tool is switched off.");
/** The yes of its own, for a plan with `needsFree`. */
export function freeWords(p: Plan): { label: string; why: string } {
  if (p.ask.do === "limit") return { label: "Helpers may start without asking me", why: "They work with the project's Git setting and copies of its .env files." };
  const dark = p.runs.filter((r) => r.mode === null).map((r) => whoWords(r.name)), untold = p.runs.filter((r) => r.toolsOff === null).map((r) => whoWords(r.name));
  return { label: p.runs.length === 1 ? "It may work without asking me" : "They may work without asking me", why: dark.length ? `${p.desktop} doesn't say in what mode ${dark.join(", ")} works, so any command could run.` : untold.length ? `${p.desktop} doesn't say which tools are switched off for ${untold.join(", ")}.` : "In the mode named above, any command can run." };
}

/** What delegation, profile, access, Git, tools and checkout come down to for the helpers of this chat. */
export function ruleWords(r: Rules): { title: string; text: string; tone?: Tone }[] {
  const b = r.board, c = b.chat!, t = b.team.state === "on" ? b.team.config : null, origin = c.origin ?? "", profile = (id: string | null | undefined) => (id ? r.names[id] ?? "one this phone doesn't know" : "");
  const never = c.parent_session ? "A helper can't start other agents." : origin.startsWith("rivendell") ? "This is a Rivendell job, and those start no helpers." : origin.startsWith("team:") || origin.startsWith("device-run:") ? "This chat is read only here, so it starts no helpers." : null;
  const start = never ?? (!t ? "Helpers are off on this desktop." : t.helpers === "off" ? "This chat starts no helpers, here or on another machine." : t.helpers === "auto" ? `The main agent starts helpers on ${b.desktop} when it sees fit, without a card.` : "When the main agent wants a helper, a card asks you, with exceptions. It starts without a card when your own last prompt in this chat has a word such as “helper”, “subagent”, “another agent”, “delegate”, “spawn” or “in parallel”, or names a profile with @. The desktop doesn't see a “no”: with “don't use a helper” there is no card either, should the agent try one all the same. What you write from this tab doesn't count as that prompt, so an earlier one still does.");
  const git = r.git && r.projectGit && r.git.level !== r.projectGit.level;
  return [
    { title: "Who may start one", text: start, tone: t?.helpers === "auto" && !never ? "care" : undefined },
    ...(t?.helpers === "ask" && !never ? [{ title: "On that card", text: "“Allow for this chat” turns asking off for the whole chat, as “Start without asking” does here. “This turn” holds until the turn ends. It shows the first 140 characters of each task." }] : []),
    ...(!never && t && t.helpers !== "off" ? [{ title: "On another machine", text: `A helper there asks with a card of its own, also with “Start without asking” and whatever your last prompt says. The card names the machine and the whole folder. No card comes for a folder that was allowed there in this chat before. It works as Claude with that machine's logins, tools and Git setting. One that writes gets a new worktree there, from what is committed there and not from changes in this chat's folder.` }] : []),
    { title: "An agent's own sub-agents", text: "Claude's and other agents' own are something else. This setting doesn't ask about them and “Off” doesn't stop them. They work inside their agent's turn, with its folder and permissions." },
    { title: "Profile", text: `The one you name with @, else the one the agent asks for, else ${r.helperProfile === null ? "the project's profile for helpers (not told)" : r.helperProfile ? `this project's profile for helpers, “${profile(r.helperProfile)}”` : "the chat's, as this project has none for helpers"}${c.profile_id && !r.helperProfile ? `: “${profile(c.profile_id)}”` : ""}. A model or effort picked by hand in this chat doesn't go along.` },
    { title: "Access", text: `A helper that writes gets the lower of its profile's mode and this chat's (${modeName(c.permission_mode ?? null)}). One that only reads gets its agent's strictest mode. Not every agent has one that stops it from writing, so “read only” is an instruction there, and no lock.` },
    { title: "Git", tone: git ? "care" : undefined, text: git ? `What you set for this chat doesn't go along. Here: ${gitWords(r.git).toLowerCase()}. For a helper the project's setting holds: ${gitWords(r.projectGit).toLowerCase()}.` : `A Git setting made for this chat alone doesn't go along. A helper has the project's: ${gitWords(r.projectGit).toLowerCase()}.` },
    { title: "Tools", tone: "care", text: `${c.overrides?.includes("disabled_tools") ? `For this chat alone: ${toolsWords(c.disabled_tools ?? null)} A helper doesn't have that. ` : ""}Tools switched off for this chat alone, and Agent Tools picked for it, don't go along. What is set for the project or its profile does.` },
    { title: "What it knows", text: "Its task, as the main agent wrote it. It doesn't get this conversation." },
    { title: "Where one that reads works", text: `Right in this chat's folder on ${b.desktop}, on the same files${folderOf(c) ? `: ${folderOf(c)}` : ""}.` },
    { title: "Where one that writes works", tone: "care", text: "In a copy of its own, on a new branch, made from the folder as it is: with changes that aren't committed, without new files that Git doesn't know. Ignored .env files at the top of the repository are copied into it, secrets too. Folders such as node_modules are shared with the original. It keeps work apart and is no wall: it can still reach the rest of the disk that its mode allows." },
    { title: "Its login", text: "Each helper uses up the login of its profile. A Claude helper that hits a limit may go on with another of the desktop's logins." },
    { title: "Its changes", text: `Read, merge, throw away or undo them on ${b.desktop}. That desktop takes only a helper's name and makes the change from whatever is there at that moment, so this phone couldn't promise that you get what you looked at.` },
  ];
}

/** The title of the review page, and the word on its button. */
export function askWords(a: Ask): { title: string; go: string } {
  switch (a.do) {
    case "message": return { title: `Message to ${a.to.name}`, go: "Send" };
    case "message-all": return { title: `Message to all ${a.seen.length}`, go: "Send to all" };
    case "hold": return { title: "Hold the agents' messages", go: "Hold" };
    case "release": return { title: a.seen.length ? `Release ${many(a.seen.length, "message")}` : "Release the hold", go: "Release" };
    case "edit": return { title: "Change this held message", go: "Save" };
    case "drop": return { title: "Drop this held message", go: "Drop it" };
    case "stop": return { title: `Stop ${a.who.name}`, go: "Stop" };
    case "stop-all": return { title: "Stop everyone in this chat", go: "Stop everyone" };
    case "limit": return { title: LIMIT_WORDS[a.change.key].name, go: "Save" };
  }
}
export const isEnding = (a: Ask): boolean => a.do === "stop" || a.do === "stop-all" || a.do === "drop";
/** The thing itself, for the review page. */
export function subjectOf(a: Ask): string {
  switch (a.do) {
    case "message": case "message-all": case "edit": return a.text.trim();
    case "drop": return a.seen.body;
    case "limit": return a.change.key === "helpers" ? `From “${HELPERS_WORDS[a.change.from]}” to “${HELPERS_WORDS[a.change.to]}”` : `From ${a.change.from} to ${a.change.to}`;
    default: return "";
  }
}
export const promptWords = (p: Prompt): string => p.text.trim() || "No words, only files.";
/** Before a choice on "Starting helpers", next to it. */
export function helperChoice(b: Board, to: HelpersRule): string[] {
  return to === "auto" ? autoCares(b.desktop, b.chat && folderOf(b.chat)) : to === "ask" ? ["A card asks, unless your last own prompt in this chat has a word such as “helper”, also in “don't use a helper”, or names a profile with @."] : ["No new helper, here or on another machine. Those there are go on. An agent's own sub-agents aren't covered."];
}
/**
 * For the app's own guarded card, when its tool is "delegate" or "spawn_on_node": what to say beside the
 * buttons, since the card itself doesn't. Null for any other card. It decides nothing and answers nothing.
 */
export function delegationCard(tool: string): { cares: string[]; scopes: { turn: string; chat: string } } | null {
  const writer = "One that writes gets a copy of the code, on a branch of its own.";
  if (tool === "delegate") return {
    cares: ["The card shows the first 140 characters of each task, and not the rest.", `${writer} Ignored .env files at the top of the repository are copied into it, secrets too.`, "They have the project's Git setting and their profile's tools, and not what is set for this chat alone. They use up the logins of their profiles.", "Who starts is worked out again when you allow it."],
    scopes: { turn: "Also starts any other helper this agent asks for until the turn ends, without a card.", chat: "Turns on “Start without asking” for this whole chat: no card for any later helper on this desktop." },
  };
  if (tool === "spawn_on_node") return {
    cares: ["They work on the machine and in the folder named on the card, with that machine's logins, tools and Git setting.", "The card shows the first 140 characters of each task, and not the rest.", `${writer} It starts from what is committed there.`],
    scopes: { turn: "", chat: "Any later helper in this same folder on that machine starts without a card, in this chat." },
  };
  return null;
}
export const configLine = (c: TeamConfig): string => `${{ off: "No new helpers", ask: "A card asks before a helper starts, with exceptions", auto: "Helpers on this desktop start without asking" }[c.helpers] ?? c.helpers}. ${c.max_agents} at once, ${c.per_account} on one login.`;

export function sayProblem(p: TeamProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached. Nothing was changed.`;
    case "uncertain": return `No answer came from ${desktop}, so nobody knows whether it was done.`;
    case "wrong_machine": return `Another machine answered in place of ${desktop}. Nothing was sent.`;
    case "address": return `The saved address of ${desktop} needs a look first.`;
    case "refused": return p.why === "unpaired" ? `${desktop} doesn't know this phone any more.` : `${desktop} didn't let this phone in.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `This phone's access on ${desktop} isn't enough for this. Its owner can change that in Settings, Paired devices.`;
    case "off": return `The experimental features are off on ${desktop}, and helpers with them. Turn them on in its Settings.`;
    case "unavailable": return p.why === "app" ? `This app can't do that yet: ${p.message}.` : `${desktop} doesn't have this yet. Update Mystical there.`;
    case "not_found": return "That chat isn't there any more.";
    case "desktop": return `${desktop} couldn't read it. ${p.message}`;
    default: return p.message;
  }
}
/** How something ended, and whether that needs a person. */
export function actWords(a: Act): { text: string; tone: "quiet" | "care" | "bad" } {
  const what = askWords(a.plan.ask).title;
  if (a.phase === "sending") return { text: `Sending: ${what}`, tone: "quiet" };
  if (a.phase === "done" && a.done.lost) return { text: `${what}. ${a.done.notes.join(" ")}`, tone: "bad" };
  if (a.phase === "done") return { text: a.done.notes.length ? `${what}. ${a.done.notes.join(" ")}` : `Done: ${what}`, tone: "quiet" };
  if (a.phase === "failed") return { text: `${what}: ${sayProblem(a.problem, a.plan.desktop)}`, tone: "bad" };
  if (a.looking) return { text: `Looking on ${a.plan.desktop}: ${what}`, tone: "quiet" };
  const f = a.fate;
  return { tone: "care", text: !f ? `${what}: no answer came from ${a.plan.desktop}. It may have been done. Look before you try again.` : f.state === "looks_done" ? `${what}: ${f.note ? `it arrived on ${a.plan.desktop}. ${f.note}` : `it looks done on ${a.plan.desktop}.`}` : f.state === "lost" ? `${what}: ${f.note}` : f.state === "not_seen" ? `${what}: nothing of it shows on ${a.plan.desktop} so far. It can still arrive.` : `${what}: still not known. ${f.message}` };
}
