/** What the bell says. Never a desktop's `title` or `body`, a `message` from below, or a kind's raw name. */
import type { Act, NoChat, NoticeProblem } from "./book.ts";
import type { Notice, State } from "./feed.ts";

/** Kinds of bridge/notices.py CATALOG at 89bc66d1, without those that wait on you and the updates. The second word: where the rest of it is, there. */
const KINDS: Record<string, readonly [says: string, there?: string]> = {
  done: ["Finished"], goal_met: ["Goal met"], council_passed: ["Council passed"], failed: ["Failed"], agent_note: ["The agent has a message"],
  parked: ["Paused at a usage limit"], resumed: ["Carrying on"], retrying: ["Trying again"], waiting: ["Waiting"], started: ["Started"], tickets: ["Its parts stopped"],
  rv_started: ["Rivendell job started", "Settings, Plugins"], rv_ended: ["A teammate's run ended", "Settings, Plugins"], rv_held: ["Rivendell job held", "its bell"],
  rv_dismissed: ["Rivendell job dismissed", "Settings, Plugins"], rv_done: ["Rivendell job done", "Settings, Plugins"], rv_brief: ["Meeting brief ready", "its bell"],
  rv_health: ["Client health scored", "its bell"], rv_failed: ["Rivendell job failed", "Settings, Plugins"], rv_refused: ["Rivendell job refused", "Settings, Plugins"],
  rv_link: ["Rivendell link down", "Settings, Plugins"], rv_link_back: ["Rivendell link back", "Settings, Plugins"],
  team_in: ["From a teammate", "the Team tab"], pr_failing: ["Pull request checks failing", "its bell"], pr_changes: ["Changes asked on a pull request", "its bell"],
  move_done: ["Move finished", "Settings, Move"], move_failed: ["Move failed", "Settings, Move"], panel_down: ["Mini App can't be reached", "its bell"],
  styled: ["Projects styled", "Settings, Projects"], style_failed: ["Styling failed", "Settings, Projects"], weekly: ["Weekly report", "its bell"], saver_trial: ["Saver trial done", "its bell"],
  call_lag: ["An Osanwe call lagged", "its bell"], call_blind: ["Calls can't be checked", "its bell"],
};
const kindOf = (kind: string) => (Object.hasOwn(KINDS, kind) ? KINDS[kind]! : null);
export const sayKind = (kind: string): string => kindOf(kind)?.[0] ?? "Something this app doesn't know yet";
export const STATE: Record<State, string> = { new: "New", read: "Read", unknown: "Not known if read", expired: "Expired" };

