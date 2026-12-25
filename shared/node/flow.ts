/**
 * A prompt that starts a flow: `flow` on SendInput.
 *
 * `POST run` takes it as `flow` with `by`, and gives it no model, mode or effort by itself. Those
 * are the sender's to add, for that one prompt. The desktop refuses most of what is wrong (flows
 * switched off, a flow it doesn't have, another agent). What it lets through without a word is
 * refused here instead, since the person would think a flow had begun, or had begun as they asked:
 *
 * - An effort or trim it doesn't know: dropped, and the prompt runs in the chat's own.
 * - A chat whose turns run on another machine: the flow is lost on the way, the prompt isn't.
 * - The flow that is open there already: the prompt goes on with it, and nothing starts.
 * - Bold where the design pack is off: an ordinary Design.
 *
 * The last three take a look at the desktop first (`flowStopped`). One moment is left: flows, or
 * this one, switched off between the desktop's own check and the start. It then runs the prompt
 * as typed, still in `run.mode`, model and effort, and answers the same. So a yes to a flow in Bypass
 * covers those plain words too, and the chat's flow has to be read after a start.
 */
import { ASKS_NOTHING, CLAUDE_EFFORTS, CLAUDE_MODES } from "./controls.ts";

/** How this one prompt runs. Empty or left out: as the chat runs. Named as the desktop's `GET flows` has them. */
export interface FlowRun {
  model?: string;
  /** `confirmed` on the send for one in ASKS_NOTHING. The flow's later steps run in the chat's own mode. */
  mode?: string;
  effort?: string;
  /** How sparing the code is to be: "off", "lite", "full" or "ultra". It goes out as `ponytail`. */
  trim?: string;
  /** An Output style. A chat this phone made there takes none: the desktop leaves it out. */
  style?: string;
}
export interface FlowStart {
  /** "design", "build", "refactor", "fix", "ship", "ask", or one that a skill there declares. */
  id: string;
  /** A person picked it. The desktop starts a flow for "guess" just the same, so a guess is not sent from here. */
  by: "you";
  /** With "design" only, where `pack` in the desktop's `GET flow` is true. */
  bold?: boolean;
  /** Null or left out: no model, mode or effort goes along. The desktop adds no preset of its own. */
  run?: FlowRun | null;
}

export const FLOW_TRIMS: readonly string[] = ["off", "lite", "full", "ultra"];
/** Every field, and what the desktop keeps of it (bridge/flowsettings.py _RUN). */
const RUN: Record<keyof FlowRun, (v: string) => boolean> = {
  model: (v) => /^[\w.\-[\]]{1,80}$/.test(v),
  mode: (v) => CLAUDE_MODES.some((m) => m.id === v),
  effort: (v) => CLAUDE_EFFORTS.some((e) => e.id === v),
  trim: (v) => FLOW_TRIMS.includes(v),
  style: (v) => v === v.trim() && /^[^\x00-\x1f\x7f]{1,64}$/u.test(v),
};

/** Why this can't start a flow, or null. Nothing was asked of the desktop yet. */
export function refuseFlow(f: FlowStart, prompt: string, confirmed?: boolean): string | null {
  // As a skill's label becomes an id there: up to 12 letters and digits.
  if (typeof f.id !== "string" || !/^[a-z][a-z0-9]{0,11}$/.test(f.id)) return "not a flow";
  if (f.by !== "you") return "only a flow a person picked starts from here";
  if (f.bold !== undefined && typeof f.bold !== "boolean") return "bold is on or off";
  if (f.bold && f.id !== "design") return "bold goes with the Design flow alone";
  if (!prompt.trim()) return "say what the flow should work on: files alone can't be told from another turn when the answer is lost";
  if (prompt.trim().startsWith("/")) return "a prompt that starts with / goes as typed, with no flow";
  for (const [k, v] of Object.entries(f.run ?? {})) {
    if (!Object.hasOwn(RUN, k)) return `a flow's run has no "${k}"`;
    if (v !== undefined && v !== "" && (typeof v !== "string" || !RUN[k as keyof FlowRun](v))) return `not a ${k} for a flow`;
  }
  if (f.run?.mode && ASKS_NOTHING.has(f.run.mode) && confirmed !== true) return "commands run without asking in this flow's mode: confirm it first";
  return null;
}

/** What a flow adds to the request. `pick_once` keeps its model, mode and effort off the chat. */
export function flowFields(f: FlowStart): Record<string, string | true> {
  const r = f.run ?? {}, some = (k: string, v: string | undefined) => (v ? { [k]: v } : {});
  return { flow: f.id, by: f.by, ...(f.bold ? { bold: true as const } : {}), ...some("model", r.model), ...some("permission_mode", r.mode),
    ...some("effort", r.effort), ...some("ponytail", r.trim), ...some("style", r.style), pick_once: true };
}

/** `GET flow`, as far as this needs it. */
export interface OpenFlow { flow: { path: string; done: string[]; stations: unknown[][] } | null; pack: boolean }
export const isOpenFlow = (b: Record<string, unknown>): boolean => {
  const f = b.flow as OpenFlow["flow"] | undefined;
  return typeof b.pack === "boolean" && (f === null || (typeof f === "object" && typeof f.path === "string" && Array.isArray(f.done) && Array.isArray(f.stations) && f.stations.every(Array.isArray)));
};

/** Whose machine runs the chat's turns: a stored row has `node` as the JSON text of {id, …}, with an empty id for one that came back. */
function runsElsewhere(node: unknown): boolean {
  if (!node) return false;
  let v: unknown = node;
  if (typeof v === "string") try { v = JSON.parse(v); } catch { return true; }
  return typeof v !== "object" || v === null || !!(v as { id?: unknown }).id;
}

/** Why the desktop would take this prompt and start no such flow, or null. `node`: the chat's, as a ChatPage has it. */
export function flowStopped(f: FlowStart, node: unknown, now: OpenFlow): string | null {
  if (node === undefined) return "that desktop doesn't say where this chat runs, so no flow starts";
  if (runsElsewhere(node)) return "this chat's turns run on another machine, where a flow doesn't go along";
  // paths.start_flow's own rule for "it runs already".
  if (now.flow && now.flow.path.replace(/-here$/, "") === f.id && now.flow.stations.some((s) => !now.flow!.done.includes(String(s[0])))) {
    return "that flow is open in this chat already: a message without a flow goes on with it";
  }
  if (f.bold && !now.pack) return "that desktop has no Bold for this chat";
  return null;
}
