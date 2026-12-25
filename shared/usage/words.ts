/** Figures and problems as a person reads them. No React, so the checks run it. */
import type { Account, Context, Kind, Limits, UsageProblem, Week, WeekProject } from "./client.ts";

/** As the dashboard's lib/week.ts: "950", "12K", "4.2M". */
export function count(n: number): string {
  if (n >= 999.5e9) return `${(n / 1e12).toFixed(1)}T`;
  if (n >= 999.5e6) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 999.5e3) return `${(n / 1e6).toFixed(1)}M`;
  return n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
}
/** Every digit, for amounts that are read out. */
export const full = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** "45s", "12m", "3.5h", "128h". */
export function span(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  return s < 360_000 ? `${(s / 3600).toFixed(1).replace(/\.0$/, "")}h` : `${full(s / 3600)}h`;
}
/** The same for a screen reader. */
export function spokenSpan(s: number): string {
  const of = (n: number, w: string) => `${full(n)} ${w}${Math.round(n) === 1 ? "" : "s"}`;
  if (s < 60) return of(s, "second");
  if (s < 5400) return of(s / 60, "minute");
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m && h < 100 ? `${of(h, "hour")} ${of(m, "minute")}` : of(s / 3600, "hour");
}
export const some = (n: number, one: string, more = `${one}s`): string => `${full(n)} ${n === 1 ? one : more}`;

/** How long until `at`, both ms: "2h 05m", "3d 4h", "under a minute". */
export function until(at: number, now: number): string {
  const m = Math.floor((at - now) / 60e3), h = Math.floor(m / 60);
  return m < 1 ? "under a minute" : h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}
export function ago(at: number, now: number): string {
  const s = Math.max(0, (now - at) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86_400)} d ago`;
}
/** A moment by the phone's clock, with its day when that isn't today. */
export function moment(at: number, now: number): string {
  const d = new Date(at), time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { weekday: "short", ...(Math.abs(at - now) > 6 * 864e5 ? { month: "short", day: "numeric" } as const : {}) })} ${time}`;
}
export const resetLine = (at: number | null, now: number): string =>
  at === null ? "Reset time not given" : at <= now ? `Was due to reset ${moment(at, now)}, so this may be old` : `Resets ${moment(at, now)}, in ${until(at, now)}`;

/** `tokens` on whatever `of` is, 0 to 100, or null when either side isn't known. */
export const fullness = (c: Pick<Context, "tokens" | "of">): number | null => (c.tokens === null || !c.of ? null : Math.min(100, Math.round((100 * c.tokens) / c.of)));
export type Tone = "ok" | "care" | "bad";
/** The composer's own marks, for a chat on its way to a point it is really set to. On the desktop's scale nothing happens at 100%, so nothing warns. */
export const contextTone = (c: Context): Tone => { const p = c.compacts === "set" ? fullness(c) ?? 0 : 0; return p >= 85 ? "bad" : p >= 75 ? "care" : "ok"; };
/** How full a chat's context is, and what is known of where it compacts. A number is only called its compact point when its turns use it. */
export function contextWords(c: Context, desktop: string): { value: string; part: number | null; tone: Tone; lines: string[] } {
  const part = fullness(c), set = c.compacts === "set", saved = c.point === null ? null : `${full(c.point)} tokens`, lines: string[] = [];
  if (set) {
    lines.push(c.tokens === null ? `This chat is set to compact at ${saved}` : `${count(c.tokens)} tokens when last measured. This chat is set to compact at ${saved}`, "Its model may hold less. This phone can't tell");
  } else {
    if (c.tokens !== null) lines.push("When last measured");
    if (part !== null) lines.push(`The bar is ${part}% of ${count(c.of!)}, ${desktop}'s display scale. That isn't the model's limit, and not a point where this chat compacts`);
    lines.push(c.compacts === "auto" ? "Compacting is on Auto: Claude decides when, and this phone doesn't know where that is"
      : c.compacts === "unset" ? "No compact point is set: Claude decides when, and this phone doesn't know where that is"
      : c.compacts === "agent" ? (saved ? `A compact point of ${saved} is still saved from before. It is only for Claude, so this chat's turns don't use it` : "It runs on another agent than Claude. This phone doesn't know where that one compacts")
      : c.compacts === "elsewhere" ? `Its turns run on another machine, ${saved ? `so the compact point of ${saved} saved on ${desktop} isn't used` : "and this phone doesn't know where it compacts there"}`
      : `${desktop} doesn't say plainly where this chat compacts`);
  }
  return { value: c.tokens === null ? "Not measured yet" : set ? `About ${part}%` : `${count(c.tokens)} tokens`, part, tone: contextTone(c), lines };
}
export const limitTone = (w: { percent: number | null; severity: string }): Tone =>
  (w.percent ?? 0) >= 100 || w.severity === "exceeded" || w.severity === "critical" ? "bad" : w.severity && w.severity !== "normal" ? "care" : "ok";

