/**
 * The start of a flow on a mock desktop: `desktop.flows = new FlowStarts()`.
 *
 * Off until a test sets it: without it `GET flow` and a prompt with a flow are 501, so
 * contract/flows, which has the whole of flows, can stand in front of the desktop. Here are only
 * the refusals of bridge/paths.py flow_refusal, what start_flow makes of the prompt, and the
 * record of it. No step follows by itself; `finish` ends a flow.
 *
 * shortcut: Build and Design start with their grill, never "here" on a branch of their own.
 */
import type { Reply } from "./desktop.ts";

type Station = [step: string, skill: string | null, who: "auto" | "you"];
const PARTS: Station[] = [["spec", "to-spec", "auto"], ["tickets", "to-tickets", "you"], ["build", null, "auto"], ["merge", null, "auto"]];
const GRILL: Station = ["grill", "grill-with-docs", "you"], REVIEW: Station = ["review", null, "auto"], RETRO: Station = ["retro", "retro", "auto"], AUDIT: Station = ["audit", "ponytail-audit", "auto"];
/** bridge/paths.py PATHS; backend_check.py holds them against it. */
export const STATIONS: Record<string, Station[]> = {
  design: [GRILL, ["design", "design-first", "you"], ...PARTS, REVIEW, RETRO],
  build: [GRILL, ...PARTS, REVIEW, RETRO, AUDIT],
  refactor: [["improve", "improve-codebase-architecture", "you"], ...PARTS.slice(1), REVIEW, RETRO, AUDIT],
  fix: [["diagnose", "diagnosing-bugs", "auto"], REVIEW, RETRO],
  ship: [["ship", null, "auto"]],
  ask: [["answer", null, "auto"]],
};
interface Open { path: string; by: string; why: string; at: number; done: string[]; bold: boolean; stations: Station[] }

export class FlowStarts {
  /** FLOWS in the prompt box's gear. */
  on = true;
  /** Flows switched off by themselves. */
  readonly off = new Set<string>();
  /** Chats with the design pack, where Design can be Bold. */
  readonly packs = new Set<string>();
  /** The latest flow of each chat. */
  readonly open = new Map<string, Open>();
  /** What each turn that came with a flow was started with, as the runner got it. */
  readonly runs: { chat: string; flow: string; by: string; bold: boolean; model: string | null; permission_mode: string | null; effort: string | null; ponytail: string | null; style: string | null }[] = [];

  /** `GET flow`. */
  answer(chat: string): object {
    const f = this.open.get(chat);
    return { flow: f ? { ...f, skill: null, end: null, next: null, auto: true, branch: null, base: null, skipped: [] } : null, past: [], set: null, pack: this.packs.has(chat) };
  }
  finish(chat: string): void { const f = this.open.get(chat); if (f) f.done = f.stations.map(([s]) => s); }

  /** Why this can't start, in the bridge's order and words, or null. */
  refuse(body: Record<string, unknown>, prompt: string, agent: string): Reply | null {
    const flow = String(body.flow || ""), no = (error: string): Reply => ({ status: 400, body: { error } });
    if (body.bold === true && flow !== "design") return no("bold goes with the DESIGN flow alone");
    if (!this.on) return no("flows are off: FLOWS is off in the prompt box's gear");
    if (!Object.hasOwn(STATIONS, flow)) return no(`unknown flow '${flow}'`);
    if (this.off.has(flow)) return no(`${flow.toUpperCase()} is switched off in FLOWS`);
    if (body.by !== "you" && body.by !== "guess") return no("by must be one of you, guess");
    if (prompt.startsWith("/")) return no("a prompt that starts with / goes as typed, with no flow");
    return agent === "claude" ? null : no("flows are Claude's: this session runs another agent");
  }

  /** The prompt as its turn keeps it. The flow that is open already goes on: nothing is recorded or put in front. */
  start(chat: string, body: Record<string, unknown>, prompt: string, now: number): string {
    const flow = String(body.flow), by = String(body.by), bold = body.bold === true, was = this.open.get(chat);
    const known = (v: unknown, of: readonly string[]) => (of.includes(String(v)) ? String(v) : null), given = (v: unknown) => String(v ?? "").trim() || null;
    this.runs.push({ chat, flow, by, bold, model: given(body.model), permission_mode: given(body.permission_mode), style: given(body.style),
      effort: known(body.effort, ["low", "medium", "high", "xhigh", "max"]), ponytail: known(body.ponytail, ["off", "lite", "full", "ultra"]) });
    if (was?.path === flow && was.stations.some(([s]) => !was.done.includes(s))) {
      was.bold ||= bold;
      return prompt;
    }
    const stations = STATIONS[flow]!, skill = stations[0]![1];
    this.open.set(chat, { path: flow, by, why: `${by === "you" ? "you picked" : "the box guessed"} ${flow.toUpperCase()}`, at: Math.max(Math.floor(now), (was?.at ?? 0) + 1), done: [], bold, stations });
    return skill ? `/mattpocock-skills:${skill} ${prompt}` : `No path for this message.\n\n${prompt}`;
  }
}
