/** What the row and the page say. No text of a desktop goes in but the chat's title: a command is told by its kind and number, never by its line or the agent's words for it. */
import type { Act, BackgroundProblem, Outcome, Reading, Review } from "./client.ts";
import type { Command, End } from "./command.ts";

export type Tone = "quiet" | "ok" | "care" | "bad";
export interface At { desktop: string; now: number; clock: (ms: number) => string }

const what = (c: Command): string => (c.kind === "monitor" ? "monitor" : "command");
const minutes = (n: number): string => (n % 60 === 0 ? (n === 60 ? "1 hour" : `${n / 60} hours`) : n === 1 ? "1 minute" : `${n} minutes`);
/** The title #89 gives its row. */
export const commandName = (c: Command): string => `Background ${what(c)} ${c.n}`;
/** For the label of the row's button: a screen reader hears which command it is about. `title` is the row's; one that says more than kind and number isn't repeated. */
export const manageLabel = (title: string | undefined): string => `Stop or change ${/^Background (command|monitor) \d+$/.test(title ?? "") ? title!.toLowerCase() : "this background command"}`;

const ENDED: Record<End, string> = {
  finished: "It finished.", failed: "It failed.", stopped: "It was stopped.", message: "A new message in the chat ended it.", expired: "The wait for it ran out, so the desktop stopped it.", unknown: "It ended. How isn't known to this app.",
};
export function stateLine(r: Reading, asked: boolean): { title: string; line: string; tone: Tone } {
  const c = r.command;
  if (c.state === "replaced") return { title: "Not to be told apart", line: "The desktop uses its number for a newer command now.", tone: "care" };
  if (c.state === "ended") return { title: "Ended", line: ENDED[c.end ?? "unknown"], tone: c.end === "finished" ? "ok" : c.end === "failed" ? "bad" : "quiet" };
  if (asked) return { title: "Asked to stop", line: "The desktop took the stop. The command hasn't ended yet.", tone: "care" };
  return { title: "Running", tone: "quiet", line: r.turn === "working" ? "The agent is still at work in the same turn."
    : r.turn === "waiting" ? "The agent has answered. Its turn stays open for this, and goes on by itself when the command ends." : "The agent has answered, and its turn is about to end." };
}
/** What the desktop does if nobody touches anything. */
export function byItself(r: Reading): string[] {
  if (r.command.state !== "running") return [];
  const wait = minutes(r.waitMin);
  return [
    "When the command ends by itself, the agent hears of it and goes on. The message below isn't needed for that.",
    `Once the agent has answered, its turn waits up to ${wait} in which nothing finishes. Then the desktop stops the command, whatever is set here.`,
    r.command.notice ? "Then the desktop also sends the agent a message, and that starts a new turn." : "The agent isn't told of that.",
    "Until then the turn holds this chat. A new message you send ends the wait and stops the command.",
  ];
}

export interface ReviewWords { title: string; button: string; cares: string[]; facts: [name: string, text: string][] }
export function reviewWords(v: Review, t: At): ReviewWords {
  const { seen: r, act } = v, c = r.command, wait = minutes(r.waitMin);
  const facts: ReviewWords["facts"] = [["Which", `${commandName(c)} of this turn`], ["Where", `${t.desktop}, project ${r.ref.project.replace(/^\//, "")}`]];
  if (act.do === "stop") {
    const after = r.turn === "working" ? "The agent goes on with its turn. It isn't told now."
      : r.others ? `The agent isn't woken. Its turn goes on waiting for ${r.others === 1 ? "one other command" : `${r.others} other commands`}. If nothing else runs any more when this stop arrives, the turn ends and the chat is free.`
        : "The agent isn't woken for it. Its turn ends within about a minute, and the chat is free.";
    return { title: `Stop this ${what(c)}?`, button: "Stop it", cares: [
      "What it was doing is cut off where it is. It can't be taken up again from here.",
      ...(r.queued ? [`${r.queued === 1 ? "A prompt waits" : `${r.queued} prompts wait`} in this chat's queue. When the turn has ended, the next one starts by itself.`] : []),
      ...(!r.queued ? [`${r.queued === null ? "This phone can't see whether a prompt waits in this chat's queue. One that does" : "A goal or flow this chat works on"} can start a turn by itself when this one has ended.`] : [])],
      facts: [...facts, ["After", after], ["Not touched", "The chat, its other commands, and every other chat."]] };
  }
  if (act.on) {
    return { title: "Message the agent if the wait runs out?", button: "Turn it on", cares: [
      `If nothing finishes for ${wait} after the agent has answered, ${t.desktop} stops the command and sends the agent a message by itself. That starts a new turn, maybe while nobody is looking.`,
      "That turn runs with the agent, login and permissions this chat has then. It can use tools and cost usage.",
      ...(r.command.kind === "monitor" ? [] : ["The desktop writes that message. It repeats the command to the agent."])],
      facts: [...facts, ["Now", "Nothing is sent and nothing starts."], ["If it ends in time", "The agent goes on as always, without this message."], ["To undo", "Turn it off here or on the desktop while the command runs."]] };
  }
  return { title: "Don't message the agent?", button: "Turn it off", cares: [],
    facts: [...facts, ["Now", "The command goes on."], ["If the wait runs out", `After ${wait} the desktop still stops the command, and the agent isn't told.`], ["If it ends in time", "The agent goes on as always."]] };
}

