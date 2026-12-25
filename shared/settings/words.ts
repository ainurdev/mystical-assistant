/** The words for a desktop's settings: what each one does, what a change means, how it ended. */
import type { Act } from "./book.ts";
import type { Extra, Plan, SettingsProblem } from "./client.ts";
import type { GitLevel, Hours, SaverMode, SaverWire } from "./wire.ts";

export type ExtraGroup = "itself" | "asked" | "turns";
export const EXTRA_GROUPS: readonly (readonly [ExtraGroup, string, string])[] = [
  ["itself", "Runs by itself", "Once on, these call a model without anyone pressing anything."],
  ["asked", "Runs when asked", "These call a model only when someone presses their button, or an agent asks."],
  ["turns", "Added to each turn", "These make no call of their own. They make agents' turns longer, or change how they work."],
];
/** `first`: how Mystical starts out. `on`: what to know before turning it on. `lab`: does nothing without the desktop's Experimental switch. */
interface ExtraWords { group: ExtraGroup; name: string; does: string; first: boolean; on?: string; lab?: true }
/** Every switch of bridge/aifeatures.py at 89bc66d1, apart from the flows'. One that isn't here is only shown. */
export const EXTRAS: Readonly<Record<string, ExtraWords>> = {
  title: { group: "itself", name: "Chat titles", does: "Names a new chat after its first turn.", first: false, on: "Your first message and the answer go to the model." },
  relevance: { group: "itself", name: "New chat guard", does: "Holds a long message that seems to be about something else, and offers a new chat.", first: false, on: "A held message waits until you say where it goes, also one sent from this phone." },
  nextup: { group: "itself", name: "Next-up board", does: "Looks through your projects and suggests what to do next.", first: false, on: "It can read project files, and is the biggest user of all of these." },
  explaincmd: { group: "itself", name: "Explain commands", does: "Says in plain words what a command would do, on the card that asks for it.", first: false, on: "Each such command and its folder go to Claude, and to Codex or Kimi if that fails. Secrets it recognises are taken out first, but one that looks like an ordinary word can get through. An explanation can be wrong." },
  preview: { group: "itself", name: "Find the run command", does: "Works out how to start a project when simple rules can't.", first: false, on: "It reads the project's files, without asking each time." },
  learn: { group: "itself", name: "Lessons", does: "Writes a short lesson after a turn that built something.", first: false },
  dream: { group: "itself", name: "Dreaming", does: "Each night, sums up a project's lessons and failed turns.", first: false, on: "Later chats in that project get this text without anyone checking it." },
  commitmsg: { group: "itself", name: "Commit messages", does: "Drafts a commit message, also by itself while the desktop's Git tab is open.", first: true, on: "Parts of your diff go to the model, and secrets in it aren't taken out." },
  changelog: { group: "itself", name: "Update notes", does: "Sums up what a Mystical update brings.", first: true },
  translate: { group: "asked", name: "Translate", does: "Translates words you select in a chat.", first: true, lab: true },
  explain: { group: "asked", name: "Explain this", does: "Explains words you select in a chat.", first: true, lab: true, on: "The words and the message around them go to the model. Secrets aren't taken out." },
  refine: { group: "asked", name: "Refine a task", does: "Talks a task on the work list through with you.", first: true, lab: true },
  design_critic: { group: "asked", name: "Design critic", does: "Reviews a design when you or an agent asks.", first: true, lab: true },
  autosetup: { group: "asked", name: "Automation setup", does: "Reads your sentence for a new automation when the rules can't.", first: true },
  logostyle: { group: "asked", name: "Style with AI", does: "Picks a logo and colour for each project.", first: true, on: "A run sends one picture with all your projects' logos and names." },
  ponytail: { group: "turns", name: "Ponytail", does: "Asks agents for the smallest solution that works.", first: true },
  designpack: { group: "turns", name: "Design pack", does: "Uses Mystical's own design skills in design steps.", first: false },
  graph: { group: "turns", name: "Project map", does: "Keeps a map of each project's code. Each project has its own switch too.", first: true },
  rvtrack: { group: "turns", name: "Rivendell tasks", does: "Agents look up a project's task on its Rivendell board. Without a board it does nothing.", first: true },
  grillcards: { group: "turns", name: "Questions as cards", does: "A skill that questions you about a plan asks each round on one card, easy to tap on a phone.", first: false },
};
export const extraName = (key: string, label = ""): string => EXTRAS[key]?.name ?? (label || key);
/** The rows of one group, in the order above. Null: ones this app doesn't know. */
export const extrasIn = (all: readonly Extra[], g: ExtraGroup | null): Extra[] =>
  g === null ? all.filter((x) => !EXTRAS[x.key]) : Object.keys(EXTRAS).filter((k) => EXTRAS[k]!.group === g).flatMap((k) => all.filter((x) => x.key === k));

