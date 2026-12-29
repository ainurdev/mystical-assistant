/** Every sentence the native parts say. Read from the desktop at 89bc66d1 and docs/rivendell.md there. */
import type { Problem } from "../node/index.ts";
import { FRESH_S, type Contact, type HostedRun, type HostedState } from "./hosted.ts";
import { returnedLine } from "./said.ts";
import type { SentMark, SentRuns } from "./sent.ts";

export type Tone = "quiet" | "ok" | "care" | "bad" | "info";
export interface Said { text: string; tone: Tone }

/** Two clocks that may be two minutes apart, so nothing finer than minutes. */
export function ageWords(at: number, now: number): string {
  const m = Math.floor(Math.max(0, now - at) / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : m < 2880 ? "a day ago" : `${Math.floor(m / 1440)} days ago`;
}
export function problemWords(p: Problem, desktop: string): string {
  switch (p.kind) {
    case "wrong_machine": return `Another machine answers at ${desktop}'s address.`;
    case "address": return `${desktop}'s address needs a look, under its connection.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} doesn't let this phone in now.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `This phone's access on ${desktop} no longer includes this.`;
    default: return `${desktop} doesn't answer.`;
  }
}

// ── A teammate's run on a shared Mac ─────────────────────────────────────────

/** In place of the chat's title, which is the asker's own words. */
export function hostedTitle(r: HostedRun): string {
  const what = [r.repo?.split("/").pop(), r.pr !== null ? `#${r.pr}` : null].filter(Boolean).join(" ");
  return `A teammate's device run${what ? ` · ${what}` : ""}`;
}
export function hostedWords(state: HostedState, r: HostedRun, desktop: string): Said {
  const who = r.by ?? "The teammate";
  switch (state) {
    case "running": return { tone: "info", text: `Running on ${desktop}` };
    case "last_seen_running": return { tone: "care", text: "No end on record when last read. How it stands now isn't known." };
    case "no_end": return { tone: "care", text: `No end on record, and ${desktop} doesn't list it as running. After a restart it can take a moment to pick a run up again.` };
    case "done": return { tone: "ok", text: `Finished. ${desktop} hands the report back to ${r.by ?? "the teammate"}. This doesn't say what the test found.` };
    case "failed": return { tone: "bad", text: `Failed. ${who} gets it back as failed. After a restart of ${desktop} that can wait until it is connected again.` };
    case "stopped": return { tone: "bad", text: `Stopped by the owner of ${desktop}. ${who} gets it back as failed.` };
    case "cancelled": return { tone: "quiet", text: "Cancelled in Rivendell. No report goes back." };
    case "other": return { tone: "care", text: "Ended in a way this app has no word for. Look on the desktop." };
    case "elsewhere": return { tone: "quiet", text: `This run is on another desktop. ${desktop} only lists a copy, which doesn't say how it stands. Look at it on the desktop it runs on.` };
  }
}
/** Where it comes from and how old it is. */
export function sourceWords(c: Contact, desktop: string, now: number): Said {
  const age = c.readAt === null ? "at a time this phone doesn't know" : ageWords(c.readAt, now);
  const from = `From ${desktop}'s chat list, read ${age}.`;
  if (c.problem) return { tone: "bad", text: `${problemWords(c.problem, desktop)} ${from}` };
  if (c.saved) return { tone: "care", text: `${desktop} has just restarted and answered with the list it had saved. ${from}` };
  return { tone: c.readAt !== null && now - c.readAt <= FRESH_S ? "quiet" : "care", text: from };
}
export function hostedFacts(r: HostedRun, desktop: string, now: number): [string, string][] {
  if (r.copyOf !== null) return [["Listed by", desktop]];
  return ([
    ["Runs on", desktop],
    ["Asked by", r.by ?? "Not in a form this app shows"],
    ["Repository", r.repo], ["Pull request", r.pr !== null ? `#${r.pr}` : null], ["Commit", r.commit], ["Task", r.task],
    ["Started", r.started !== null ? ageWords(r.started, now) : null],
    ["Ended", r.end ? "When isn't in the list" : null],
    ["Rivendell connection", r.connection ? `${r.connection}. Its name is on ${desktop}, under Settings, Integrations` : "Not known"],
    ["Run", r.run ?? "Its number isn't known"],
  ] as [string, string | null][]).filter((f): f is [string, string] => !!f[1]);
}
/** Not shown for a copy: which desktop runs it isn't this one's to explain. */
export const hostedEffects = (desktop: string): string[] => [
  `It uses the Claude account picked on ${desktop} for device runs, and counts against that account's limits.`,
  "It runs the teammate's code as a separate hidden user, which can't read the owner's home folder or keychain. It can reach the internet, and other services that computer offers itself.",
  "The next run a teammate sends starts by itself. Nobody is asked each time while sharing is on.",
  `Its steps stay on ${desktop} for about 7 days. They can hold the teammate's code and the values of its .env files, so this phone doesn't open them.`,
];
export const hostedSteps = (desktop: string, live: boolean): string[] => [
  `On ${desktop}, open the Plugins tab of the left sidebar and pick the run under DEVICE RUNS to watch it.`,
  ...(live ? ["STOP RUN under it asks first. The teammate then gets the run back as failed."] : []),
  "To share no longer: Settings, Integrations, Rivendell, SHARE THIS DEVICE. A run that goes on isn't stopped by that.",
];
export const hiddenWords = (why: "not_known" | "no", desktop: string): string =>
  why === "no" ? `A teammate's run on ${desktop} is shown only to a phone with full access there.` : `${desktop} hasn't said yet what this phone may see.`;

// ── The runs a chat asked for ────────────────────────────────────────────────

export function markWords(m: SentMark): Said {
  if (m.k === "returned") {
    return { tone: m.end === "failed" ? "bad" : m.end === "done" ? "ok" : m.end ? "quiet" : "care", text: `${returnedLine(m)}${m.waits ? ". The chat's agent hasn't read it yet" : ""}` };
  }
  const run = m.k === "asked";
  switch (m.state) {
    case "going": return { tone: "info", text: run ? "Being asked for now. The code may already be on its way" : "Being called off now" };
    case "answered": return { tone: "quiet", text: run ? "Asked for. Whether it was sent isn't recorded" : "Asked to call one off. Whether it was isn't recorded" };
    case "failed": return { tone: "care", text: run ? "The request broke off. A run may still have been sent" : "The request broke off. The run may go on" };
    case "no_answer": return { tone: "care", text: run ? "Asked for, with no answer on record. A run may have been sent" : "Asked to call one off, with no answer on record" };
  }
}
export const markTitle = (m: SentMark): string => (m.k === "returned" ? (m.waits ? "Came back, waits in the queue" : "Came back") : m.k === "asked" ? "Test asked for" : "Asked to call off");
/** One line for the chat, or null when it has nothing to say. It never counts what is still out: that isn't known. */
export function sentSummary(s: SentRuns): string | null {
  const asked = s.marks.filter((m) => m.k === "asked").length, back = s.marks.filter((m) => m.k === "returned").length;
  if (!asked && !back) return null;
  return [asked ? `${asked} asked for` : "", back ? `${back} came back` : ""].filter(Boolean).join(", ") + (s.partial ? ", in what is loaded" : "");
}
export const sentLimits = (desktop: string): string[] => [
  "The chat doesn't record a run's number, its Rivendell connection, or that a Mac took it. So a run that came back can't be matched to a request here.",
  "A run this chat called off itself never comes back to it.",
  `Runs go on without this phone and through a restart of ${desktop}. One that ended meanwhile is handed back when ${desktop} is connected to Rivendell again.`,
];
export const sentEffects = (desktop: string): string[] => [
  "It sends the code of the chat's folder, with changes that aren't committed and new files.",
  "It sends .env files too: all of them at the top of the project, also ignored ones, and any deeper ones that Git doesn't ignore. The owner of that Mac can read them for about 7 days.",
  "The test runs on a teammate's Mac, under its owner's Claude account.",
  `Its report and pictures go to the Rivendell task and into the pull request, which ${desktop} changes with its own GitHub login. Then the report goes into this chat as a new message, and the agent here goes on with it by itself.`,
];
export const sentSteps = (desktop: string): string[] => [
  `The report and pictures are in this chat on ${desktop}.`,
  "To call a run off, ask this chat's agent there. Rivendell shows what is still out.",
];

/** Beside the card that asks to allow it. The desktop's own card names none of this. */
export const sendCardWords = (desktop: string): string[] => ["Allowing this sends a project to a teammate's Mac.", ...sentEffects(desktop)];
