// What every provider's account has left, in one shape (bridge/provider_usage.py):
// Claude's logins, Codex, Kimi. The USAGE tab lists them, the composer's chip reads the
// open chat's, and a used-up one warns before a send. Pure, so the check runs it under node.

export interface UsageWindow {
  id: string;
  name: string;            // "5-hour window", "week", "week, Fable only"
  tag: string;             // "5H", "WK", "FABLE"
  percent: number;         // used
  resets_at: string | null;
  severity: string;        // normal | warning | critical | exceeded
}
export interface UsageCredits { has: boolean; unlimited: boolean; balance: string | null; currency?: string | null; used?: number | null; limit?: number | null }
export interface ProviderUsage {
  provider: string;        // claude | codex | kimi
  label: string;
  account: string;         // a Claude login's slot, or an agent account id ("" = machine login)
  who: string;             // its email, alias or "machine login"
  available: boolean;
  windows: UsageWindow[];
  credits: UsageCredits | null;
  blocked: boolean;        // a send would be refused now
  reason: string | null;
  resets_free: number;     // Codex's free limit resets on the account
  plan: string | null;
  read_at: number | null;
  live: boolean;
  signed_out: boolean;
  error: string | null;
  reading?: boolean;
}
export interface ProviderUsageInfo { providers: ProviderUsage[] }

/** The meter of the account a chat on this agent spends: a Claude login's slot, an agent
 *  account's id, or the agent's machine login. null when there's none to show. */
export function meterFor(list: ProviderUsage[] | undefined, agent = "claude", account = "", slot?: number | null): ProviderUsage | null {
  if (!list?.length) return null;
  if (agent === "claude") {
    const s = String(slot ?? (/^\d+$/.test(account) ? account : "1"));
    return list.find((m) => m.provider === "claude" && m.account === s) ?? null;
  }
  return list.find((m) => m.provider === agent && m.account === (account || "")) ?? null;
}

/** The window that decides whether a send goes through: a used-up one (the one that
 *  comes back last), else the one with least left. null for none. */
export function bindingWindow(m: ProviderUsage | null): UsageWindow | null {
  if (!m?.windows.length) return null;
  const shared = m.provider === "claude" ? m.windows.filter((w) => w.id === "five_hour" || w.id === "seven_day") : m.windows;
  const ws = shared.length ? shared : m.windows;
  const spent = ws.filter((w) => w.percent >= 100);
  if (spent.length) return spent.reduce((a, w) => ((w.resets_at ?? "") > (a.resets_at ?? "") ? w : a));
  return ws.reduce((a, w) => (w.percent > a.percent ? w : a));
}

/** "2h 05m", "3d 4h", "now". */
export function untilText(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const ms = Date.parse(iso) - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "now";
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/** What the credits line says: "no credits", "credits 12.50 USD", "unlimited credits"; null for none. */
export function creditsText(c: UsageCredits | null): string | null {
  if (!c) return null;
  if (c.unlimited) return "unlimited credits";
  if (c.balance != null && c.balance !== "") return `credits ${c.balance}${c.currency ? ` ${c.currency}` : ""}`;
  if (c.used != null && c.limit != null) return `credits ${c.used}/${c.limit}${c.currency ? ` ${c.currency}` : ""}`;
  return c.has ? "has credits" : "no credits";
}

/** The composer's warning before a send on a used-up account, naming when it comes back;
 *  null when the account can take a turn (or nothing is known). */
export function sendWarning(m: ProviderUsage | null, now = Date.now()): string | null {
  if (!m?.blocked) return null;
  const w = bindingWindow(m);
  const back = w && w.percent >= 100 && w.resets_at ? `; its ${w.name} resets in ${untilText(w.resets_at, now)}` : "";
  return `${m.label}${m.who && m.who !== "machine login" ? ` (${m.who})` : ""} is out of usage: ${m.reason ?? "a limit is used up"}${back}. This send will likely fail.`;
}

/** One account on one line, for a Settings row: "5H 0% left · WK 84% left · no credits · OUT". */
export function meterLine(m: ProviderUsage | null): string | null {
  if (!m || (!m.windows.length && !m.credits)) return null;
  const parts = m.windows.map((w) => `${w.tag} ${Math.max(0, 100 - w.percent)}% left`);
  const c = creditsText(m.credits);
  if (c) parts.push(c);
  if (m.blocked) parts.push("OUT");
  return parts.join(" · ");
}
