/** What the screens say. English, as the desktop is. Names a newer desktop makes up show as they came. */
import { CLAUDE_MODES } from "../node/index.ts";
import type { Act } from "./desk.ts";
import type { As, Ask, Fallback, FlowProblem, Plan, Runs, Wake } from "./ask.ts";
import type { ChatPlan, Council, Flow, FlowSetting, GitSays, Goal, PartRow, PartSet, SpinRow, Task } from "./wire.ts";
import { stepsLeft, waitsFor } from "./client.ts";

export const cap = (x: string): string => x.charAt(0).toUpperCase() + x.slice(1);
const pick = (of: Readonly<Record<string, string>>, k: string): string => (Object.hasOwn(of, k) ? of[k]! : cap(k));
export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

const FLOWS: Record<string, string> = { ask: "Just ask", one: "One skill" };
export const flowName = (path: string): string => { const id = path.replace(/-here$/, ""); return pick(FLOWS, id); };
const ABOUT: Record<string, string> = {
  build: "Grills the plan, splits it into parts, builds and reviews them.", fix: "Finds the cause and fixes it, then reviews the fix.",
  design: "Grills, then draws it for your approval before any part is built.", refactor: "Changes how it is built and keeps what it does.",
  ship: "Checks the work and gets it out.", ask: "Answers, and changes nothing by plan.",
};
export const flowAbout = (f: Pick<FlowSetting, "id" | "about">): string => f.about || (Object.hasOwn(ABOUT, f.id) ? ABOUT[f.id]! : "");
const STEPS: Record<string, string> = { grill: "Grill the plan", spec: "Write the spec", tickets: "Split into parts", build: "Build the parts", "build-here": "Build it here", merge: "Merge the parts", review: "Review", retro: "Look back", audit: "Look for what can go", design: "Design it", improve: "Find what to improve", diagnose: "Find the cause and fix it", ship: "Ship it", answer: "Answer" };
export const stepName = (x: string): string => pick(STEPS, x);

export type StepLook = "done" | "skipped" | "now" | "next" | "later";
/** Every step with where it stands. `busy`: a turn runs. */
export function stepsOf(f: Flow, busy: boolean | null): { step: string; look: StepLook; who: "you" | "auto" }[] {
  const left = stepsLeft(f);
  return f.stations.map(([step, , who]) => ({ step, who, look: f.skipped.includes(step) ? "skipped" : f.done.includes(step) ? "done" : step !== left[0] ? "later" : busy || f.next?.started ? "now" : "next" }));
}
export function flowLine(f: Flow, busy: boolean | null): string {
  if (f.end) return `${flowName(f.path)} ended`;
  const all = f.stations.length, left = stepsLeft(f), step = left[0];
  if (!step) return flowName(f.path);
  return `${flowName(f.path)}, step ${all - left.length + 1} of ${all}: ${stepName(step)}${busy || f.next?.started ? "" : busy === false ? ", waits" : ""}`;
}
export const pickedBy = (by: string): string => (by === "you" ? "You picked it." : by === "guess" ? "The desktop's prompt box guessed it from what was typed." : by === "claude" ? "Claude picked it." : by ? `Picked by ${by}.` : "");

const PARTS: Record<string, string> = { queued: "Waits its turn", running: "At work", done: "Done", fix: "Needs you: it stopped", missing: "Needs you: it isn't there", yours: "Yours to do", retry: "Trying again" };
export const partWords = (p: PartRow): string => `${pick(PARTS, p.status)}${p.status === "queued" && p.blocked_by.length ? `, after ${p.blocked_by.map((x) => `#${x}`).join(" and ")}` : ""}${p.why ? `. ${p.why}` : ""}`;
const SETS: Record<string, string> = { approve: "Waits for your yes", building: "Being built", merging: "Being merged", merged: "Merged", fix: "Needs you: the merge stopped", stopped: "Stopped" };
export const setWords = (t: PartSet): string => pick(SETS, t.status) + (t.error ? `. ${t.error}` : "");

