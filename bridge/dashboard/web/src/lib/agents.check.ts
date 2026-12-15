// Run: node bridge/dashboard/web/src/lib/agents.check.ts
// How an agent turn's badge reads, and that an agent session's pickers come
// from the agent's own options — never Claude's lists or this device's Claude
// picks, which the bridge would refuse on an agent turn.
import type { AcpAgentsInfo } from "../api.ts";
import { agentLabel, agentPickers, agentUsageLine, effortRows, NO_PICKS, runtimeBadge, sendPicks, setAgentLabels, setMachineNames } from "./agents.ts";
import { runPicks } from "../models.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

// --- runtime label --------------------------------------------------------------
eq(runtimeBadge("acp:codex").text, "◇ CODEX", "before the presets load, the id upper-cased");
setAgentLabels([{ id: "codex", label: "Codex" }, { id: "gemini", label: "Gemini CLI" }]);
eq(runtimeBadge("acp:gemini").text, "◇ GEMINI CLI", "the preset's label once known");
eq(runtimeBadge("acp:newthing").text, "◇ NEWTHING", "an id no preset names falls back to itself");
ok(runtimeBadge("acp:codex").agent, "an acp tag is an agent turn");
eq(runtimeBadge("claude:2"), { text: "Account 2", agent: false, title: "Ran on another Claude account after a usage limit" },
  "another Claude login keeps its badge");
eq(agentLabel("opencode"), "OPENCODE", "agentLabel upper-cases");
eq(runtimeBadge("node:7b06").text, "On another machine", "a turn on a node before the names load: never its id");
setMachineNames([{ id: "7b06", name: "homelab" }]);
eq(runtimeBadge("node:7b06"), { text: "On homelab", agent: false, title: "Ran on homelab, a paired machine" },
  "a turn that ran on a paired machine names it");

// --- option selection -------------------------------------------------------------
const info: AcpAgentsInfo = {
  presets: [], accounts: [],
  options: {
    "codex|": { model: [{ value: "gpt-5.5", name: "GPT-5.5" }], mode: [{ value: "auto", name: "Auto" }], effort: [] },
    "codex|a_1": { model: [{ value: "o4", name: "o4" }], mode: [], effort: [{ value: "high", name: "High" }] },
  },
};
eq(agentPickers("claude", "", info), null, "a Claude session gets no agent pickers (its own lists apply)");
eq(agentPickers(undefined, undefined, info), null, "an older bridge's brief (no agent) is Claude");
const m = agentPickers("codex", "", info)!;
eq(m.model, [{ id: "", label: "AGENT DEFAULT" }, { id: "gpt-5.5", label: "GPT-5.5" }], "machine login: its models, AGENT DEFAULT first");
eq(m.effort, null, "no thought_level advertised: the effort picker hides");
eq(m.label, "CODEX", "the chip names the agent");
const a = agentPickers("codex", "a_1", info)!;
eq([a.model?.[1].id, a.mode, a.effort?.[1].id], ["o4", null, "high"], "options are per account, not per agent");
const kimi: AcpAgentsInfo = { presets: [], accounts: [], options: { "kimi|": {
  model: [{ value: "k3", name: "Kimi K3" }, { value: "k3.1-pro", name: "Kimi K3.1 Pro" }], mode: [], effort: [],
  defaults: { model: "k3.1-pro", mode: "gone" } } } };
eq(agentPickers("kimi", "", kimi)!.model?.[0], { id: "", label: "AGENT DEFAULT · Kimi K3.1 Pro" },
  "a TEST saw the default: AGENT DEFAULT names it");
eq(agentPickers("kimi", "", kimi)!.mode, null, "a default for a picker with no rows doesn't make one");
eq(agentPickers("gemini", "", info), { agent: "gemini", label: "GEMINI CLI", model: null, mode: null, effort: null },
  "never tested: every picker hides (the chip still shows)");

