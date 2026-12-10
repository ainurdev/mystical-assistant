/* Automations in the dashboard (bridge/automations.py): the shapes the bridge
 * sends, a trigger in words, the pane's groups and run ticks, and the drafts
 * the New and editor tabs keep.
 *
 * A draft lives here, in localStorage, not in the tab's component: an item
 * tab can be unmounted (App caps how many stay mounted, and a reload drops
 * them all), and a sentence you were writing or an edit autosave hasn't sent
 * yet mustn't go with it. The strip's unsaved dot reads the same store
 * (useAutoDrafts), so it shows whatever tab is on screen. A New draft stays
 * until Create or Discard; an edit's draft goes once the bridge took it.
 *
 * Pure apart from the store and its hook, for autos.check.ts. The Mini App has
 * its own AutomationsPanel with its own copies of the shapes; the bridge keeps
 * its API backward-compatible for it (days and model are kept by a save that
 * leaves them out). */
import { useSyncExternalStore } from "react";

export type Check = { kind: "none" | "command" | "script"; command?: string; script?: string };
export type Trigger =
  | { kind: "timer"; every: number; check: Check }
  | { kind: "daily"; count: number; start: string; end: string; days?: number[] }
  | { kind: "once"; at: string }
  | { kind: "path"; paths: string[] }
  | { kind: "telegram"; command: string };
export type Run = { at: number; why: string; session_id: string; status: string; said?: string; tokens?: number; asked?: boolean };
export type Auto = {
  id: string; name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; trigger: Trigger; enabled: boolean;
  next_at: number | null; running: boolean; waiting?: boolean; runs: Run[]; note: string; model?: string; upcoming?: number[];
};
export type Listing = { automations: Auto[]; projects: string[]; models?: string[]; now?: number };
/** What "Set it up" answers (bridge/autoparse.py). */
export type Parsed = {
  draft: { name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; model: string; trigger: Trigger | null };
  unparsed: string[]; found: string[]; by: "rules" | "model";
};

export const MODES: { id: string; label: string; short: string; note: string }[] = [
  { id: "plan", label: "Read only", short: "read only", note: "It looks and reports, and can't change anything." },
  { id: "acceptEdits", label: "Edit, ask for the rest", short: "edit files", note: "It can edit files. Anything riskier waits and asks you on Telegram." },
  { id: "bypassPermissions", label: "Fully automatic", short: "do anything", note: "It never stops to ask. A bad prompt or a hostile file could do damage before you see it." },
];
export const KINDS: { id: Trigger["kind"]; label: string }[] = [
  { id: "timer", label: "Timer" }, { id: "daily", label: "Times a day" }, { id: "once", label: "Once" }, { id: "path", label: "File or folder" }, { id: "telegram", label: "Telegram" },
];
export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const pad = (n: number) => String(n).padStart(2, "0");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Which weekdays, in words: "weekdays", "weekends", "Mon, Thu". Empty or all seven: "". */
export function daysWords(days?: number[]): string {
  const d = [...new Set(days ?? [])].sort();
  if (!d.length || d.length === 7) return "";
  if (d.join() === "0,1,2,3,4") return "weekdays";
  if (d.join() === "5,6") return "weekends";
  return d.map((x) => DAY_SHORT[x]).join(", ");
}

/** A timer's interval in words: "6 hours", "minute", "2 days". */
export function everyWords(min: number): string {
  if (min % 1440 === 0) return plural(min / 1440, "day");
  if (min % 60 === 0) return plural(min / 60, "hour");
  return plural(min, "minute");
}

/** A trigger in words, as the list and the sentence say it. */
export function triggerWords(t: Trigger, year = new Date().getFullYear()): string {
  if (t.kind === "timer") return `Every ${everyWords(t.every)}${t.check.kind === "none" ? "" : ", if its check says yes"}`;
  if (t.kind === "daily") {
    const on = daysWords(t.days);
    const when = t.count === 1 ? `at ${t.start}` : `${t.count} times, ${t.start} to ${t.end}`;
    return on ? `${on[0].toUpperCase()}${on.slice(1)} ${when}` : t.count === 1 ? `Daily at ${t.start}` : `${t.count} times a day, ${t.start} to ${t.end}`;
  }
  if (t.kind === "once") {
    const d = new Date(t.at);
    return `Once, on ${d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === year ? {} : { year: "numeric" }) })} at ${t.at.slice(11)}`;
  }
  if (t.kind === "path") return `When ${t.paths.length === 1 ? t.paths[0] : `${t.paths.length} paths`} change${t.paths.length === 1 ? "s" : ""}`;
  return `When you send /${t.command}`;
}

