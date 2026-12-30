/** What the phone says about a chat at a usage limit. Every sentence about what the desktop does rests on contract/limitRecovery/answers.json. */
import type { Act, LimitProblem, Outcome, Review } from "./client.ts";
import type { GoesOn, Next, Reading } from "./state.ts";

export type Tone = "ok" | "care" | "bad" | "quiet";
/** `now` and the times shown are the phone's own. */
export interface At { desktop: string; now: number; clock: (ms: number) => string }

/** A login by its number: all a desktop tells a phone. */
export const loginName = (slot: number): string => (slot === 1 ? "the default Claude login (1)" : `Claude login ${slot}`);
export function span(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000)), h = Math.floor(m / 60);
  return m < 1 ? "less than a minute" : m < 60 ? `${m} min` : h < 24 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}
const agentName = (id: string): string => ({ codex: "Codex", kimi: "Kimi", gemini: "Gemini", opencode: "opencode" })[id] ?? id;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The desktop's time on the phone's clock. */
export const onPhone = (r: Reading, seconds: number): number => seconds * 1000 - r.aheadMs;
function tries(r: Reading, at: number | null, t: At): string {
  if (at === null) return "at a time it doesn't say";
  const ms = onPhone(r, at);
  return ms <= t.now ? "any moment now" : `about ${t.clock(ms)}, in ${span(ms - t.now)}`;
}

/** The chat's row: a title and one line. Null: nothing to show. */
export function rowOf(r: Reading, t: At): { title: string; line: string; tone: Tone; asks: boolean } | null {
  const s = r.state;
  switch (s.k) {
    case "waiting": return s.offers.length
      ? { title: "Usage limit: the desktop asks what to do", line: `Without an answer it tries again ${tries(r, s.at, t)}.`, tone: "care", asks: true }
      : { title: "Paused at a usage limit", line: `The desktop tries again by itself ${tries(r, s.at, t)}.`, tone: "care", asks: false };
    case "retrying": return s.after === "offline"
      ? { title: "The desktop has no network", line: "Not a usage limit. It goes on by itself once the network is back.", tone: "care", asks: false }
      : { title: s.after === "connection" ? "The desktop lost its connection to Claude" : "Claude's servers failed", line: `Not a usage limit. The desktop tries again by itself ${tries(r, s.at, t)}.`, tone: "care", asks: false };
    case "credits": return { title: "Stopped: this login needs credits", line: "No reset brings it back.", tone: "bad", asks: true };
    case "stopped": return { title: "Stopped at a usage limit", line: "The desktop isn't waiting for the reset.", tone: "bad", asks: false };
    case "unseen": return { title: "Stopped at a usage limit", line: "This phone may not see whether the desktop goes on by itself.", tone: "care", asks: false };
    default: return r.carried ? { title: "Went on after a usage limit", line: carriedLine(r), tone: "quiet", asks: false } : null;
  }
}
function carriedLine(r: Reading): string {
  const slot = r.carried?.slot, on = slot ? ` It ran on ${loginName(slot)}.` : "";
  return r.carried?.how === "login" ? `The work moved to another login.${on} The chat stays on that one.`
    : r.carried?.how === "model" ? `Every login was out of its model, so the desktop took the next smaller one.${on} The chat stays on that model.`
      : `The limit was over, so the desktop went on by itself.${on}`;
}

