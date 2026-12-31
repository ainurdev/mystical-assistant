/**
 * What the screens say. Every sentence a person confirms is put together here from the plan's own
 * fields, never by a model and never from words the desktop or an agent wrote.
 */
import { hhmm, slots, wall, zoneName, type Zone } from "./clock.ts";
import { bound, type AutoProblem, type Fate, type Follow, type Moment, type Place, type Plan } from "./client.ts";
import { ASKS_NOTHING, type Field } from "./draft.ts";
import type { Auto, Kind, RunRow, Trigger } from "./wire.ts";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MODES: Record<string, { label: string; note: string }> = {
  plan: { label: "Read only", note: "The agent looks and reports, and can't change anything." },
  acceptEdits: { label: "Edit files, ask for the rest", note: "The agent changes files without asking. Anything riskier waits for your answer, and nothing else of this automation starts until you give it." },
  bypassPermissions: { label: "Do anything", note: "The agent never stops to ask. It can run any command, change or delete files, and reach the network. A bad prompt or a hostile file can do damage before you see it." },
};
/** Modes only a chat has (config.py MINIAPP_PERMISSION_MODES), for one that waits. */
const CHAT_MODES: Record<string, string> = { default: "Ask before each change", auto: "Work by itself, and stop at what looks risky" };
export const KINDS: Record<Kind, string> = { timer: "Every so often", daily: "Times a day", once: "Once", path: "When files change", telegram: "Telegram command" };
export const modeName = (mode: string | null): string => (mode === null ? "Not known" : MODES[mode]?.label ?? CHAT_MODES[mode] ?? `Not known ("${mode}")`);

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;
const every = (min: number): string => (min % 1440 === 0 ? plural(min / 1440, "day") : min % 60 === 0 ? plural(min / 60, "hour") : plural(min, "minute"));
export function daysWords(days: readonly number[] | undefined): string {
  const d = [...new Set(days ?? [])].sort((a, b) => a - b);
  return !d.length || d.length === 7 ? "" : d.join() === "0,1,2,3,4" ? "Weekdays" : d.join() === "5,6" ? "Weekends" : d.map((x) => DAYS[x]).join(", ");
}
/** Times in it are the desktop's. */
export function triggerWords(t: Trigger): string {
  switch (t.kind) {
    case "timer": return `Every ${every(t.every).replace(/^1 /, "")}${t.check.kind === "none" ? "" : ", if its check says yes"}`;
    case "daily": {
      const on = daysWords(t.days), when = t.count === 1 ? `at ${t.start}` : `${t.count} times, ${t.start} to ${t.end}`;
      return `${on || "Every day"} ${when}`;
    }
    case "once": return `Once, on ${Number(t.at.slice(8, 10))} ${MONTHS[Number(t.at.slice(5, 7)) - 1] ?? ""} ${t.at.slice(0, 4)} at ${t.at.slice(11)}`;
    case "path": return t.paths.length === 1 ? `When ${t.paths[0]} changes` : `When one of ${t.paths.length} paths changes`;
    case "telegram": return `When /${t.command} is sent to the bot`;
    default: return "On a schedule this app doesn't know";
  }
}
/** Runs in a day at most, or null when something else decides. */
export const perDay = (t: Trigger): number | null => (t.kind === "timer" ? Math.max(1, Math.round(1440 / t.every)) : t.kind === "daily" ? new Set(slots(t)).size : null);

/** By the desktop's clock: "14:05", "Mon 09:00", "3 Jan 09:00". Without its clock: "in 3 h". */
export function atWords(at: number, now: number, z: Zone | null): string {
  if (!z) return agoOrIn(at, now);
  const a = wall(at, z), n = wall(now, z), near = Math.abs(at - now);
  if (a.y === n.y && a.m === n.m && a.d === n.d) return hhmm(a);
  if (near < 6 * 86400) return `${DAYS[a.day]} ${hhmm(a)}`;
  return `${a.d} ${MONTHS[a.m - 1]}${a.y === n.y ? "" : ` ${a.y}`}${at > now ? ` ${hhmm(a)}` : ""}`;
}
/** A coming time by the desktop's clock of that day. */
export const momentWords = (m: Moment, now: number, z: Zone | null): string => atWords(m.at, now, z && m.offset !== null ? { offset: m.offset, shifting: false } : null);
export function agoOrIn(at: number, now: number): string {
  const s = Math.abs(at - now), n = s < 60 ? null : s < 3600 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`;
  return n === null ? "now" : at > now ? `in ${n}` : `${n} ago`;
}
export function zoneWords(desktop: string, now: number, z: Zone | null, phone: number | null): string {
  if (!z) return `Times are ${desktop}'s own clock, which couldn't be read just now.`;
  const other = phone !== null && phone !== z.offset ? ` This phone is on ${zoneName(phone)}.` : "";
  return `Times are ${desktop}'s own clock, ${zoneName(z.offset)}: ${hhmm(wall(now, z))} there now.${other}${z.shifting ? " Its clocks change within days, so a time here can be off by that." : ""}`;
}