// The device's Claude picks never reach an agent session: blanks run the agent's default.
const device = { model: "claude-opus-5-5", perm: "acceptEdits", effort: "high" };
eq(runPicks({ agent: "codex", profile_id: "p" } as never, NO_PICKS, { model: "", mode: "", effort: "" }),
  { model: "", perm: "", effort: "" }, "agent profile that sets nothing: all agent defaults");
eq(runPicks({ profile_id: "p" }, NO_PICKS, { model: "o4", mode: "auto", effort: "" }),
  { model: "o4", perm: "auto", effort: "" }, "an agent profile's own ids show through");
eq(runPicks({ profile_id: "p" }, device, { model: "", mode: "", effort: "" }).model, "claude-opus-5-5",
  "(contrast) a Claude session does fall back to the device's model");
// Which runs carry the composer's picks (App send()).
ok(sendPicks("claude", undefined) && sendPicks(undefined, undefined), "Claude to Claude: the picks go");
ok(sendPicks("codex", "codex"), "the open agent session: its own picks go");
ok(!sendPicks("codex", undefined), "a Claude model never goes to an agent session");
ok(!sendPicks("claude", "codex"), "an agent's ids never go to a Claude session");
ok(!sendPicks("opencode", "codex"), "nor one agent's ids to another");
ok(!sendPicks("codex", "codex", true), "a session minted for this prompt on an agent runs on its profile's");
ok(sendPicks("claude", undefined, true), "a fresh Claude session still gets this device's picks");
ok(!sendPicks("codex", undefined, true), "the create-then-send path: an agent-default new session gets no Claude model");

// --- Codex: efforts per model, and the usage line ------------------------------
const cx: AcpAgentsInfo = { presets: [], accounts: [], options: { "codex|": {
  model: [{ value: "gpt-6.3-astra", name: "GPT-6.3 Astra" }, { value: "gpt-6-luna", name: "GPT-6 Luna" }],
  mode: [{ value: "auto", name: "Auto" }],
  effort: [{ value: "low", name: "Low" }, { value: "high", name: "High" }, { value: "ultra", name: "Ultra" }],
  defaults: { model: "gpt-6.3-astra" },
  efforts: { "gpt-6.3-astra": ["low", "high", "ultra"], "gpt-6-luna": ["low"] },
  effort_default: { "gpt-6.3-astra": "high", "gpt-6-luna": "low" },
  usage: { five_hour: { percent: 42 }, seven_day: { percent: 3 } },
} } } as never;
eq(agentPickers("codex", "", cx, "gpt-6-luna")!.effort?.map((r) => r.id), ["", "low"], "a model's own efforts only");
{
  const e = agentPickers("codex", "", cx)!.effort!;
  eq([e[0].label, (e[0] as { title?: string }).title], ["Default", "the model's default: High"],
    "one default row, its level in the title, not named twice");
  eq(e.slice(1).map((r) => r.label), ["Low", "High", "Ultra"], "then the levels");
}
eq(effortRows([{ value: "xhigh", name: "xhigh" }])!.map((r) => r.label), ["Default", "XHigh"],
  "a raw id reads in Claude's spelling");
// Codex's modes are Mystical's (bridge/providers.mode_rows): real modes, no AGENT DEFAULT row.
const cxModes = { ...cx, presets: [{ id: "codex", label: "Codex", modes: [
  { value: "read-only", name: "Read only" }, { value: "ask", name: "Ask first" }, { value: "auto", name: "Auto" },
  { value: "full-access", name: "Full access" }], default_mode: "auto" }] } as never;
eq(agentPickers("codex", "", cxModes)!.mode?.map((r) => r.id), ["read-only", "ask", "auto", "full-access"],
  "a provider with Mystical's modes offers exactly them");
eq(agentPickers("codex", "", cx)!.mode?.[0].id, "", "an agent advertising its own keeps AGENT DEFAULT first");
eq(agentPickers("codex", "", cx, "gpt-6.3-astra")!.effort?.length, 4, "the top model keeps every effort");
eq(agentUsageLine(cx, "codex"), "5h 42% · week 3%", "the usage line reads both windows");
eq(agentUsageLine(info, "codex"), null, "no usage reported: no line");
console.log("agents.check: all ok");