/** What a limit has nothing to do with, and what no route tells for sure. */
const OTHERS = "A prompt in the queue, an automation or another chat can still start a turn here.";
/** What the desktop does if nobody does anything. */
export function byItself(r: Reading, t: At): string[] {
  const s = r.state, d = t.desktop;
  switch (s.k) {
    case "waiting": return [
      `${d} sends this chat a message to go on ${tries(r, s.at, t)}. It can be earlier. If the limit still stands then, it waits again. After 12 tries in a row it gives up.`,
      loginLine(r.goesOn, d),
      r.folder ? `It works in ${r.folder}. If that folder is gone by then, ${d} goes on in the project's main checkout without asking.` : `${d} didn't say which folder this chat works in.`,
      "This phone sends nothing, now or later.",
    ];
    case "retrying": return [s.after === "offline" ? `${d} goes on once its network is back. No login changes.` : `${d} tries again ${tries(r, s.at, t)}, up to 6 times. No login changes.`];
    case "credits": return [`Nothing at a reset. ${cap(loginName(s.slot))} needs credits for this, and waiting doesn't change that.`, OTHERS];
    case "stopped": return [s.never === "paired" ? `Nothing at the reset. A paired device made this chat, or the one it was copied from, and ${d} never goes on after a limit in such a chat. Its own note there says otherwise. Who sent the last prompt makes no difference.`
      : s.never === "agent" ? `Nothing at the reset. ${d} waits for a reset only with Claude. ${r.agent && r.agent !== "claude" ? `This chat runs on ${agentName(r.agent)}.` : "This turn ran on another agent."}`
        : `Nothing at the reset. ${d} isn't waiting for this chat. Somebody may have stopped that, it may have given up, or going on by itself is switched off there.`, OTHERS];
    case "unseen": return [`Not known. ${d} usually waits for the reset and then goes on by itself, but this phone's access doesn't show whether it does here.`];
    case "busy": return [`Something runs or asks in this chat on ${d} now.`];
    default: return ["No usage limit stands in this chat's way."];
  }
}
function loginLine(g: GoesOn, d: string): string {
  if (!g) return "Which login it goes on with isn't known: it is the one it stopped on, unless the chat was moved since.";
  return g.sure ? `It goes on with ${loginName(g.slot)}, also if that one is turned off on ${d} meanwhile.`
    : `The chat's profile names ${loginName(g.slot)} now. It goes on with that one if it can be used on ${d}, and else with ${loginName(g.orSlot)}.`;
}
/** What waits in the chat's queue, and what becomes of it. */
export function queueLine(r: Reading): string {
  if (!r.waits) return "Whether prompts wait in this chat's queue couldn't be read.";
  const { prompts: n, paused } = r.waits;
  if (!n) return "No prompt waits in this chat's queue.";
  return `${n === 1 ? "1 prompt waits" : `${n} prompts wait`} in this chat's queue${paused ? ", which is paused" : ""}. A prompt can bring a login of its own, which this phone isn't told, and then the chat stays on that login.`;
}
export const nextName = (n: Next): string => ({ ask: "Ask", auto: "Switch by itself", wait: "Only wait", unset: "As the desktop is set", unknown: "Not known" })[n];
export const nextLine = (n: Next, d: string): string => ({
  ask: `${d} waits for the reset, and asks if another login has room.`,
  auto: `${d} moves the chat to another login by itself, or to a smaller model. All of the chat then goes to that account.`,
  wait: `${d} waits for the reset and offers nothing else.`,
  unset: `This chat has no choice of its own, so ${d}'s own setting counts: ask, switch by itself, or wait. This phone can't see which.`,
  unknown: "This phone's access doesn't show it.",
})[n];

/** How to go on with another login, or finish it, on the desktop itself. */
export function onDesktop(r: Reading, t: At): { title: string; why: string; steps: string[] } {
  const s = r.state, d = t.desktop, open = `Open this chat in Mystical on ${d}.`;
  const why = `${d} would start at once with whatever login number a phone names. It doesn't look whether that login is on, whether the chat still waits, or whether it was asked twice, and it can't tell a phone whose login it is. So this phone doesn't ask it to.`;
  switch (s.k) {
    case "waiting": return { title: "Go on now with another login", why, steps: [open,
      s.offers.length ? `The card there asks where the rest should run. It offered: ${s.offers.map((o) => o.label).join(", ")}. The number and what is left are from when it asked.` : "On the paused card, use Run now on, if it is there. It shows the login's name.",
      "The whole chat then goes to that account, and the chat stays on it."] };
    case "credits": return { title: "Go on", why, steps: [open, "Its card has Run now on another login, and Add credits where that login can buy them.", "Or wait with it. It stays stopped until somebody writes in it."] };
    case "stopped": case "unseen": return { title: "Go on", why: "This phone sends no message by itself to pick the work up.", steps: [
      "When the limit is over, write in this chat what it should go on with, here or on the desktop.",
      s.k === "stopped" && s.never === "agent" ? `To use another login or agent before that, change the chat's profile first. That shows who gets the conversation.` : `To use another login before that, change the chat's profile first, or open the chat on ${d}.`] };
    default: return { title: "On the desktop", why: "", steps: [open] };
  }
}