export type Group = "needs" | "on" | "off";
const last = (a: Auto): RunRow | undefined => a.runs.at(-1);
/** Its last run is written down as going on, but the desktop doesn't follow one: after a restart, or off and on. */
export const lostRun = (a: Auto): boolean => !a.running && last(a)?.status === "running";
export function groupOf(a: Auto, f?: Follow): Group {
  if (a.waiting || (a.enabled && a.chat === "same" && !!f && (!f.ok || bound(f.place))) || (a.enabled && (!!a.note || (!a.running && last(a)?.status === "error"))) || lostRun(a)) return "needs";
  return a.enabled ? "on" : "off";
}
export function stateWords(a: Auto, now: number, z: Zone | null): string {
  if (a.waiting) return "Waits for your answer";
  if (a.running) return "Running";
  if (lostRun(a)) return "Last run: not known";
  if (!a.enabled) return "Paused";
  if (a.next_at && a.trigger.kind === "once") return `Next ${agoOrIn(a.next_at, now)}`;   // the wall time stands beside it, and this day's offset may not be that day's
  if (a.next_at) { const at = atWords(a.next_at, now, z), t = agoOrIn(a.next_at, now); return at === t ? `Next ${t}` : `Next ${at}, ${t}`; }
  return a.trigger.kind === "path" || a.trigger.kind === "telegram" ? "On, waiting for it" : "On";
}
export function runWords(r: RunRow, a: Auto): { word: string; tone: "ok" | "care" | "bad" | "quiet" } {
  if (r.status === "running") return r === last(a) && a.running ? { word: a.waiting ? "Waits for your answer" : "Running", tone: "care" } : { word: "Not known how it ended", tone: "care" };
  if (r.status === "done") return r.asked ? { word: "Finished, after it asked you", tone: "care" } : { word: "Finished", tone: "ok" };
  return r.status === "error" ? { word: "Failed", tone: "bad" } : { word: r.status, tone: "quiet" };
}
/** The desktop's own English for why, in the app's words where it knows them. */
export function whyWords(why: string): string {
  return why === "you pressed Run now" ? "Run now was pressed" : why.replace(/^its timer$/, "Its timer").replace(/^its /, "Its ");
}

export function placeWords(p: Place): string {
  const on = p.branch ? `, on ${p.branch}` : "", also = p.strays ? `\nIts agent last worked in ${p.strays}` : "";
  return also ? placeWords({ ...p, strays: undefined }) + also : p.kind === "main" ? `Main checkout${on}${p.path ? `\n${p.path}` : ""}` : `Worktree of the chat it continues${on}\n${p.path}`;
}
const FIELDS: Record<Field, string> = { name: "its name", prompt: "its prompt", project: "its project", mode: "what it may do", chat: "where its runs go", model: "its model", trigger: "when it runs" };
export const fieldsWords = (f: readonly Field[]): string => f.map((x) => FIELDS[x]).join(", ");

export interface Fact { label: string; value: string; mono?: boolean }
export interface Review { title: string; button: string; danger: boolean; facts: Fact[]; /** What follows from it. */ notes: string[]; cares: string[]; /** The words of the second yes, when it takes one. */ free: string | null }