export const SAVERS: Readonly<Record<string, { name: string; does: string }>> = {
  subagent_effort: { name: "Helper agents at medium effort", does: "A Claude turn's own helpers work at medium effort instead of the chat's." },
  trim_tests: { name: "Shorter test output", does: "A test run hands Claude its failures and a summary, not every passing line." },
};
export const SAVER_WORDS: Record<SaverMode, { label: string; sub: string }> = {
  off: { label: "Off", sub: "Turns run as they always did" },
  trial: { label: "On trial", sub: "Half of the new chats get it, so the two halves can be compared" },
  on: { label: "On", sub: "Every Claude turn gets it" },
};
export function trialWords(s: SaverWire): string | null {
  const t = s.trial, pct = (n: number | null, what: string) => (n === null ? null : n === 0 ? `the same ${what}` : `${Math.abs(n)}% ${n < 0 ? "fewer" : "more"} ${what}`);
  if (!t) return null;
  const found = [pct(t.tokens, "tokens"), pct(t.tools, "steps before the first edit")].filter(Boolean);
  return `Last trial: ${t.n} of ${s.target} chats${found.length ? `. With it, ${found.join(" and ")}` : ", too few to compare yet"}.`;
}

/** Why the desktop's own Git level is only shown. Read at 89bc66d1: node_run.git_level, server.py _run, butler.py sync_levels. */
export const GIT_STAYS = "The desktop's own Git level is only shown here. Change it on the desktop.";
export const GIT_WHY: readonly string[] = [
  "Chats here without a level of their own, or of their project, follow it. Levels that somebody set on this desktop stay as they are.",
  "It also travels. A chat that follows it and runs its turns on another machine takes it along with its next turn, as that chat's own level there, over the one it had.",
  "If that chat is a Butler on that machine, the level is written over the levels of its tasks too, also those somebody set. That goes for a stricter level as well.",
  "This phone can't say whom that reaches: archived chats aren't in the desktop's list, this desktop may not show that a chat is a Butler there, and it can become one before its next turn.",
  "Changing it on the desktop has the same effect. Look at the chats that run on other machines first.",
];
export const GIT_LIMITS: readonly string[] = [
  "Claude's and Codex's chats are checked before each command. Any other agent is held by Never only, through Git's own hooks, and a command that skips those gets through.",
  "What a script does isn't seen beforehand. Git's own hooks then refuse on Never, but don't ask on Ask.",
  "It isn't a lock: an agent runs with your own access on that desktop.",
];
export const GIT_WORDS: Record<GitLevel, { label: string; sub: string }> = {
  off: { label: "Never", sub: "Agents can't commit or push" },
  ask: { label: "Ask each time", sub: "A card asks you before each commit and each push" },
  commit: { label: "Commit freely, ask to push", sub: "Commits go through. Only a push asks" },
  push: { label: "Commit and push freely", sub: "Neither asks" },
};

const awake = (h: Hours): string => (h.needs ? "What needs you still comes through" : "Nothing comes through, also not what needs you");
export const hoursWords = (h: Hours): string => `${h.from} to ${h.to}. ${awake(h)}.`;
const minutes = (n: number): string => (n === 1 ? "1 minute" : `${n} minutes`);

/** Two desktops can share a name: then the start of its id says which. */
export const tellApart = (all: readonly { id: string; name: string }[], id: string, name: string): string =>
  all.some((m) => m.id !== id && m.name.trim().toLowerCase() === name.trim().toLowerCase()) ? `${name} (${id.slice(0, 6)})` : name;
export const exact = (p: Pick<Plan, "desktop" | "nodeId">): string => `${p.desktop} (${p.nodeId.slice(0, 6)})`;

export interface Review { title: string; facts: [string, string][]; cares: string[]; button: string }
export const nameOf = (p: Plan): string => {
  const c = p.change;
  return c.what === "quiet" ? "Quiet hours" : c.what === "hours" ? "When it is quiet" : c.what === "away" ? "When you count as away" : c.what === "extra" ? extraName(c.key, p.label) : SAVERS[c.key]?.name ?? p.label;
};
export function reviewOf(p: Plan): Review {
  const c = p.change, d = p.desktop, cares: string[] = [];
  let was: string, will: string, who = `Every project on ${d}, and everybody who uses it`, when = "At once. No restart", first: string | null = null;
  switch (c.what) {
    case "quiet":
      was = c.from ? "On" : "Off"; will = c.to ? "On" : "Off"; who = `What ${d} sends to Telegram, and its own pop-ups`; when = `At once, by ${d}'s own clock`; first = "Off";
      if (c.to) cares.push("An automation's result still goes to Telegram at any hour.");
      break;
    case "hours":
      was = hoursWords(c.from); will = hoursWords(c.to); who = `What ${d} sends to Telegram, and its own pop-ups`; when = `At once, by ${d}'s own clock`; first = hoursWords({ from: "22:00", to: "09:00", needs: true });
      if (p.quietOn === false) cares.push(`Quiet hours are off on ${d}. This doesn't turn them on, so the new times do nothing yet.`);
      if (!c.to.needs && c.from.needs) cares.push("An agent that waits for your answer then waits in silence until the quiet hours end.");
      break;
    case "away": was = minutes(c.from); will = minutes(c.to); who = `What ${d} sends to Telegram only when nobody is at it`; first = minutes(5); break;
    case "extra": {
      const w = EXTRAS[c.key];
      was = c.from ? "On" : "Off"; will = c.to ? "On" : "Off"; when = "From the next time it is used"; first = w ? (w.first ? "On" : "Off") : null;
      if (c.to && w?.on) cares.push(w.on);
      if (c.to && w?.lab && p.experimental !== true) cares.push(p.experimental === null ? "It needs the desktop's Experimental switch, and that couldn't be read." : `Experimental is off on ${d}, so this does nothing until someone turns that on there.`);
      if (!c.to) cares.push("What it already sent or made stays.");
      break;
    }
    case "saver":
      was = SAVER_WORDS[c.from].label; will = SAVER_WORDS[c.to].label; who = `Claude's turns on ${d}, in every project`; when = "From the next turn"; first = SAVER_WORDS.off.label;
      if (c.to === "trial") cares.push(`A trial counts from now. The ${d} bell says when it has enough chats.`);
      break;
  }
  const facts: [string, string][] = [["Desktop", exact(p)], ["Now", was], ["After", will], ["Holds for", who], ["From", when]];
  if (first) facts.push(["Mystical starts with", first]);
  if (p.cost && c.what === "extra" && c.to) facts.push([`What it costs, says ${d}`, p.cost]);
  return { title: `Change ${nameOf(p)}?`, facts, cares, button: `Change it on ${d}` };
}