/** Under a notice that doesn't open: why, and where to go instead. */
export function sayWhere(n: Notice, why: NoChat, state: State, desktop: string): string {
  if (state === "expired") return `${desktop} keeps a notice for 7 days, so it's gone there.`;
  switch (why) {
    case "read_only": return `A teammate's chat, to read only. Open it on ${desktop}.`;
    case "gone": return `Its chat isn't in ${desktop}'s list now. It may be archived.`;
    case "unclear": return `More than one chat there has its id. Open it on ${desktop}.`;
    case "later": return "Read the notices again to open its chat.";
    case "none": return `On ${desktop}, see ${kindOf(n.kind)?.[1] ?? "its bell"}.`;
  }
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const clock = (ms: number): string => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const day = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
export const isToday = (at: number | null, now: number): boolean => at !== null && day(new Date(at * 1000)) === day(new Date(now * 1000));
/** By this phone's clock. A time of day, not "2 h ago": it stays true in a copy from before. */
export function sayWhen(at: number | null, now: number): string {
  if (at === null || at > now + 300) return "Time not known";
  const d = new Date(at * 1000), back = day(new Date(now * 1000)) - day(d);
  return `${back <= 0 ? "Today" : back === 1 ? "Yesterday" : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`} ${clock(at * 1000)}`;
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const JOB: Record<string, string> = { review: "PR review", impl: "Implementation", conflict: "Conflict", "design-build": "Design build", "code-wiki": "Code wiki", todolist: "To-do list", taskdesc: "Task description",
  changelog: "Changelog", news: "Newspaper", deck: "Deck draft", video: "Video transcript", "meeting-notes": "Meeting notes", "project-summary": "Project summary", "meeting-brief": "Meeting brief", "device-run": "Device run" };
const took = (s: number): string => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
/** Its second line: what the notice is about, from facts alone. Without one, what sort of thing it is. */
export function sayAbout(n: Notice): string {
  const f = n.fact, what = f.pr ? `Pull request ${f.pr}` : f.job ? JOB[f.job]! : f.shared ? `A ${f.shared}` : f.project ? `A chat in ${f.project}`
    : n.kind.startsWith("rv_") ? "Rivendell" : n.kind === "team_in" ? "Something shared" : n.chat ? "A chat" : "Mystical";
  return f.took ? `${what}, took ${took(f.took)}` : what;
}
/** Which of several that would read the same, newest first. */
export function sameLooking(rows: readonly Notice[], now: number): ReadonlyMap<number, string> {
  const by = new Map<string, number[]>(), out = new Map<number, string>();
  for (const n of rows) { const k = [sayKind(n.kind), sayAbout(n), sayWhen(n.at, now)].join("|"); by.set(k, [...(by.get(k) ?? []), n.id]); }
  for (const ids of by.values()) if (ids.length > 1) ids.forEach((id, i) => out.set(id, `${i + 1} of ${ids.length} like this`));
  return out;
}
export const sayEarlier = (n: number): string => (n ? `${count(n, "earlier notice", "earlier notices")} about the same` : "");

export function sayProblem(p: NoticeProblem, desktop: string): string {
  switch (p.kind) {
    case "access": return `${desktop} shows its notices only to a device that may do everything there. Raise this phone's access on ${desktop}, in Settings, Nodes.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to see its notices.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
      : p.why === "clock" ? `The clocks of ${desktop} and this phone are too far apart.` : `${desktop} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "wrong_machine": return `Another machine answers at the address of ${desktop}. Nothing was read from it.`;
    case "address": return `The address of ${desktop} needs checking.`;
    case "unavailable": return `This version of Mystical on ${desktop} has no notices for the phone.`;
    case "unreachable": return `${desktop} doesn't answer.`;
    case "changed": return `The notices changed on ${desktop} meanwhile. Nothing was marked. Look at them again.`;
    case "stopped": return "You left before anything was sent. Nothing was marked.";
    case "nothing": return `Nothing is unread on ${desktop} now.`;
    case "conflict": return "An earlier request has no answer yet. See how it ended first.";
    default: return `${desktop} couldn't give its notices.`;
  }
}

/** What marking read does. All of it stands above the button. */
export const effects = (n: number, desktop: string): string[] => [
  `${n === 1 ? "This notice becomes" : `These ${n} notices become`} read on ${desktop}, for everyone who uses it: every browser and app that shows its bell.`,
  "It can't be undone.",
  "Nothing else changes. No chat is answered, and Telegram messages stay as they are.",
];
export function ending(a: Act, desktop: string): { title: string; body: string; tone: "ok" | "bad" | "care" | "quiet" } {
  const asked = a.ids.length;
  switch (a.phase) {
    case "sending": return { title: "Marking as read", body: `Asking ${desktop}…`, tone: "quiet" };
    case "done": return { title: "Marked as read", tone: "ok", body: a.n >= asked ? `${count(asked, "notice is", "notices are")} read on ${desktop}.` : `${desktop} marked ${a.n} of ${asked}. The rest had been read or removed there first.` };
    case "failed": return { title: "Nothing was marked", body: sayProblem(a.problem, desktop), tone: "bad" };
    case "unsure": return { title: "Not known if it was marked", tone: "care", body: a.looking ? `Reading ${desktop}'s bell…`
      : a.left === null ? `${desktop} didn't answer. It wasn't sent again. Look at the bell to see how it is now.`
        : a.left === 0 ? `None of them is unread on ${desktop} now.` : `${count(a.left, "is", "are")} still unread on ${desktop}. The request may still arrive.` };
  }
}