export function councilWords(c: Council): string {
  const score = c.score === null ? "" : `, ${c.score.toFixed(1)} of ${c.bar.toFixed(1)}`;
  switch (c.status) {
    case "idle": return c.material ? `Not reviewed yet: ${many(c.material.files, "file")} changed` : c.material === null ? "Nothing to review" : "Not reviewed yet";
    case "reviewing": return `Reviewing, round ${c.round} of ${c.max_rounds}`;
    case "fixing": return `Fixing what they found, round ${c.round} of ${c.max_rounds}`;
    case "passed": return `Passed in ${many(c.rounds.length, "round")}${score}`;
    case "stopped": return `Stopped${score}${c.reason ? `: ${c.reason}` : ""}`;
    default: return cap(c.status);
  }
}
export const SEV = { must: "Must fix", should: "Should fix", nit: "Small thing" } as const;
export const goalWords = (g: Goal, turns = 10): string => (g.state === "active" ? `Working on it, turn ${g.iter} of ${turns}` : g.state === "complete" ? "Met" : g.state === "blocked" ? "Needs you" : cap(g.state)) + (g.note ? `. ${g.note}` : "");
export const planWords = (p: ChatPlan): string => { const live = p.steps.filter((x) => x.status !== "skipped"); return `${live.filter((x) => x.status === "completed").length} of ${many(live.length, "step")} done`; };

export const GROUPS: readonly (readonly [Task["group"], string])[] = [["needs", "Needs you"], ["building", "Building"], ["next", "Up next"], ["done", "Done"]];
export function taskWords(t: Task, items: readonly Task[]): string {
  const by = waitsFor(t, items), after = by.length ? `after ${by.map((x) => x.title).join(" and ")}` : t.after ? "after a task in another project" : "";
  if (t.state === "todo") return [t.armed ? `Starts by itself ${after || "soon"}` : after && `Waits, ${after}`, t.note].filter(Boolean).join(". ") || "Not started";
  if (t.state === "blocked") return t.note || t.now || "Needs you";
  return [t.now || pick({ doing: "Being built", review: "In review", done: "Done", dropped: "Dropped" }, t.state), t.parts?.length ? `${t.parts.filter((p) => p.status === "done").length} of ${many(t.parts.length, "part")} done` : ""].filter(Boolean).join(", ");
}
export const spinWords = (r: SpinRow): string => {
  if (r.repeat) return `On a list already: ${r.repeat.title}`;
  const at = r.live?.line || r.live?.state, name = r.project.split("/").pop();
  return { open: name ? `For ${name}` : r.clone ? "Not on this desktop yet" : "No project found", started: at || "Started", waiting: "Starts when the one before is done", parked: `On the list of ${name}`, failed: r.note || "Didn't start", cloning: "Being cloned" }[r.state as "open"] ?? cap(r.state);
};

export const modeName = (m: string | null): string => (m === null ? "Unknown" : CLAUDE_MODES.find((x) => x.id === m)?.label ?? m);
/** Apart from the mode on purpose: Bypass doesn't let an agent push, and Ask first doesn't stop one that may. */
export const gitWords = (g: GitSays | null): string => (!g ? "Not known" : pick({ off: "Agents don't commit or push", ask: "A commit or push asks first", commit: "Commits go through, a push asks", push: "Commits and pushes go through" }, g.level));
export function runWords(r: Runs): string {
  const who = r.where === "chat" ? "This chat's agent" : r.count === null ? "Agents in new chats" : r.count === 1 ? "An agent in a new chat" : `${r.count} agents in new chats`;
  const verb = r.where === "chat" || r.count === 1 ? "starts" : "start";
  return r.when === "now" ? `${who} ${verb} working at once.` : r.when === "after-turn" ? `${who} ${r.where === "chat" ? "gets to it when the running turn allows" : `${verb} when the running turn has ended`}.` : r.when === "waits" ? `${who} ${verb} by ${r.count === 1 ? "itself" : "themselves"} later, when what comes before is done.` : `${who} may start working because of this.`;
}
/** Whose login the work goes on. */
export function asWords(a: As | null, desktop: string): string {
  if (!a) return `${desktop} doesn't say which profile or login`;
  return `${cap(a.agent)}${a.profile ? `, profile “${a.profile}”` : ", no profile"}, ${a.account === null ? "login not told" : a.account ? `login “${a.account}”` : `${desktop}'s own login`}. It uses the files and git identity of ${desktop}.`;
}
/** The yes of its own: short enough to be read whole, with the reason under it. */
export const freeWords = (r: Runs, desktop: string): { label: string; why: string } => ({ label: "It may work without asking me", why: r.unread ? "Its parts are built unread, without another question." : r.mode === null ? `${desktop} doesn't say what mode it will run in, so it could run any command.` : `In ${modeName(r.mode)} it can run any command.` });
const MAY: Record<string, string> = {
  plan: "It may read and plan, and changes nothing.", default: "It asks before it changes a file or runs a command.", acceptEdits: "It may change files without asking.",
  auto: "It settles by itself what it asks you about.", bypassPermissions: "It may change any file and run any command without asking, and nothing of the flow holds it back: no step, no approval, no review.",
};
/** What a yes to a flow doesn't cover by itself. */
export const fallbackWords = (f: Fallback, desktop: string): { what: string; mode: string; label: string; why: string } => ({
  what: `If flows are switched off on ${desktop} at that very moment, no flow starts. It still says that it started, and runs exactly this as an ordinary prompt:`,
  mode: `${modeName(f.first)}, for that one turn. ${MAY[f.first] ?? "Nobody can say here what it may do."} ${f.later === f.first ? "That is this chat's own mode." : `After it the chat goes on in ${modeName(f.later)}.`}`,
  label: "Run my words even without the flow", why: `Once, in ${modeName(f.first)}. Leave it off, and nothing is sent.`,
});
export const wakeWords = (w: Wake): string => `“${w.title}” ${w.maybe ? "may start" : "starts"} by itself${w.kind ? ` as ${flowName(w.kind)}` : ""}: its Start was pressed before.`;

