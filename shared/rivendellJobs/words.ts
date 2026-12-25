/** What the panel says. Every sentence is ours: a sender's words appear as a title and nowhere else. */
import type { Problem } from "../node/index.ts";
import { laneOf, type Board, type Job, type Lane } from "./board.ts";
import { kindOf } from "./kinds.ts";
import type { Why } from "./wire.ts";

export const LANE_NAMES: Record<Lane, string> = { needs: "Needs you", runs: "Running", waits: "Waiting its turn", look: "Ended, needs a look", ended: "Ended" };
export type Tone = "care" | "bad" | "ok" | "quiet";

const WHY: Record<Exclude<Why["of"], "person">, string> = {
  checkout: "The desktop has no checkout of that repository.",
  busy: "Its chat was busy, so no agent could start.",
  time: "It ran out of time and was stopped.",
  silent: "The agent said nothing for too long and was stopped.",
  unanswered: "Its question wasn't answered in time.",
  empty: "The agent ended without an answer.",
  refused: "Rivendell couldn't use the answer.",
  done: "Rivendell stopped it: the task was done.",
  gone: "Rivendell stopped it: the task left the board.",
  declined: "It was declined on the desktop.",
  bridge: "Mystical itself failed on it.",
  other: "This app doesn't show the reason, because it can hold parts of a log. The desktop shows it under the job's chat.",
};
const roundsWords = (n: number): string => `The pull request's checks are still red after ${n} ${n === 1 ? "round" : "rounds"} of fixes. The desktop has stopped trying, so a person has to go on.`;

/** One line for a row. */
export function stateWords(j: Job): { text: string; tone: Tone } {
  switch (j.state) {
    case "offered": return { text: "A teammate's job. Runs only after a yes on the desktop", tone: "care" };
    case "queued": return { text: "Waits its turn, then starts by itself", tone: "quiet" };
    case "waiting": return { text: "Waiting. Not known whether it starts by itself", tone: "care" };
    case "question": return { text: "Its agent asked you something", tone: "care" };
    case "approval": return { text: "Its agent waits for your approval", tone: "care" };
    case "running": return { text: "At work", tone: "ok" };
    case "between": return { text: "Taken, not finished. No agent works on it right now", tone: "quiet" };
    case "left": return { text: "No longer waiting. Not known why", tone: "quiet" };
    case "sent": return { text: "Rivendell has the answer", tone: "ok" };
    case "failed": return { text: "Failed", tone: "bad" };
    case "person": return { text: "Failed. Needs a person", tone: "care" };
    case "unreported": return { text: "Done, but Rivendell never got the answer", tone: "care" };
    case "open": return j.chat === "asks" ? { text: "Its chat waits for you", tone: "care" } : j.chat === "works" ? { text: "Its chat is at work", tone: "ok" } : { text: "No end on record", tone: "quiet" };
  }
}

/** What that state means here, in full. */
export function meaning(j: Job, desktop: string): string[] {
  const again = "A question or approval is answered on its own card in the chat, not here. The agent then goes on with the same access.";
  const more = (["sent", "failed", "person", "unreported"].includes(j.state) && (j.chat === "asks" || j.chat === "works")) ? [`Its chat is ${j.chat === "asks" ? "waiting for you" : "at work"} again since then. That doesn't change what Rivendell got.`] : [];
  switch (j.state) {
    case "offered": return ["A teammate's job, open to every Mystical that is connected there. It never starts by itself.", "Another machine may take it first. Then it doesn't run here, and it may stay on this list for a while."];
    case "queued": return [
      j.kind === "device-run" ? "It starts by itself when the test before it is over. Nobody is asked."
        : `It starts by itself when nothing else runs on this connection, also when nobody answers. Your own chats and other connections don't hold it up.`,
      "It isn't waiting for permission."];
    case "waiting": return [`${desktop} didn't say whose job this is, so this app can't tell whether it starts by itself.`];
    case "question": case "approval": return ["The job runs, and stands still until you answer.", again];
    case "running": return [`Its chat on ${desktop} is at work: its agent, or helpers, background work or checks that the agent waits for.`];
    case "between": return [j.kind === "impl" ? `${desktop} has the job. It may be watching the pull request's checks, and can start the agent again when they are red.` : `${desktop} has the job. It may be preparing it or handing in the answer.`, "This isn't finished until an end is on record."];
    case "left": return ["It was waiting the last time this app looked. It may be starting, or it was dismissed, withdrawn, or taken by another machine. The desktop doesn't say which."];
    case "sent": return ["The agent finished and Rivendell took the answer. That says nothing about whether the work is right.", ...more];
    case "failed": return [WHY[j.why && j.why.of !== "person" ? j.why.of : "other"], ...more];
    case "person": return [roundsWords(j.why?.of === "person" ? j.why.rounds : 0), ...more];
    case "unreported": return [`The answer is in its chat on ${desktop}. In Rivendell the job can still look open.`, ...more];
    case "open": return [
      j.chat === null ? "No end was written down. This phone's access doesn't show whether it still runs."
        : j.chat === "asks" ? `The desktop no longer counts this as a running job, but its chat waits for you. ${again}`
          : j.chat === "works" ? "The desktop no longer counts this as a running job, but its chat is at work. A restart can cause that."
            : "Its chat is at rest and no end was written down. It may have been cut off, or be older than these records."];
  }
}