export function sayProblem(p: SettingsProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer. It isn't known whether this was done. Nothing is sent again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `The address of ${desktop} needs a look, under its connection.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused":
      return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
        : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
          : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than 2 minutes apart.` : `${desktop} didn't accept this phone's signature.`;
    case "access": return `This phone may not see or change the settings of ${desktop}. That takes the access "Everything", which is given on ${desktop}, under Settings, Nodes.`;
    case "unavailable": case "not_found": return `${desktop} doesn't have this. It may need an update.`;
    case "changed": return `This was changed on ${desktop} meanwhile, so nothing was sent. Look at it as it is now.`;
    case "conflict": return `Not now: ${p.message}.`;
    case "invalid": return p.message;
    case "desktop": return `${desktop} couldn't say. Try again in a moment.`;
  }
}
/** Whether looking again can help. */
export const worthRetry = (p: SettingsProblem): boolean => !["access", "unavailable", "not_paired"].includes(p.kind) && !(p.kind === "refused" && p.why === "unpaired");

export interface Ending { tone: "ok" | "care" | "bad" | "quiet"; title: string; body: string }
export function endingOf(a: Act): Ending {
  const d = a.plan.desktop, name = nameOf(a.plan);
  if (a.phase === "sending") return { tone: "quiet", title: `Asking ${d}…`, body: `${name} was sent. Waiting for the answer.` };
  if (a.phase === "done") return a.done.kept ? { tone: "ok", title: `Changed on ${d}`, body: `${d} says: ${name} is as you asked.` } : { tone: "care", title: `${d} has something else`, body: `It answered, but ${name} isn't what you asked for. Look at it as it is now.` };
  if (a.phase === "failed") return { tone: "bad", title: "Nothing was changed", body: sayProblem(a.problem, d) };
  if (a.looking) return { tone: "quiet", title: "Looking…", body: `Reading ${name} on ${d}. This changes nothing.` };
  if (a.trouble) return { tone: "care", title: "Still not known", body: `Looking didn't work. ${sayProblem(a.trouble, d).replace(/ Nothing was changed\.$/, "")}` };
  if (a.fate === "as_asked") return { tone: "ok", title: "It is as you asked", body: `${name} on ${d} has the value you asked for. Your change or somebody else's did that.` };
  if (a.fate === "as_before") return { tone: "care", title: "It is as it was", body: `${name} hasn't changed on ${d}. What was sent could still arrive in the next minutes, so look once more before you ask again.` };
  if (a.fate === "other") return { tone: "care", title: "It is something else now", body: `${name} on ${d} is neither what it was nor what you asked for.` };
  return { tone: "care", title: "No answer came", body: sayProblem({ kind: "uncertain", message: "" }, d) };
}

/** What this app leaves to the desktop, and why. */
export const ON_DESKTOP: readonly (readonly [string, string])[] = [
  ["System settings", "Time limits, folders, permission modes for new chats, ports, the bot and its tunnel. The desktop sends the ends of its bot and dashboard tokens along with this list, so this app doesn't ask for it. Some of these could also shut this phone out."],
  ["What happens at a usage limit", "The only way to read it also asks each login's provider for its usage, and can hold a sign-in link."],
  ["Agents and Git", "The desktop's own level is shown, not changed. It can also go over levels set on other machines, and this phone can't say which."],
  ["Flows", "Turning flows or their parts on can start waiting work at once."],
  ["Experimental", "It gives agents new tools and changes many pages. Only its state is shown here."],
  ["Logins and connections", "Accounts, MCP servers and Rivendell connections hold passwords and keys."],
  ["Restart, update, move, storage", "These stop running work, or carry or delete files and secrets."],
  ["Projects, workspaces and the desktop's own look", "Names, marks, sounds, weather and themes there. This phone has its own theme."],
];