export function outcomeWords(o: Outcome, act: Act, t: At): { title: string; body: string; tone: Tone } {
  const stop = act.do === "stop";
  switch (o.state) {
    case "done": return { tone: "ok", title: stop ? "Stopped" : act.on ? "The message is on" : "The message is off",
      body: o.heard ? `${t.desktop} says so.` : `The reply got lost, but this is how it stands on ${t.desktop} now. It wasn't sent again.` };
    case "asked": return { tone: "care", title: "Asked to stop", body: o.now ? `${t.desktop} took it. The command hasn't ended yet; its row in the chat says when it has.` : `${t.desktop} took it. How it ended couldn't be read; look at the chat.` };
    case "other": return { tone: "care", title: "It went another way", body: o.now?.command.state === "ended" ? `${ENDED[o.now.command.end ?? "unknown"]} Your answer changed nothing.` : "The command or its turn changed meanwhile. Look again to see how it stands." };
    case "unsure": return { tone: "care", title: "Not known", body: `The reply got lost. ${t.desktop} may have taken it, or may still take it in the next few minutes. It isn't sent again by itself.` };
    case "stale": return { tone: "care", title: "It changed", body: "Something about this command or its chat changed since you looked. Nothing was sent. Look again first." };
    case "refused": return { tone: "bad", title: o.problem.kind === "over" ? "Already over" : "Not done", body: sayProblem(o.problem, t) };
  }
}

export function sayProblem(p: BackgroundProblem, t: At): string {
  switch (p.kind) {
    case "unreachable": return `${t.desktop} doesn't answer. Nothing was sent.`;
    case "uncertain": return `The reply got lost. ${t.desktop} may have taken it.`;
    case "wrong_machine": return `Another machine answered for ${t.desktop}. Nothing was changed.`;
    case "address": return `The saved address of ${t.desktop} has to be looked at first.`;
    case "refused": return p.why === "unpaired" ? `${t.desktop} removed this phone.` : p.why === "clock" ? "The clocks of the phone and the desktop are too far apart." : p.why === "network" ? `${t.desktop} doesn't let this phone in over this network.` : `${t.desktop} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${t.desktop}.`;
    case "access": return `This phone's access to ${t.desktop} doesn't include it. Use the command's row in Mystical on ${t.desktop}.`;
    case "not_found": return "That chat isn't there any more, or this phone may not see it.";
    case "pending": return `An earlier answer about this command may still arrive on ${t.desktop}, until ${t.clock(p.until)}. Nothing more is sent about it before that.`;
    case "over": case "unsafe": case "left": return p.message;
    case "desktop": return `${t.desktop} gave an answer this app can't read.`;
    case "conflict": case "invalid": case "unavailable": case "queue": case "declined": return `${t.desktop} didn't take it. Nothing changed.`;
  }
}

/** For what can't be done from here. The desktop has both on the command's own row. */
export const onDesktop = (t: At): string[] => [
  `Open Mystical on ${t.desktop} and this chat.`,
  "Find the row that says the background command is running. It is in the turn that started it.",
  "If you want to stop it, look at the chat's folder and its queue first. What waits there can start when the turn has ended.",
  "Press Stop there, or tick the line under it that prompts the agent if nothing finishes.",
];
