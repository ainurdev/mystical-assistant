/**
 * The way a prompt leaves: never from this folder. A flow and an offered review are prompts in a
 * chat, so they go through the app's one guarded path for those, which the app hands over here.
 *
 * `POST run` takes a flow as `flow` with `by`, refuses one without the other, and gives it no
 * model, mode or effort by itself: those are the sender's to add. shared/node's SendInput has these
 * fields from efc5c8a6 on. On an older one `flow` stays unset, and the screens say so: that `send`
 * would drop them and let the words go as an ordinary prompt.
 */
import { ASKS_NOTHING, type DesktopClient, type Condition, type SendResult, type SendTarget } from "../node/index.ts";
import { NOT_STARTED, sayRefused } from "../sessions/place.ts";
import type { Ask } from "./ask.ts";

export interface PromptSend {
  nodeId: string; chatId: string; project: string; prompt: string;
  /** The mode that was read there a moment ago and that the person said yes to. Null: they said yes to one nobody knows. */
  mode: string | null;
  /** They also said yes to a mode without a limit. */
  free?: boolean;
}
export interface FlowSend extends PromptSend {
  flow: string;
  /** A person picked it. "guess" is the desktop's own box, which guesses as somebody types. */
  by: "you";
  /** Only ever with "design". */
  bold?: true;
  /** For this prompt alone. Null: as the chat runs. An empty mode or style is the chat's own. */
  run: { model: string; mode: string; effort: string; trim: string; style: string } | null;
  /** The person also said yes to these words running without the flow, in a mode that asks nothing. Never on the wire. */
  plainOk?: true;
}
/** Modes with a limit this app can explain. Any other, another agent's own too, takes a yes of its own. */
export const limited = (mode: string | null): boolean => mode !== null && ["plan", "acceptEdits", "default", "auto"].includes(mode);
/** What is about to start, for the app to say yes or no to. */
export interface StartCheck {
  nodeId: string;
  /** The chat it is asked from, and with `where: "chat"` the one that works. */
  chatId: string;
  act: Ask["do"];
  where: "chat" | "new";
  /** The keys of the projects it works in. */
  projects: readonly string[];
  mode: string | null;
}
/**
 * The app's own hold on starting work, asked for everything in this folder that can start an agent,
 * also what the desktop starts itself and no prompt leaves for: a step, a goal, a task, a review.
 * Null is the only yes. Words are why not. Anything else, a throw or a promise too, is a no.
 */
export type StartGuard = (s: StartCheck) => string | null;
const UNSURE = "This app can't tell whether work may start there now, so nothing was sent.";
/** Why not, or null. Without a guard nothing starts. */
export function held(guard: unknown, s: StartCheck | string): string | null {
  if (typeof guard !== "function") return UNSURE;
  let why: unknown;
  try { why = guard(s); } catch { return UNSURE; }
  return why === null ? null : typeof why === "string" && why ? why : UNSURE;
}

export type SendOutcome =
  /** A turn began. Whether a flow did, only the desktop's `GET flow` says: the client reads it. `turnId`: that very turn. */
  | { state: "started"; chatId: string; turnId?: string }
  /** 200 and nothing started: the desktop thinks it belongs in another chat. */
  | { state: "held"; reason: string }
  | { state: "not_sent"; message: string }
  /** It may have arrived. Nobody sends it again by itself. */
  /** `key`: the draft's key, only when it went along to a desktop that keeps keys, so that it can be asked for. */
  /** `turnId`: the desktop took it as this turn, and didn't say yet that it began. It may still refuse it. */
  | { state: "unsure"; message: string; key?: string; turnId?: string };
export interface SessionPort {
  /** An ordinary prompt. Has to refuse while the app's own guard for that chat does (mode unread, agent moving). */
  prompt?(s: PromptSend): Promise<SendOutcome>;
  /** One that starts a flow. Its body is `flowBody(s)` on top of an ordinary send's. */
  flow?(s: FlowSend): Promise<SendOutcome>;
}

/** What a flow adds to `POST run`. `pick_once` keeps its model, mode and effort off the chat. */
export function flowBody(s: FlowSend): Record<string, string | true> {
  const r = s.run, some = (k: string, v: string | undefined) => (v ? { [k]: v } : {});
  return { flow: s.flow, by: s.by, ...(s.bold ? { bold: true as const } : {}), ...some("model", r?.model), ...some("permission_mode", r?.mode), ...some("effort", r?.effort), ...some("ponytail", r?.trim), ...some("style", r?.style), pick_once: true };
}

