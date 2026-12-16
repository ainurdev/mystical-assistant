// Run: node bridge/dashboard/web/src/lib/providerusage.check.ts
// Every provider's meter in one shape: which one a chat spends, which window decides a
// send, and the warning a used-up account gets before it.
import { bindingWindow, creditsText, meterFor, meterLine, sendWarning, untilText, type ProviderUsage } from "./providerusage.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(`FAIL: ${what}`);
  console.log(`ok - ${what}`);
};
const eq = (got: unknown, want: unknown, what: string) =>
  ok(JSON.stringify(got) === JSON.stringify(want), `${what} — got ${JSON.stringify(got)}`);

const NOW = Date.parse("2026-12-16T00:00:00Z");
const base = { available: true, credits: null, blocked: false, reason: null, resets_free: 0, plan: null,
               read_at: 1, live: false, signed_out: false, error: null };
const claude: ProviderUsage = { ...base, provider: "claude", label: "Claude", account: "1", who: "a@x.com",
  windows: [{ id: "seven_day", name: "week, all models", tag: "WK", percent: 9, resets_at: "2026-12-20T11:00:00Z", severity: "normal" },
            { id: "week_fable", name: "week, Fable only", tag: "FABLE", percent: 40, resets_at: "2026-12-20T11:00:00Z", severity: "normal" }] };
const codex: ProviderUsage = { ...base, provider: "codex", label: "Codex", account: "", who: "machine login",
  blocked: true, reason: "the workspace is out of credits", resets_free: 1,
  credits: { has: false, unlimited: false, balance: null },
  windows: [{ id: "codex_primary", name: "5-hour window", tag: "5H", percent: 100, resets_at: "2026-12-16T01:06:00Z", severity: "exceeded" },
            { id: "codex_secondary", name: "week", tag: "WK", percent: 16, resets_at: "2026-12-22T20:06:00Z", severity: "normal" }] };
const list = [claude, codex];

eq(meterFor(list, "claude", "", 1)?.who, "a@x.com", "a Claude chat reads its login's slot");
eq(meterFor(list, "claude", "1")?.account, "1", "a Claude profile's account is its slot");
eq(meterFor(list, "codex", "")?.provider, "codex", "a Codex chat reads the machine login");
eq(meterFor(list, "codex", "a_1"), null, "an account never read is nothing, not another account's");
eq(meterFor(list, "kimi"), null, "no Kimi meter, no reading");

eq(bindingWindow(claude)?.id, "seven_day", "Claude's send is decided by the shared windows, not a model's own cap");
eq(bindingWindow(codex)?.tag, "5H", "a used-up window decides it");
eq(bindingWindow(null), null, "no meter, no window");

eq(untilText("2026-12-16T01:06:00Z", NOW), "1h 06m", "hours and minutes");
eq(untilText("2026-12-22T20:06:00Z", NOW), "6d 20h", "days past a day");
eq(untilText("2026-12-15T00:00:00Z", NOW), "now", "a past reset is now");

eq(creditsText(codex.credits), "no credits", "no balance, none to spend");
eq(creditsText({ has: true, unlimited: false, balance: "12.50", currency: "USD" }), "credits 12.50 USD", "a balance");
eq(creditsText(null), null, "no credits block, no line");

eq(sendWarning(claude, NOW), null, "an account with room gets no warning");
eq(sendWarning(codex, NOW),
   "Codex is out of usage: the workspace is out of credits; its 5-hour window resets in 1h 06m. This send will likely fail.",
   "a used-up account names why and when it comes back");

eq(meterLine(codex), "5H 0% left · WK 84% left · no credits · OUT", "a Settings row reads every window, the credits and OUT");
eq(meterLine(null), null, "no meter, no line");