/** What its agent may do on the desktop. */
export function accessWords(j: Job): string {
  const k = kindOf(j.kind);
  if (!k) return "This app doesn't know this kind of job, so it can't say what it may do. Look at it on the desktop.";
  if (k.access === "none") return "Its agent has no tools: it only reads what it was sent and writes an answer.";
  if (j.kind === "device-run") return "It runs as a separate user on that Mac, with every tool allowed there.";
  if (j.outside) return "It holds a client's words, so its agent runs locked: in a sandbox, without network.";
  const all = "Its agent may use every tool without asking, with this desktop's own logins.";
  return k.access === "either" && !j.chatId ? `${all} If the task came from a client's words, it runs locked instead. The desktop learns that only when it takes the job.` : all;
}

export const WHY_NOT_HERE = "This app can't accept or reject it. The desktop doesn't tell a phone who asked, which folder it would use or whether it would run locked, and it can't tie a yes to what you saw.";

/** Where a person decides, for a job that still waits. Null: there is nothing to decide. */
export function steps(j: Job, desktop: string): string[] | null {
  if (j.kind === "device-run" || !["offered", "queued", "waiting"].includes(j.state)) return null;
  return [
    `On ${desktop}, open Mystical and pick Plugins in the left sidebar. Waiting jobs are at the top, under QUEUE.`,
    "Point at the job. ACCEPT starts it there, now. REJECT asks first.",
    `If ${desktop} sends to Telegram, the same question is there, with Approve and Dismiss.`,
  ];
}
export const acceptMeans = (j: Job): string[] => [
  j.offered ? "Accepting runs a teammate's job with that desktop's accounts, so what it makes carries its owner's name." : "Accepting starts it next to what runs now.",
  "Accepted means asked for. If another machine has the job by then, nothing runs, and nothing says so.",
  "The first answer counts. A second one, from another screen or phone, does nothing.",
  j.offered ? "Rejecting a teammate's job only takes it off this desktop. Other machines can still run it." : "After a reject, Rivendell asks whoever requested it what to do next.",
];

/** Pictures, recordings and links that a kind can have. Said, never fetched. */
export function evidenceWords(j: Job): string | null {
  if (!j.chatId) return null;
  switch (j.kind) {
    case "impl": return j.outside ? "A locked run takes no pictures." : "Before and after pictures, if it made any, are on the pull request and the task. This app doesn't load them.";
    case "review": case "conflict": return "The pull request is in the desktop's chat bar. This app doesn't open links from a job.";
    case "video": case "meeting-notes": return "This app doesn't load recordings or pictures from them.";
    case "design-build": return "The page it built is in Rivendell. This app doesn't load it.";
    default: return null;
  }
}

/** What the list can't tell, so that a short one isn't taken for a quiet day. */
export function gaps(b: Board, desktop: string): string[] {
  return [
    b.queue === "access" ? `What waits and what runs needs full access to ${desktop}, and this phone has less. Below are only the jobs that have a chat. Its owner can change the access there, under Settings, Nodes.`
      : b.queue === "missing" ? `${desktop} has no Rivendell plugin, or an older Mystical. It is under Settings, Integrations there.` : "",
    b.saved ? `${desktop} has just started and sent the list it had saved. It may be old.` : "",
    b.unread ? `${b.unread} ${b.unread === 1 ? "job" : "jobs"} in the queue couldn't be read by this app. Look on ${desktop}.` : "",
    b.elsewhere ? `${b.elsewhere} more ${b.elsewhere === 1 ? "belongs" : "belong"} to another machine that ${desktop} only lists. Pair with that one to see ${b.elsewhere === 1 ? "it" : "them"}.` : "",
  ].filter(Boolean);
}
export const connectionNote = (desktop: string): string => `Whether ${desktop} is connected to Rivendell isn't shown here. While it isn't, new jobs wait in Rivendell and are missing from this list. See Settings, Integrations there.`;
export const waitingOn = (b: Board): number => b.jobs.filter((j) => laneOf(j) === "needs").length;

export function sayProblem(p: Problem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": case "uncertain": return `${desktop} doesn't answer.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `${desktop}'s address needs a look, under its connection.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `This phone may not read ${desktop}'s chats, so it can't show its jobs. Its owner can change that there, under Settings, Nodes.`;
    case "not_found": return `That chat isn't on ${desktop} any more.`;
    case "conflict": return "That chat isn't this job's any more. Look at the list again.";
    case "invalid": case "desktop": return `${desktop} couldn't answer that.`;
  }
}
/** After these, what was read before isn't ours to show any more. */
export const endsAccess = (p: Problem): boolean => ["access", "refused", "not_paired", "wrong_machine", "address"].includes(p.kind);
/** Seconds against seconds. The desktop's clock may be up to two minutes off, so nothing finer than minutes. */
export function ageWords(at: number, now: number): string {
  const m = Math.floor(Math.max(0, now - at) / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : m < 2880 ? "a day ago" : `${Math.floor(m / 1440)} days ago`;
}