export interface ReviewWords { title: string; facts: [string, string][]; cares: string[]; button: string }
export function reviewWords(v: Review, t: At): ReviewWords {
  const r = v.seen, s = r.state, d = t.desktop, queue: [string, string] = ["Queue", queueLine(r)], login: [string, string] = ["Login", loginLine(r.goesOn, d)];
  const at = s.k === "waiting" ? tries(r, s.at, t) : "";
  const place: [string, string] = ["Folder", !r.folder ? `${d} didn't say.` : `${r.folder}${v.folder?.branch ? `, on ${v.folder.branch}` : ""}. It was there just now.`];
  if (v.act.do === "wait") return {
    title: "Wait for the reset", button: "Wait for the reset",
    facts: [["Now", `Paused. ${d} asks which login to use.`], ["After", `Paused. ${d} stops asking, and tries again ${at}.`], login, place, queue, ["Your message", "Nothing is sent to the agent now."]],
    cares: [
      `${d} goes on by itself then, also when nobody looks. To prevent that, keep the chat stopped instead.`,
      ...(v.folder?.folder ? ["Keep the folder until the work is done. If it is gone, the work goes on in the project's main checkout."] : []),
      `${d} is told only which chat. If it stops at a newer limit just then, this answers that one too: wait.`,
    ],
  };
  if (v.act.do === "stay") return {
    title: "Keep this chat stopped", button: "Keep it stopped",
    facts: [["Now", `Paused. ${d} goes on by itself ${at}.`], ["After", "Stopped. The reset no longer starts anything here."], ["Login and folder", v.moving ? "This doesn't change them, and it doesn't undo a change of login or agent that may be on its way." : "Stay as they are."], queue, ["The work", "What was done so far stays. The turn that was cut off isn't finished."]],
    cares: [
      "This phone can't turn the waiting on again. To go on later, write in the chat.",
      OTHERS,
      `${d} is told only which chat. If it stops at a newer limit just then, this ends that wait too.`,
      "A Butler or another chat that waits for this one can take it as stopped.",
      ...(r.waits?.prompts ? ["The prompts in the queue stay there. The next turn that ends in this chat lets the first of them start, unless the queue is paused."] : []),
    ],
  };
  const to = v.act.policy;
  return {
    title: "At the next limit", button: `Set to ${nextName(to)}`,
    facts: [["Now", `${nextName(r.next)}. ${nextLine(r.next, d)}`], ["After", `${nextName(to)}. ${nextLine(to, d)}`], ["Holds for", "This chat only, from its next limit on, on every device."], ["This stop", s.k === "waiting" ? "Doesn't change. The desktop goes on with it as shown." : "Nothing changes now."]],
    cares: [`It counts only while going on after a limit is switched on there, which ${d} doesn't tell a phone.`,
      ...(r.next === "unset" ? ["This phone can't put the chat back on the desktop's own setting."] : r.next === "auto" ? [`${d} no longer moves this chat to another login by itself.`] : [])],
  };
}

const DID: Record<Act["do"], string> = { wait: "It waits for the reset", stay: "It stays stopped", next: "Saved" };
export function outcomeWords(o: Outcome, act: Act["do"], t: At): { title: string; body: string; tone: Tone } {
  const d = t.desktop;
  switch (o.state) {
    case "done": {
      const body = act === "wait" ? `${d} doesn't ask any more, and tries again ${o.now.state.k === "waiting" ? tries(o.now, o.now.state.at, t) : "by itself"}.` : act === "stay" ? "The reset no longer starts anything in this chat." : nextLine(o.now.next, d);
      return { title: DID[act], body: o.heard ? body : `${d}'s answer was lost, but this is how it stands there now. ${body} The request may still arrive within 4 minutes, so nothing else is sent until then.`, tone: "ok" };
    }
    case "other": return { title: "The chat had moved on", body: `${rowOf(o.now, t)?.title ?? (o.now.state.k === "busy" ? "Something runs in it now" : "No limit stands in its way")}. ${byItself(o.now, t)[0]}`, tone: "care" };
    case "unsure": return { title: "Not known", body: `${d} didn't confirm it, and it may still arrive within 4 minutes. Nothing is sent again. Look again then, or look on ${d}.`, tone: "care" };
    case "stale": return { title: "Something changed", body: "The chat isn't as you saw it any more. Nothing was sent. Look again.", tone: "care" };
    case "refused": return { title: "Nothing was changed", body: sayProblem(o.problem, t), tone: "bad" };
  }
}
export function sayProblem(p: LimitProblem, t: At): string {
  const d = t.desktop;
  switch (p.kind) {
    case "unreachable": case "desktop": return `${d} can't be reached or didn't answer.`;
    case "uncertain": return `${d} didn't confirm it.`;
    case "wrong_machine": return `Another machine answers at ${d}'s address. Nothing was sent to it.`;
    case "address": return `${d}'s address needs a look in Paired desktops.`;
    case "refused": return p.why === "unpaired" ? `${d} doesn't have this phone on its list any more.` : p.why === "network" ? `${d} lets this phone in only over another network.` : p.why === "clock" ? `The clocks of this phone and ${d} are too far apart.` : `${d} didn't accept this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${d}.`;
    case "access": return `This phone's access to ${d} doesn't include it. It can be changed there, in Settings, Nodes.`;
    case "not_found": return `${d} doesn't have this chat, or this phone may not see it.`;
    case "pending": return `An earlier answer to this chat may still arrive on ${d}, until ${t.clock(p.until)}. Nothing else is sent before that.`;
    default: return p.message;
  }
}
