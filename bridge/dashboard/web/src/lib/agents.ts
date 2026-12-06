// Non-Claude agents in the UI (bridge/acp_agents.py runs them over ACP). Two
// things worth keeping pure: how a turn's runtime tag reads, and what the
// pickers offer an agent session. An agent's model/mode/effort ids are its own
// (every agent invents them), so its pickers come from the options it last
// advertised, never from Claude's lists — a Claude model on an agent session is
// refused by the bridge (spec rule 4).
import type { AcpAgentsInfo, AcpOption } from "../api";

export type Row = { id: string; label: string };
export const AGENT_DEFAULT: Row = { id: "", label: "AGENT DEFAULT" };
// What runPicks falls back to on an agent session instead of this device's
// Claude picks: nothing, so the agent's own default runs.
export const NO_PICKS = { model: "", perm: "", effort: "" };

// Preset id -> label, filled by App once /local/acp/agents lands. Module-level
// so the transcript badge needn't thread it down every turn.
// ponytail: a badge drawn before the first load shows the upper-cased id ("CODEX"); it is right on the next render.
let known: Record<string, string> = {};
export function setAgentLabels(presets: { id: string; label: string }[]) {
  known = Object.fromEntries(presets.map((p) => [p.id, p.label]));
}

/** "codex" -> "CODEX": the preset's label, else the id, upper-cased. */
export function agentLabel(id: string, labels: Record<string, string> = known): string {
  return (labels[id] ?? id).toUpperCase();
}

/** A preset's id from its label, for what only carries the label (a tree row's
 *  provider): "Kimi Code" -> "kimi". Unknown: the label, lowered. */
export function agentIdOf(label: string, labels: Record<string, string> = known): string {
  if (!label || label === "Claude") return "claude";
  return Object.entries(labels).find(([, l]) => l === label)?.[0] ?? label.toLowerCase();
}

// Machine id -> name (lib/nodes: this one and the ones it paired with), filled by App once
// /local/nodes lands, for a turn that ran on another machine ("node:<id>").
// shortcut: a badge drawn before that load says "another machine"; it is right on the next render.
let machines: Record<string, string> = {};
export function setMachineNames(list: { id: string; name: string }[]) {
  machines = Object.fromEntries(list.map((m) => [m.id, m.name]));
}

/** A paired machine's name, from its id. */
export const machineName = (id: string): string => machines[id] || "another machine";

/** A turn's runtime tag as its transcript badge. "acp:<id>" is another agent;
 *  "claude:<slot>" another Claude login; "node:<id>" another machine (bridge/node_run.py,
 *  and the turns another machine's chat copied here, bridge/node_mirror.py). */
export function runtimeBadge(runtime: string, labels: Record<string, string> = known):
  { text: string; agent: boolean; title: string } {
  const [kind, arg = ""] = runtime.split(":", 2);
  if (kind === "acp") {
    const name = agentLabel(arg, labels);
    return { text: `◇ ${name}`, agent: true, title: `Ran on ${name} — another agent, not Claude` };
  }
  if (kind === "node") {
    const name = machines[arg] || "another machine";
    return { text: `On ${name}`, agent: false, title: `Ran on ${name}, a paired machine` };
  }
  return { text: `Account ${arg}`, agent: false, title: "Ran on another Claude account after a usage limit" };
}

/** One picker's rows, AGENT DEFAULT first; null when the agent advertised none
 *  (that picker hides). With the agent's default known (a TEST saw it), that
 *  row names it: "AGENT DEFAULT · Kimi K3.1 Pro". */
export function optionRows(list?: AcpOption[], def?: string): Row[] | null {
  if (!list?.length) return null;
  const name = def ? list.find((o) => o.value === def)?.name ?? def : null;
  const first = name ? { id: "", label: `${AGENT_DEFAULT.label} · ${name}` } : AGENT_DEFAULT;
  return [first, ...list.map((o) => ({ id: o.value, label: o.name }))];
}

export interface AgentPickers { agent: string; label: string; model: Row[] | null; mode: Row[] | null; effort: Row[] | null }

/** What the composer offers the open session: null for a Claude one (its own
 *  lists apply), else the agent's cached options for that account. */
export function agentPickers(agent: string | undefined, account: string | undefined,
                             info: AcpAgentsInfo | null): AgentPickers | null {
  if (!agent || agent === "claude") return null;
  const o = info?.options[`${agent}|${account ?? ""}`];
  const d = o?.defaults ?? {};
  return { agent, label: agentLabel(agent), model: optionRows(o?.model, d.model), mode: optionRows(o?.mode, d.mode),
           effort: optionRows(o?.effort, d.effort) };
}

/** Whether a run to a session carries the composer's model/mode/effort. They
 *  are the open session's agent's picks, so only a session on that same agent
 *  takes them; a Claude model on an agent is refused, an agent's ids mean
 *  nothing to Claude or to another agent. A session minted for this prompt
 *  (`fresh`) on another agent runs on its profile's own. */
export function sendPicks(targetAgent: string | undefined, openAgent: string | undefined, fresh = false): boolean {
  const t = targetAgent || "claude";
  return t === (openAgent || "claude") && !(fresh && t !== "claude");
}
