/**
 * An automation being written, and what is wrong with it.
 *
 * The desktop checks everything again. These rules are here because it answers some mistakes
 * with a silent change instead of a refusal: a long prompt is cut, a 21st path is dropped, an
 * unknown mode becomes "edit files". Such a draft doesn't leave the phone.
 */
import type { Auto, Check, Kind, Listing, Parsed, SaveBody, Trigger } from "./wire.ts";

/** Every field of the form, flat, so each keeps its value while the kind changes. Numbers stay text while typed. */
export interface Draft {
  name: string; prompt: string; project: string; mode: string; chat: "new" | "same"; model: string;
  kind: Kind; every: string; unit: 1 | 60 | 1440; check: Check["kind"]; command: string; script: string;
  count: string; start: string; end: string; days: number[]; at: string; paths: string; word: string;
}
export const blank = (project: string): Draft => ({
  name: "", prompt: "", project, mode: "acceptEdits", chat: "new", model: "", kind: "daily", every: "1", unit: 60, check: "none", command: "", script: "",
  count: "1", start: "09:00", end: "18:00", days: [], at: "", paths: "", word: "",
});
function withTrigger(d: Draft, t: Trigger): Draft {
  const out = { ...d, kind: t.kind };
  if (t.kind === "timer") {
    const unit = t.every % 1440 === 0 ? 1440 : t.every % 60 === 0 ? 60 : 1;
    return { ...out, every: String(t.every / unit), unit, check: t.check.kind, command: t.check.kind === "command" ? t.check.command : "", script: t.check.kind === "script" ? t.check.script : "" };
  }
  if (t.kind === "daily") return { ...out, count: String(t.count), start: t.start, end: t.end, days: t.days ?? [] };
  if (t.kind === "once") return { ...out, at: t.at };
  if (t.kind === "path") return { ...out, paths: t.paths.join("\n") };
  return { ...out, word: t.command };
}
export const fromAuto = (a: Auto): Draft => withTrigger({ ...blank(a.project), name: a.name, prompt: a.prompt, mode: a.mode, chat: a.chat, model: a.model ?? "" }, a.trigger);
/** The mode that never asks. It is only ever picked by hand: "don't ask" in a sentence is enough for the desktop to answer with it. */
export const ASKS_NOTHING = "bypassPermissions";
/** What it couldn't read keeps the blank's value; `Parsed.unparsed` says what that was. */
export function fromParsed(p: Parsed, project: string): Draft {
  const x = p.draft, d = { ...blank(x.project || project), name: x.name, prompt: x.prompt, mode: x.mode === ASKS_NOTHING ? "acceptEdits" : x.mode, chat: x.chat, model: x.model };
  return x.trigger ? withTrigger(d, x.trigger) : d;
}

const whole = (s: string): number => (/^\d{1,6}$/.test(s.trim()) ? Number(s) : NaN);
const clock = (s: string): string => { const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim()); return m ? `${m[1]!.padStart(2, "0")}:${m[2]}` : s.trim(); };
const isClock = (s: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const isDate = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d$/.exec(s);
  return !!m && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).getUTCDate() === +m[3]! && +m[2]! >= 1 && +m[2]! <= 12;
};
const pathsOf = (d: Draft): string[] => d.paths.split("\n").map((p) => p.trim()).filter(Boolean);

/** As the desktop keeps it, so that what comes back can be compared. */
export function toTrigger(d: Draft): Trigger {
  if (d.kind === "timer") {
    const check: Check = d.check === "command" ? { kind: "command", command: d.command.trim() } : d.check === "script" ? { kind: "script", script: d.script.trim() } : { kind: "none" };
    return { kind: "timer", every: whole(d.every) * d.unit, check };
  }
  if (d.kind === "daily") return { kind: "daily", count: whole(d.count), start: clock(d.start), end: clock(d.end), days: [...new Set(d.days)].sort((a, b) => a - b) };
  if (d.kind === "once") return { kind: "once", at: d.at.trim().replace(" ", "T") };
  if (d.kind === "path") return { kind: "path", paths: pathsOf(d) };
  return { kind: "telegram", command: d.word.trim().replace(/^\/+/, "").toLowerCase() };
}
export const toBody = (d: Draft): Omit<SaveBody, "id" | "enabled"> => ({
  name: d.name.split(/\s+/).filter(Boolean).join(" "), prompt: d.prompt.trim(), project: d.project, mode: d.mode, chat: d.chat, model: d.model, trigger: toTrigger(d),
});