/** What a person reads before the yes. `desktop` is the phone's name for the machine; its id tells two of the same name apart. */
export function review(p: Plan, desktop: string): Review {
  const q = p.ask, facts: Fact[] = [], notes: string[] = [], cares: string[] = [];
  const row = p.row, name = "draft" in q ? q.draft.name.trim() : row?.name ?? "";
  const mark = p.nodeId.slice(0, 6), machine = p.desktop === desktop ? `${desktop} (${mark})` : `${desktop}, which calls itself ${p.desktop} (${mark})`;
  const wait = "wait" in q ? q.wait : null, project = wait ? wait.project : "draft" in q ? q.draft.project : row?.project ?? "";
  const add = (label: string, value: string, mono = false) => { facts.push({ label, value, mono }); };
  add("Desktop", machine);
  if (wait) add("Chat", wait.title ?? "Without a title"); else if (name && q.do !== "test" && q.do !== "script") add("Automation", name);
  if (project) add("Project", p.projectName && p.projectName !== project ? `${p.projectName}, ${project}` : project);
  if (p.place) add(q.do === "test" ? "The check runs in" : "Works in", placeWords(p.place));
  if (p.run && q.do !== "script" && q.do !== "try") add("When", triggerWords(p.run.trigger));
  if (p.next.length) add("Next runs there", p.next.map((t) => momentWords(t, p.now, p.zone)).join("\n"));
  if (p.run && q.do !== "script" && p.run.trigger.kind !== "path" && p.run.trigger.kind !== "telegram" && q.do !== "try") add("Clock", p.zone ? `${desktop}'s own, ${zoneName(p.zone.offset)}` : `${desktop}'s own. Its time zone isn't known now`);
  if (p.run && q.do === "script") add("The script should check", p.run.prompt);
  else if (p.run) add("The agent is asked", p.run.prompt);
  if (wait?.then && q.do === "wake") add("It said it would", wait.then);
  if (p.run) { add("It may", modeName(p.run.mode)); if (q.do !== "script") add("Model", p.run.model || `${desktop}'s default`); }
  if (q.do === "wake") add("It may", modeName(wait!.mode));
  if (q.do === "script") add("Saves to", q.draft.script.trim(), true);
  const t = p.run?.trigger ?? ("draft" in q ? p.post.body.trigger as Trigger | undefined : undefined);
  const check = t?.kind === "timer" && t.check.kind !== "none" ? t.check : null;
  if (check && q.do !== "try" && q.do !== "script" && q.do !== "run") add(check.kind === "command" ? "Check, a command" : "Check, a script", check.kind === "command" ? check.command : check.script, true);

  if (p.twins) cares.push(`${plural(p.twins, "other automation")} on ${desktop} ${p.twins === 1 ? "has" : "have"} the same name.`);
  if (p.moved.length) cares.push(`Changed there since this list was read: ${fieldsWords(p.moved)}. What stands here is what is there now.`);
  if (p.astray) cares.push(`${p.astray} It is only saved, and stays paused. This app won't turn it on like this.`);
  else if (q.do === "save" && row && p.place && bound(p.place)) cares.push(`It is only saved, and stays paused. This app won't turn it on while it goes on in a worktree's chat, because ${desktop} can't hold it to that worktree.`);
  const same = "draft" in q ? q.draft.chat === "same" : row?.chat === "same";
  if (q.do === "run" && p.place && bound(p.place)) {
    cares.push(`The worktree is there now. ${desktop} doesn't check it again when it starts: if it is removed in between, this goes on in the main checkout without saying so.`);
    cares.push(`If a usage limit or a fault at the model provider stops this run, ${desktop} goes on with it later by itself. If the worktree is gone by then, that part runs in the main checkout, and this app can't hold it back.`);
  }
  if (q.do === "try" && same) notes.push("The draft says to go on in one chat. This one run doesn't: it gets a new chat, in the main checkout.");
  if (same && (q.do === "resume" || (q.do === "create" && q.on) || (q.do === "save" && row?.enabled))) notes.push("It goes on in one chat, which works in the main checkout. If that chat moves into a worktree later, this app can only warn you: the desktop goes on starting it.");
  if (p.run || q.do === "wake") notes.push(`An agent starts${q.do === "create" || q.do === "resume" || q.do === "save" ? " at those times" : ""} on ${desktop}. What it is asked and what it reads goes to that desktop's model provider.`);
  const mode = p.run?.mode;
  if (mode) (p.needsFree ? cares : notes).push(MODES[mode]?.note ?? "What it may do isn't known.");
  if (p.run && t && (q.do === "create" || q.do === "save" || q.do === "resume")) {
    const n = perDay(t);
    if (n !== null) notes.push(`Up to ${plural(n, "run")} a day. Each one uses the desktop's model allowance.`);
    if (t.kind === "path") notes.push(`Up to 12 runs an hour, when files change.`);
    if (check) cares.push(`The check runs on ${desktop} each time as a plain command, in the main checkout, whatever the agent may do.`);
    if (t.kind === "daily") notes.push(`On the day ${desktop}'s clocks change, its runs are an hour off.`);
    if (t.kind === "daily" || t.kind === "once") notes.push(`A time missed while ${desktop} was off is made up once, up to 12 hours late.`);
  }
  switch (q.do) {
    case "create":
      if (!q.on) notes.unshift("It is made paused. Nothing runs until you turn it on, or press Run now.");
      break;
    case "save":
      if (p.atOnce === true) cares.unshift(`Saving starts a run within seconds: by ${desktop}'s count this time has passed since the last one.`);
      if (p.atOnce === "unknown") cares.unshift("Saving may start a run within seconds. The desktop didn't say when it last ran.");
      if (row && !row.enabled && !row.spent) notes.unshift("It stays paused.");
      if (row?.spent && t?.kind === "once" && t.at !== row.spent) cares.unshift("Its new time also turns it on.");
      if (row?.running) notes.push("The run going on now keeps the old settings.");
      break;
    case "run":
      notes.unshift(`It starts now${check ? ", without its check," : ""} and doesn't change its schedule. If its chat is busy it is refused, not kept for later.`);
      if (row && !row.enabled) notes.unshift("It is paused, and stays paused. Run now works all the same.");
      if (row && lostRun(row)) cares.unshift("How the last run ended isn't known. It may still be going on, and this could start a second beside it. Open its chat first.");
      break;
    case "resume":
      notes.unshift("It counts from now: nothing it missed while paused is made up.");
      if (row && lostRun(row)) cares.unshift("How the last run ended isn't known. If it still goes on, the next one can start beside it.");
      break;
    case "pause":
      notes.push("It starts nothing by itself until you turn it on. Run now still works.");
      if (row?.running) cares.push(`The run going on now isn't stopped: do that in its chat. Turned on again before it ends, ${desktop} loses track of it and can start a second.`);
      if (row?.trigger.kind === "timer" && row.trigger.check.kind !== "none") cares.push("If its check is running at this moment, one more run can still start.");
      break;
    case "remove":
      notes.push(`It and its list of runs go from ${desktop} for good. The chats of its runs stay.`);
      if (row?.running) cares.push("The run going on now isn't stopped: do that in its chat.");
      if (row?.trigger.kind === "timer" && row.trigger.check.kind !== "none") cares.push("If its check is running at this moment, one more run can still start.");
      break;
    case "try": notes.unshift("It starts now, once, in a chat of its own. The automation isn't saved."); break;
    case "test": cares.push(`This really runs it on ${desktop}, now, for at most 60 seconds, in the main checkout${p.place?.path ? `, ${p.place.path}` : ""}, and never in a worktree. It has all the rights of ${desktop}'s owner: it can change files and use the network, and nothing asks first.`); notes.push("No agent starts, and nothing goes to a model."); break;
    case "script": notes.unshift("An agent starts a chat, drafts the script and runs it to try it. It saves it when you say so in that chat."); break;
    case "wake": notes.push("The chat goes on before the other one is done.", `${desktop} puts this in the chat's queue. It starts right away when the chat is free, and later when it is busy or its queue is paused.`, "The chat works in the main checkout now. If it is moved into a worktree before this starts, it runs there."); if (p.needsFree) cares.push(wait!.mode === ASKS_NOTHING ? MODES.bypassPermissions!.note : "This app doesn't know what this chat may do without asking."); break;
    case "unwait": notes.push("The chat stops waiting and does nothing by itself, also when the other one is done. Write in it to go on."); break;
  }
  if (q.do === "run" || q.do === "create" || q.do === "resume") notes.push(`When a run ends, ${desktop} sends its first line to Telegram if it has a bot, also in quiet hours.`);
  const TITLES: Record<Plan["ask"]["do"], [string, string]> = {
    create: ["Make this automation?", q.do === "create" && !q.on ? "Make it, paused" : "Make it and turn it on"], save: ["Save these changes?", p.atOnce === true ? "Save, and let it run" : "Save"],
    run: ["Run this now?", "Run it now"], pause: ["Pause this?", "Pause"], resume: ["Turn this on?", "Turn on"], remove: ["Remove this automation?", "Remove"],
    try: ["Run this draft once?", "Run it once"], test: ["Run the check once?", "Run the check"], script: ["Start a chat for the script?", "Start the chat"],
    wake: ["Let this chat go on now?", "Go on now"], unwait: ["End this wait?", "End the wait"],
  };
  const [title, button] = TITLES[q.do];
  return { title, button: `${button} on ${desktop}`, danger: q.do === "remove", facts, notes, cares, free: p.needsFree ? ((mode ?? wait?.mode) === ASKS_NOTHING ? `Yes, it may do anything on ${desktop} without asking` : `Yes, start it though I don't know what it may do on ${desktop}`) : null };
}