/** Everything the full form edits, flat, so every field keeps its value while you switch kinds. */
export type Draft = {
  id?: string; name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; model: string;
  kind: Trigger["kind"]; every: number; unit: number; check: Check["kind"]; command: string; script: string;
  count: number; start: string; end: string; days: number[]; at: string; paths: string; word: string;
};

/** Tomorrow at nine, in the form a datetime-local input takes. */
export const tomorrow = (now = Date.now()) => {
  const d = new Date(now + 86400000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T09:00`;
};

export const blank = (project: string): Draft => ({
  name: "", prompt: "", project, mode: "acceptEdits", chat: "new", model: "", kind: "daily", every: 1, unit: 60, check: "none", command: "", script: "",
  count: 1, start: "09:00", end: "18:00", days: [], at: tomorrow(), paths: "", word: "",
});

/** A trigger into the flat draft, over what the draft already had. */
export function withTrigger(d: Draft, t: Trigger): Draft {
  const out = { ...d, kind: t.kind };
  if (t.kind === "timer") {
    const unit = t.every % 1440 === 0 ? 1440 : t.every % 60 === 0 ? 60 : 1;
    return { ...out, every: t.every / unit, unit, check: t.check.kind, command: t.check.command ?? "", script: t.check.script ?? "" };
  }
  if (t.kind === "daily") return { ...out, count: t.count, start: t.start, end: t.end, days: t.days ?? [] };
  if (t.kind === "once") return { ...out, at: t.at };
  if (t.kind === "path") return { ...out, paths: t.paths.join("\n") };
  return { ...out, word: t.command };
}

export function fromAuto(a: Auto): Draft {
  return withTrigger({ ...blank(a.project), id: a.id, name: a.name, prompt: a.prompt, mode: a.mode, chat: a.chat, model: a.model ?? "" }, a.trigger);
}

export function toTrigger(d: Draft): Trigger {
  if (d.kind === "timer") return { kind: "timer", every: d.every * d.unit, check: { kind: d.check, command: d.command, script: d.script } };
  if (d.kind === "daily") return { kind: "daily", count: d.count, start: d.start, end: d.end, days: d.days };
  if (d.kind === "once") return { kind: "once", at: d.at };
  if (d.kind === "path") return { kind: "path", paths: d.paths.split("\n").map((p) => p.trim()).filter(Boolean) };
  return { kind: "telegram", command: d.word };
}

/** What automations/save takes. */
export const toBody = (d: Draft) => ({
  id: d.id, name: d.name, prompt: d.prompt, project: d.project, mode: d.mode, chat: d.chat, model: d.model, trigger: toTrigger(d),
});

/** A parsed sentence as a draft: what it couldn't read keeps the blank's value. */
export function fromParsed(p: Parsed, project: string): Draft {
  const x = p.draft;
  const d = { ...blank(x.project || project), name: x.name, prompt: x.prompt, mode: x.mode, chat: x.chat, model: x.model };
  return x.trigger ? withTrigger(d, x.trigger) : d;
}

// --- The pane ------------------------------------------------------------------------------

export type Tick = "ok" | "asked" | "failed" | "running" | "none";
/** One run as a tick: green ok, amber asked, red failed. */
export const tickOf = (r: Run): Tick =>
  r.status === "running" ? "running" : r.status === "error" ? "failed" : r.asked ? "asked" : "ok";
/** The last ten runs, oldest first, padded in front with "none" so the newest is always on the right. */
export function lastTen(runs: Run[]): Tick[] {
  const t = runs.slice(-10).map(tickOf);
  return [...Array<Tick>(10 - t.length).fill("none"), ...t];
}

export type Group = "needs" | "on" | "off";
/** Needs you: waiting on an answer now, or it said something's wrong, or its last run failed. */
export function groupOf(a: Auto): Group {
  const last = a.runs[a.runs.length - 1];
  if (a.waiting || (a.enabled && a.note) || (a.enabled && !a.running && last?.status === "error")) return "needs";
  return a.enabled ? "on" : "off";
}

/** "in 8h", "in 12m", "in 2d", "now". */
export function inWords(sec: number, now: number): string {
  const s = Math.max(0, sec - now);
  if (s < 60) return "now";
  if (s < 3600) return `in ${Math.round(s / 60)}m`;
  if (s < 86400 * 2) return `in ${Math.round(s / 3600)}h`;
  return `in ${Math.round(s / 86400)}d`;
}

/** A clock time, with the day when it isn't today: "09:00", "Mon 09:00", "14 Dec 09:00". */
export function clockWords(sec: number, now: number): string {
  const d = new Date(sec * 1000), n = new Date(now * 1000);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return hm;
  if (sec - now < 6 * 86400) return `${DAY_SHORT[(d.getDay() + 6) % 7]} ${hm}`;
  return `${d.getDate()} ${d.toLocaleDateString([], { month: "short" })} ${hm}`;
}

/** What the row's right side says: [main, under]. */
export function nextWords(a: Auto, now: number): [string, string] {
  if (a.waiting) return ["needs you", ""];
  if (a.running) return ["running", ""];
  if (!a.enabled) return ["off", ""];
  if (a.next_at) return [inWords(a.next_at, now), clockWords(a.next_at, now)];
  if (a.trigger.kind === "path") return ["on change", ""];
  if (a.trigger.kind === "telegram") return [`on /${a.trigger.command}`, ""];
  return ["", ""];
}

/** Dots on the next-24-h strip: where each upcoming run falls, 0 to 1 from now. */
export function strip(autos: Auto[], now: number, span = 86400): { at: number; x: number; name: string; id: string }[] {
  return autos.filter((a) => a.enabled).flatMap((a) => (a.upcoming ?? [])
    .filter((t) => t > now && t <= now + span).map((t) => ({ at: t, x: (t - now) / span, name: a.name, id: a.id })))
    .sort((p, q) => p.at - q.at);
}

/** Runs a day, from the trigger, for a month's estimate. Null when it depends on something happening. */
export function runsPerDay(t: Trigger): number | null {
  if (t.kind === "timer") return 1440 / t.every;
  if (t.kind === "daily") return t.count * ((t.days?.length || 7) / 7);
  return null;
}

/** The middle of what runs used, or null when none said. */
export function typicalTokens(runs: Run[]): number | null {
  const t = runs.map((r) => r.tokens).filter((x): x is number => typeof x === "number" && x > 0).sort((a, b) => a - b);
  if (!t.length) return null;
  return t.length % 2 ? t[(t.length - 1) / 2] : Math.round((t[t.length / 2 - 1] + t[t.length / 2]) / 2);
}

/** "12k", "1.2M", "850". */
export function tokenWords(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

/** This week's runs, Monday first: how many each day and the worst of them. */
export function week(runs: Run[], now: number): { n: number; worst: Tick }[] {
  const d = new Date(now * 1000);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime() / 1000;
  const days = Array.from({ length: 7 }, () => ({ n: 0, worst: "none" as Tick }));
  const rank: Tick[] = ["none", "ok", "running", "asked", "failed"];
  for (const r of runs) {
    const i = Math.floor((r.at - monday) / 86400);
    if (i < 0 || i > 6) continue;
    days[i].n += 1;
    const t = tickOf(r);
    if (rank.indexOf(t) > rank.indexOf(days[i].worst)) days[i].worst = t;
  }
  return days;
}

// --- Drafts ----------------------------------------------------------------------------------

/** The New tab: the sentence, where it's got to, and the draft it became. */
export type NewDraft = { text: string; stage: "ask" | "preview" | "form"; d: Draft; notes: string[]; found?: string[]; by?: string };
type Store = { new?: NewDraft; edits: Record<string, Draft> };

const KEY = "hud-auto-drafts";
const read = (): Store => {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(KEY) || "null") as Store | null;
    return s && typeof s === "object" && s.edits && typeof s.edits === "object" ? s : { edits: {} };
  } catch { return { edits: {} }; }
};
let store: Store = read();
const subs = new Set<() => void>();
const write = (next: Store) => {
  store = next;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  subs.forEach((f) => f());
};

export const newDraft = (): NewDraft | undefined => store.new;
export const putNew = (n: NewDraft | null) => write({ ...store, new: n ?? undefined });
export const editDraft = (id: string): Draft | undefined => store.edits[id];
export function putEdit(id: string, d: Draft | null) {
  const edits = { ...store.edits };
  if (d) edits[id] = d; else delete edits[id];
  write({ ...store, edits });
}

/** Has the New tab got anything you'd lose? */
export const newIsDirty = (n?: NewDraft) => !!n && !!(n.text.trim() || n.d.prompt.trim() || n.d.name.trim());

/** The automation tabs holding unsaved work, by the id their item carries ("new" for New). */
export function dirtyIds(s: Store = store): Set<string> {
  const out = new Set(Object.keys(s.edits));
  if (newIsDirty(s.new)) out.add("new");
  return out;
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Re-renders on any draft change; the store as it is now. */
export const useAutoDrafts = () => useSyncExternalStore(subscribe, () => store);