/** Which field, and what to change. */
export interface Fault { field: "name" | "prompt" | "project" | "mode" | "model" | "when" | "check"; message: string }
export function whenFault(d: Draft): string | null {
  const t = toTrigger(d);
  if (t.kind === "timer") return t.every >= 1 && t.every <= 10080 ? null : "A timer runs every 1 minute to 7 days.";
  if (t.kind === "daily") {
    if (!(t.count >= 1 && t.count <= 48)) return "Run it 1 to 48 times a day.";
    if (!isClock(t.start) || !isClock(t.end)) return "Write times like 09:00.";
    return t.count > 1 && t.end <= t.start ? "The last time has to be after the first." : null;
  }
  if (t.kind === "once") return isDate(t.at) ? null : "Write a date like 2026-12-31 and a time like 09:00.";
  if (t.kind === "path") return !t.paths.length ? "Say which files or folders to watch." : t.paths.length > 20 ? "It can watch 20 paths. The desktop would leave out the rest." : null;
  return /^[a-z0-9_]{1,32}$/.test(t.command) ? null : "A command is one word of letters, numbers and underscores.";
}
export function checkFault(d: Draft): string | null {
  if (d.kind !== "timer" || d.check === "none") return null;
  const s = (d.check === "command" ? d.command : d.script).trim();
  if (!s) return d.check === "command" ? "Write the command, or choose no check." : "Say where the script is, or choose no check.";
  return s.length > (d.check === "command" ? 2000 : 1000) ? "That is too long. The desktop would cut it." : null;
}
export function faults(d: Draft, l: Pick<Listing, "projects" | "modes" | "models" | "kinds">): Fault[] {
  const b = toBody(d), out: Fault[] = [], add = (field: Fault["field"], message: string | null) => { if (message) out.push({ field, message }); };
  add("name", !b.name ? "Give it a name." : [...b.name].length > 80 ? "A name has at most 80 characters. The desktop would cut it." : null);
  add("project", !b.project ? "Pick a project." : l.projects.includes(b.project) ? null : "That desktop doesn't list this project. Pick another.");
  add("when", l.kinds.includes(d.kind) ? whenFault(d) : "That desktop doesn't know this kind of schedule.");
  add("check", checkFault(d));
  add("prompt", !b.prompt ? "Write what the agent should do." : [...b.prompt].length > 8000 ? "A prompt has at most 8,000 characters. The desktop would cut it." : null);
  add("mode", l.modes.includes(b.mode) ? null : "Pick what it may do.");
  add("model", !b.model || l.models.includes(b.model) ? null : "That desktop can't run it with this model. Pick another.");
  return out;
}

/** What decides a run, in one order, so two of them compare as text. */
export function configOf(a: Pick<Auto, "name" | "prompt" | "project" | "mode" | "chat" | "model" | "trigger">): Record<"name" | "prompt" | "project" | "mode" | "chat" | "model" | "trigger", string> {
  const t = a.trigger;
  const trigger = t.kind === "timer" ? [t.kind, t.every, t.check.kind, t.check.kind === "command" ? t.check.command : t.check.kind === "script" ? t.check.script : ""]
    : t.kind === "daily" ? [t.kind, t.count, t.start, t.end, t.days?.length === 7 ? [] : t.days ?? []]
      : t.kind === "once" ? [t.kind, t.at] : t.kind === "path" ? [t.kind, t.paths] : [t.kind, t.command];
  return { name: a.name, prompt: a.prompt, project: a.project, mode: a.mode, chat: a.chat, model: a.model ?? "", trigger: JSON.stringify(trigger) };
}
export type Field = keyof ReturnType<typeof configOf>;
export function changed(a: Parameters<typeof configOf>[0], b: Parameters<typeof configOf>[0]): Field[] {
  const x = configOf(a), y = configOf(b);
  return (Object.keys(x) as Field[]).filter((k) => x[k] !== y[k]);
}

const WHEN: readonly (keyof Draft)[] = ["kind", "every", "unit", "check", "command", "script", "count", "start", "end", "days", "at", "paths", "word"];
/** The same edits on top of what is there now: a field the person left alone takes the new value. When it runs is one field, so two halves never make a third schedule. */
export function rebase(d: Draft, base: Auto, now: Auto): Draft {
  const was = fromAuto(base), is = fromAuto(now), mine = (k: keyof Draft): boolean => JSON.stringify(d[k]) !== JSON.stringify(was[k]), retimed = WHEN.some(mine);
  return Object.fromEntries((Object.keys(d) as (keyof Draft)[]).map((k) => [k, (WHEN.includes(k) ? retimed : mine(k)) ? d[k] : is[k]])) as unknown as Draft;
}