export const STATE: Record<Account["state"], string> = {
  read: "", blocked: "Used up", signed_out: "Not signed in", reading: "Being read now", failed: "Couldn't be read", none: "No reading yet",
};
/** The desktop doesn't say what one credit is, so neither does this. */
export function creditsLine(c: Account["credits"]): string | null {
  if (!c) return null;
  const cur = c.currency ? ` ${c.currency}` : "";
  if (c.unlimited && c.used === null) return "Unlimited credits";
  if (c.balance !== null) return `Credits left: ${c.balance}${cur}`;
  if (c.used !== null) return c.limit !== null ? `Credits used: ${full(c.used)} of ${full(c.limit)}${cur}` : `Credits used: ${full(c.used)}${cur}, no limit set`;
  return c.has ? "Has credits, amount not given" : "No credits left";
}
/** The account this chat spends, when the desktop named it. Never guessed from the agent alone. */
export const accountOf = (l: Limits, c: Context | null): Account | null =>
  c && c.agent !== null && c.account !== null ? l.accounts.find((a) => a.provider === c.agent && a.account === c.account) ?? null : null;

const KINDS: Record<string, string> = {
  claude: "What the agent wrote", startup: "Start-up", commands: "Commands", files: "Files read", skills: "Skills", helpers: "Helpers",
  you: "Your messages", summary: "Summary", web: "Web", search: "Search", mcp: "MCP tools", other: "Other",
};
/** The five biggest, and the rest as one. */
export function kindRows(kinds: Kind[], most = 5): { name: string; tokens: number }[] {
  const named = kinds.filter((k) => k.kind !== "other"), top = named.slice(0, most), rest = kinds.filter((k) => !top.includes(k)).reduce((n, k) => n + k.tokens, 0);
  return [...top.map((k) => ({ name: KINDS[k.kind] ?? k.kind, tokens: k.tokens })), ...(rest ? [{ name: "Other", tokens: rest }] : [])];
}
export const share = (n: number, of: number): string => { const p = (100 * n) / of; return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`; };

// ── The desktop's week, in the desktop's own days ────────────────────────────

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** shortcut: one offset for the whole week, Monday's. In a week with a clock change "today" and "this hour" are an hour off after it. */
const there = (w: Week, s: number): Date => new Date((s + w.offset) * 1000);
const date = (d: Date): string => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
export const weekName = (w: Week): string => `${date(there(w, w.since))} to ${date(there(w, w.until - 43_200))}`;
/** Where the desktop's clock is in this week, or null when it isn't in it. `now` in ms. */
export function nowIn(w: Week, now: number): { day: number; hour: number } | null {
  const s = now / 1000;
  return s < w.since || s >= w.until ? null : { day: (there(w, s).getUTCDay() + 6) % 7, hour: there(w, s).getUTCHours() };
}
/** Null: not known. A day with no turn isn't in the answer, and that is a real 0. */
export function todayIn(w: Week, now: number): { turns: number; seconds: number } | null {
  if (!w.days || !nowIn(w, now)) return null;
  return w.days[there(w, now / 1000).toISOString().slice(0, 10)] ?? { turns: 0, seconds: 0 };
}
export function change(now: number | null, before: number | null): string | null {
  if (now === null || !before) return null;
  const n = Math.round((100 * (now - before)) / before);
  return n >= 0 ? `${full(n)}% more than the week before` : `${full(-n)}% less than the week before`;
}

/** What to print for each project key: the name it was given, else its folder, with a parent folder where two would read the same. */
export function projectNames(keys: string[], given: Record<string, string> = {}): Map<string, string> {
  const base = (k: string) => { const g = Object.hasOwn(given, k) ? given[k] : ""; return g || k.split("/").filter(Boolean).pop() || "No project"; };
  const twins = new Set(keys.map(base).filter((n, i, all) => all.indexOf(n) !== i));
  return new Map(keys.map((k) => [k, twins.has(base(k)) ? k.replace(/^\//, "") || base(k) : base(k)]));
}
/** By time, as the desktop sorts them. Those without a time come last, and count as not known. */
export function topProjects(all: WeekProject[], most: number | null): { shown: WeekProject[]; rest: WeekProject[] } {
  const by = [...all].sort((a, b) => (b.seconds ?? -1) - (a.seconds ?? -1));
  return most === null || by.length <= most ? { shown: by, rest: [] } : { shown: by.slice(0, most - 1), rest: by.slice(most - 1) };
}
export const sumOf = (ns: (number | null)[]): number | null => (ns.every((n) => n !== null) ? ns.reduce<number>((a, n) => a + n!, 0) : null);

/** A moment by the phone's clock that reads the same anywhere: "25 Dec 09:40". */
export function stamp(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function sayUsageProblem(p: UsageProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": case "uncertain": return `${desktop} didn't answer.`;
    case "wrong_machine": return `Another machine answered at ${desktop}'s address, so its figures aren't shown.`;
    case "address": return `${desktop}'s address needs a look. Open its connection.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to see this.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart. Set both to automatic time.` : `${desktop} didn't accept this phone's signature.`;
    case "access": return `This phone isn't allowed to see this on ${desktop}.`;
    case "unavailable": return `${desktop} runs an older Mystical that doesn't have this. Update it, or restart it if it was just updated.`;
    case "not_found": return `${desktop} doesn't have this chat.`;
    default: return `${desktop} couldn't answer this just now.`;
  }
}
/** Whether looking again may help. */
export const worthAgain = (p: UsageProblem): boolean => p.kind !== "unavailable" && p.kind !== "access" && p.kind !== "not_paired";