export const DONE: Record<Plan["ask"]["do"], string> = {
  create: "Made", save: "Saved", run: "Started", pause: "Paused", resume: "Turned on", remove: "Removed", try: "Started once", test: "The check ran", script: "The chat started", wake: "The chat goes on", unwait: "The wait is over",
};
/** After no answer. */
export function fateWords(p: Plan, f: Fate, desktop: string): string {
  if (f.state === "unknown") return `Still not known. ${f.message}`;
  const seen: Record<Plan["ask"]["do"], string> = {
    create: "An automation like yours is there now.", save: "Your changes are there now.", run: "A run started there since.", pause: "It is paused now.", resume: "It is on now.", remove: "It is gone there.",
    try: "A chat of that name started there since.", test: "", script: "A chat of that name started there since.", wake: "It doesn't wait any more.", unwait: "It doesn't wait any more.",
  };
  if (f.state === "looks_done") return `It looks done. ${seen[p.ask.do]} Someone at ${desktop} could have done the same.`;
  return `Nothing of it is there now. It can still arrive, so look once more before you do it again: a second time could mean two.`;
}

export function sayProblem(p: AutoProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} doesn't answer. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer in time. It may have been done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `${desktop}'s address needs a look, under its connection.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.` : p.why === "network" ? `${desktop} doesn't let this phone in over this network.` : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "access": return `Automations need full access to ${desktop}, and this phone has less. Its owner can change that there, under Settings, Nodes.`;
    case "off": return `Automations are switched off on ${desktop}. They come with its Experimental switch, which is in its Settings.`;
    case "unavailable": return `${desktop} doesn't have this.`;
    case "not_found": return `It isn't on ${desktop} any more.`;
    case "desktop": return `${desktop} couldn't answer that. Nothing was changed.`;
    case "changed": return p.fields.length ? `${p.message} Different: ${fieldsWords(p.fields)}. Nothing was sent.` : `${p.message} Nothing was sent.`;
    case "unsafe": return `${p.message} So it can't be turned on, or changed while it is on, from here. Nothing was sent.`;
    case "folder": return `${p.message} Nothing was started. ${"Edit it to use a new chat each time, or look at it on the desktop."}`;
    case "held": return `${p.message} Nothing was sent. ${heldWords(desktop)}`;
    case "conflict": case "invalid": return p.message;
  }
}

