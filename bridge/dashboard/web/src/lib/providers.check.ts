// Run: node bridge/dashboard/web/src/lib/providers.check.ts
// Which providers the picker offers, and why it is locked.
import type { AcpPreset } from "../api.ts";
import { providerLock, providerRows } from "./providers.ts";

const eq = (got: unknown, want: unknown, what: string) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAIL: ${what} — got ${JSON.stringify(got)}`);
  console.log(`ok - ${what}`);
};

const preset = (id: string, label: string, installed: boolean) =>
  ({ id, label, installed, cmd: [], key_env: null, home_env: null, key_required: false, login: null, install: "" }) as AcpPreset;

eq(providerRows([{ id: "claude", label: "Claude" }, { id: "codex", label: "Codex" }], [preset("kimi", "Kimi Code", true)]).map((r) => r.id),
  ["claude", "codex"], "the bridge's list wins");
eq(providerRows(undefined, [preset("codex", "Codex", true), preset("kimi", "Kimi Code", true), preset("gemini", "Gemini", false)]).map((r) => r.id),
  ["claude", "codex", "kimi"], "an older bridge: Claude, then the installed presets");
eq(providerRows(null, null), [{ id: "claude", label: "Claude" }], "nothing loaded yet: Claude alone");

const base = { running: false, turns: 0, multiOn: false };
eq(providerLock(base), null, "an empty chat switches, Experimental or not");
eq(providerLock({ ...base, turns: 3, multiOn: true }), null, "with history and Experimental on: open");
eq(providerLock({ ...base, turns: 3 }), "Turn on Experimental to move a chat between providers", "history without Experimental");
eq(providerLock({ ...base, running: true, turns: 3 }), "Switch after this turn", "mid-turn says so first");
eq(providerLock({ ...base, running: true, helper: true }), "A helper stays on the provider it was started on", "a helper never moves");
eq(providerLock({ ...base, node: "7b06" }), "This chat runs on another machine: pick from its profiles", "a node chat");