/** The title of the review page, and the word on its button. */
export function askWords(a: Ask): { title: string; go: string } {
  const t = (title: string, go: string) => ({ title, go });
  switch (a.do) {
    case "flow": return t(`Start ${flowName(a.flow)}${a.bold ? ", Bold" : ""}`, "Start it");
    case "offer": return t(a.seen.title || "Start the review", "Start review");
    case "step": return a.to ? t(`Go on to “${stepName(a.to)}”`, "Go on") : t("Skip what is left of this flow", "Skip the rest");
    case "next": return a.on ? t("Let its steps start by themselves", "Turn it on") : t("Wait for me before each step", "Turn it off");
    case "pass-review": return t("Go on without the review", "Skip the review");
    case "set": return t("Don't build these parts now", "Don't build");
    case "council": return { run: t("Review this chat's work", "Start review"), stop: t("Stop the review", "Stop it"), more: t("Two rounds more", "Go on"), side: t("Put this finding aside", "Put aside"), fix: t("Fix this finding", "Fix it"), advice: t("Send the advice to the agent", "Send it") }[a.act];
    case "goal": return { set: t("Set this goal", "Set goal"), edit: t("Change the goal", "Save"), clear: t("Clear the goal", "Clear it"), done: t("Mark the goal as met", "It's met"), keep: t("Keep going on this goal", "Keep going") }[a.act];
    case "plan": return { whole: t("Say this about the plan", "Send"), ask: t("Ask about this step", "Send"), sooner: t("Do this step sooner", "Ask for it"), skip: t("Skip this step", "Ask for it"), task: t("Copy this step to the work list", "Copy it") }[a.act];
    case "spin": return a.act === "start" ? t(`Start ${many(a.rows.length, "spin-off")}`, "Start") : t(`Park ${many(a.rows.length, "spin-off")}`, "Park");
    case "follow": return a.on ? t("Follow these spin-offs", "Follow") : t("Stop following these spin-offs", "Stop following");
    case "task-add": return t("Add this task", "Add it");
    case "task-edit": return t("Change this task", "Save");
    case "task-state": return { todo: t("Put this task back", "Put it back"), done: t("Mark this task as done", "It's done"), dropped: t("Drop this task", "Drop it") }[a.state];
    case "task-remove": return t("Remove this task", "Remove it");
    case "task-move": return t("Move this task", "Move it");
    case "task-start": return t(`Start this task as ${flowName(a.kind)}`, "Start it");
    case "refine": return t("Ask about this task", "Send");
    case "refine-use": return t("Use this suggestion", "Use it");
    case "setting": return t("Change this for the whole desktop", a.change.to ? "Turn it on" : "Turn it off");
  }
}
/** For what ends or removes something: the button is drawn as such. */
export const isEnding = (a: Ask): boolean => a.do === "task-remove" || a.do === "pass-review" || (a.do === "step" && !a.to) || (a.do === "goal" && a.act === "clear") || (a.do === "council" && a.act === "stop") || (a.do === "task-state" && a.state === "dropped");
/** The thing itself, for the review page. */
export function subjectOf(p: Plan): string {
  const a = p.ask;
  switch (a.do) {
    case "flow": return a.prompt;
    case "offer": return a.seen.detail;
    case "goal": return "text" in a ? a.text : a.seen.objective;
    case "plan": return "text" in a ? a.text : a.seen.steps.find((x) => "step" in a && x.id === a.step)?.title ?? "";
    case "set": return Object.entries(a.seen.tickets).map(([n, x]) => `#${n} ${x.title}`).join("\n");
    case "council": return a.seen.to_fix.find((x) => x.id === a.key)?.title ?? "";
    case "spin": return a.seen.rows.filter((r) => a.rows.includes(r.n)).map((r) => `${r.title}, as ${flowName(r.flow)} in ${r.project.split("/").pop()}`).join("\n");
    case "task-add": case "task-edit": return a.title;
    case "refine": return a.text;
    case "refine-use": return a.seen.refine?.messages[a.at]?.proposal?.title ?? "";
    case "task-state": case "task-remove": case "task-move": case "task-start": return a.seen.title;
    case "setting": return settingWords(a.change);
    case "step": case "next": case "pass-review": return flowName(a.seen.path);
    case "follow": return "";
  }
}
/** An offered review sends the agent's own words from before. A person reads all of them first: they can tell it to change files. */
export const toldOf = (p: Plan): string => (p.ask.do === "offer" ? p.ask.seen.prompt : "");
export const REVIEWS_NOW = "The agent reviews the files as they are when it starts. They can have changed since it offered this.";
/** What the last look before a yes can stop. For an offered review the desktop looks once more, after it has the message: by then something was sent. */
export const lastLook = (p: Plan, desktop: string): string => p.ask.do === "offer"
  ? `${desktop} is read once more when you press. If the offer, the chat's last turn or its settings changed since you looked, nothing is sent. If ${desktop} finds such a change only once it has the message, the agent doesn't start, but the message can show in the chat with an error. Changed files alone don't stop a review.`
  : `${desktop} is read once more when you press, and nothing is sent if this has changed.`;