/** Why a wait can't go on from here, and what can be done with that same chat. */
export const heldWords = (desktop: string): string => `Going on would put it in ${desktop}'s queue, which keeps no folder, so it could start in another one without saying so. To go on, open this same chat on ${desktop}, see that its folder is still there, and press RESUME NOW there. Or end the wait here, which starts nothing. If you do neither, ${desktop} wakes this chat by itself when the other one is done, by that same queue.`;

/** Notice groups by the desktop's keys, in its order. One this app doesn't know shows its key. */
export const NOTICE_GROUPS: Record<string, string> = {
  ask: "Questions and approvals", account: "Sign-in, limits, credits", done: "Finished", failed: "Failed", parked: "Paused by a limit", resumed: "Resumed, retried, waiting", started: "Started",
  pr: "Pull requests", tickets: "Tickets", team: "From teammates", bridge: "Mystical itself", updates: "Updates", weekly: "Weekly report", calls: "Laggy calls",
  rv_offer: "Rivendell: offers", rv_held: "Rivendell: held", rv_done: "Rivendell: done", rv_brief: "Rivendell: briefs", rv_health: "Rivendell: client health", rv_failed: "Rivendell: failed", rv_link: "Rivendell: link",
};
export const ROUTES = { off: "Never", away: "When away", always: "Always" } as const;

/** Above the button that turns a sentence into a form. */
export const parseWords = (desktop: string): string => `The button sends your sentence to ${desktop}. If its own rules find no time in it, ${desktop} sends the sentence and the names of its projects to Claude, a small model, once. Its Auto setup switch turns that off. No automation is saved or run.`;
/** For one in the list that goes on in a chat: what can go wrong with its folder, or null. */
export function followWords(a: Auto, f: Follow | undefined, desktop: string): string | null {
  if (a.chat !== "same" || !f || (f.ok && !bound(f.place))) return null;
  const what = f.ok ? `It goes on in a chat that works in a worktree, ${f.place.kind === "worktree" ? f.place.path : f.place.strays}. If that is gone when a run starts, ${desktop} goes on in the main checkout without saying so.` : f.message;
  return a.enabled ? `${what} It is on, and this app can't hold it back. Pause it, or edit it to use a new chat each time.` : `${what} This app won't turn it on like this. Edit it to use a new chat each time.`;
}