/**
 * The ordinary prompt over a DesktopClient's own `send`, for an app without anything better.
 * `blocked`: why nothing may go to that chat now, or null (mobile/src/controls' modes.blocked). It is
 * asked right before the send, and without one nothing is sent.
 * `place`: the target of the place the person said yes to, and that desktop's word for the turn and settings they read
 * (shared/node/target.ts). Without both nothing is sent either: a mode alone would undo a tighter one set there meanwhile.
 */
export function promptThrough(desktop: Pick<DesktopClient, "nodeId" | "send">, blocked: (chatId: string) => string | null, newKey: () => string, place: (chatId: string) => { target: SendTarget; onlyIf: Condition } | null): NonNullable<SessionPort["prompt"]> {
  return async (s) => {
    if (s.nodeId !== desktop.nodeId) return { state: "not_sent", message: "That chat is on another desktop." };
    if (!s.mode) return { state: "not_sent", message: "Nobody can say which mode this would run in, so nothing was sent." };
    const why = held(blocked, s.chatId);
    if (why) return { state: "not_sent", message: why };
    const to = place(s.chatId);
    if (!to) return { state: "not_sent", message: "It isn't known where this chat runs, so nothing was sent." };
    const key = newKey();
    const got = await desktop.send({ chatId: s.chatId, project: s.project, prompt: s.prompt, key, target: to.target, onlyIf: to.onlyIf, permissionMode: s.mode, confirmed: s.free === true }), end = outcome(got, key);
    // The desktop's "Nothing was sent." is also what it says of a message it had already written down.
    return end.state === "not_sent" && !got.ok && got.why && sayRefused(got.why) === NOT_STARTED ? { ...end, message: `${NOT_STARTED} ${end.message.replace(/ ?Nothing was sent(?: or put in line)?\.(?= |$)/, "").trim()}` } : end;
  };
}

/** shared/node's SendInput with its `flow`, as far as a start from here fills it. */
export interface FlowSendInput {
  chatId: string; project: string; prompt: string; key: string; confirmed: boolean;
  flow: { id: string; by: "you"; bold?: boolean; run: FlowSend["run"] };
}
/**
 * The same for a prompt that starts a flow. `send` is `(i) => desktop.send(i)` of a shared/node that
 * has `flow` on SendInput: there it reads the chat and its open flow once more before its one request.
 * A yes to the flow isn't one to the words alone, so in a mode without a limit it wants `plainOk` too.
 */
export function flowThrough(desktop: Pick<DesktopClient, "nodeId">, send: (i: FlowSendInput) => Promise<SendResult>, blocked: (chatId: string) => string | null, newKey: () => string): NonNullable<SessionPort["flow"]> {
  return async (s) => {
    if (s.nodeId !== desktop.nodeId) return { state: "not_sent", message: "That chat is on another desktop." };
    const why = held(blocked, s.chatId);
    if (why) return { state: "not_sent", message: why };
    if (!limited(s.run?.mode || s.mode) && s.plainOk !== true) return { state: "not_sent", message: "Nobody said yes to these words running without the flow in that mode." };
    const key = newKey();
    return outcome(await send({ chatId: s.chatId, project: s.project, prompt: s.prompt, key, confirmed: s.plainOk === true && ASKS_NOTHING.has(s.run?.mode ?? ""), flow: { id: s.flow, by: s.by, ...(s.bold ? { bold: true } : {}), run: s.run } }), key);
  };
}
function outcome(got: SendResult, key: string): SendOutcome {
  if (got.ok && got.value.state === "started" && got.value.unconfirmed) return { state: "unsure", message: "That desktop took it, but doesn't say yet that the work began.", turnId: got.value.jobId };
  if (got.ok) return got.value.state === "started" ? { state: "started", chatId: got.value.chatId, turnId: got.value.jobId } : { state: "held", reason: got.value.reason };
  const p = got.problem;
  return p.kind === "uncertain" ? { state: "unsure", message: p.message, ...("keyed" in p && p.keyed ? { key } : {}) } : { state: "not_sent", message: p.message };
}