export function settingWords(c: Extract<Ask, { do: "setting" }>["change"]): string {
  if (!("flow" in c)) return { on: "Flows", autopick: "The desktop picks a flow as you type", smartzone: "Steps start with a fresh context" }[c.key];
  return `${flowName(c.flow)}: ${c.key === "step" ? `the step “${stepName(c.step)}”` : { on: "offered", next: "its next step starts by itself", tickets: "builds in parts", approve: "asks before it builds the parts" }[c.key]}`;
}

export function sayProblem(p: FlowProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached. Nothing was changed.`;
    case "uncertain": return `No answer came from ${desktop}, so nobody knows whether it was done.`;
    case "wrong_machine": return `Another machine answered in place of ${desktop}. Nothing was sent.`;
    case "address": return `The saved address of ${desktop} needs a look first.`;
    case "refused": return p.why === "unpaired" ? `${desktop} doesn't know this phone any more.` : `${desktop} didn't let this phone in.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `Flows, goals and work lists need full access on ${desktop}. This phone has less. Its owner can change that in Settings, Paired devices.`;
    case "off": return `The experimental features are off on ${desktop}. Work lists, plans and spin-offs come with them. Turn them on in its Settings.`;
    case "unavailable": return p.why === "app" ? `This app can't do that yet: ${p.message}.` : `${desktop} doesn't have this yet. Update Mystical there.`;
    case "not_found": return "That chat isn't there any more.";
    case "desktop": return `${desktop} couldn't read it. ${p.message}`;
    default: return p.message;
  }
}
/** For a suggested command. Asking changes nothing there, so a lost answer leaves nothing to look after. */
export const saySuggestProblem = (p: FlowProblem, desktop: string): string =>
  p.kind === "uncertain" ? `No answer from ${desktop} that this app can read. Your words may have arrived. Nothing was started by them, and nothing is sent again by itself.` : sayProblem(p, desktop);
/** How something ended, and whether that needs a person. */
export function actWords(a: Act): { text: string; tone: "quiet" | "care" | "bad" } {
  const what = askWords(a.plan.ask).title;
  if (a.phase === "sending") return { text: `Sending: ${what}`, tone: "quiet" };
  if (a.phase === "done") return a.done.notes.length ? { text: `${what}. ${a.done.notes.join(" ")}`, tone: "care" } : { text: `Done: ${what}`, tone: "quiet" };
  if (a.phase === "failed") return { text: `${what}: ${sayProblem(a.problem, a.plan.desktop)}`, tone: "bad" };
  if (a.looking) return { text: `Looking on ${a.plan.desktop}: ${what}`, tone: "quiet" };
  const f = a.fate;
  return { tone: "care", text: !f ? `${what}: no answer came from ${a.plan.desktop}. It may have been done. Look before you try again.` : f.state === "looks_done" ? (f.notes?.length ? `${what}: it arrived on ${a.plan.desktop}. ${f.notes.join(" ")}` : `${what}: it looks done on ${a.plan.desktop}.`) : f.state === "not_seen" ? `${what}: nothing of it shows on ${a.plan.desktop} so far. It can still arrive.` : `${what}: still not known. ${f.message}${["flow", "offer"].includes(a.plan.ask.do) ? " Open the chat and look before you send it again." : ""}` };
}
