/** A profile, a change and what became of it, as a person reads them. No screen makes up its own. */
import { networkOf } from "../node/address.ts";
import type { Option, PairedNode } from "../node/index.ts";
import { agentName, loginName, type AgentMove, type AgentProfile, type NewChats, type Outcome, type ProfileList, type ProfileProblem, type Review, type Waiting } from "./client.ts";
import { looser, modeView, needsCare, type ModeView } from "./modes.ts";

export interface Line { tone: "plain" | "warn"; text: string }
export interface Asked { title: string; lines: Line[]; yes: string; no: string; care: boolean }
export interface Told { tone: "ok" | "warn"; title: string; body: string }

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const names = (xs: readonly string[], most = 3): string => {
  const shown = xs.slice(0, most), more = xs.length - shown.length;
  const all = more ? [...shown, `${more} more`] : shown;
  return all.length < 2 ? all[0] ?? "" : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
const short = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n));
const plain = (text: string): Line => ({ tone: "plain", text });
const warn = (text: string): Line => ({ tone: "warn", text });
const nameIn = (l: ProfileList, id: string | null | undefined): string => l.profiles.find((p) => p.id === id)?.name ?? "";
const projectNames = (l: ProfileList, keys: readonly string[]): string => names(keys.map((k) => l.projects.find((p) => p.key === k)?.name ?? k));

/**
 * Two desktops may have one name. Then an address in the home network or in Tailscale tells them
 * apart, or else the start of the id each says to anyone. Never a name out of an address: a
 * Cloudflare one is the way in to that desktop, and this text ends up in screenshots.
 */
export function tellApart(nodes: readonly Pick<PairedNode, "id" | "name" | "endpoint">[], nodeId: string): string {
  const n = nodes.find((x) => x.id === nodeId);
  if (!n) return "That desktop";
  const twins = nodes.filter((x) => x.name.trim() === n.name.trim());
  if (twins.length < 2) return n.name;
  const { transport, host } = n.endpoint, shown = transport !== "cloudflare" && /^[\d.]+$/.test(host) && networkOf(host) === transport;
  return `${n.name} (${shown && twins.filter((x) => x.endpoint.host === host).length < 2 ? host : `id ${n.id.slice(0, 6)}`})`;
}

export function sayProfileProblem(p: ProfileProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone may use the profiles on ${desktop}, not change them. Someone can allow it there, under Paired devices.`;
    case "unavailable": return p.why === "experimental_off" ? `This chat has run, and ${desktop} only moves such a chat to another agent with its experimental features on. Start a new chat for the other agent, or turn them on there.`
      : p.message === "not found" ? `${desktop} runs an older Mystical that doesn't have this.` : sentence(p.message);
    case "not_found": return p.message === "not found" ? `That isn't on ${desktop} any more.` : sentence(p.message);
    case "desktop": return `${desktop} couldn't read that just now.`;
    case "unsafe": return sentence(p.message);
    case "declined": return p.message === "no such profile" ? `That profile isn't on ${desktop} any more.` : sentence(p.message);
    default: return sentence(p.message);
  }
}

/** "Codex, Ask first, low effort". Label lists are optional: ids do without. */
export function describe(p: AgentProfile, l: ProfileList, mode: ModeView, models: readonly Option[] = []): string {
  return [agentName(l, p.agent), p.account && loginName(p.agent, p.account), p.model && (models.find((m) => m.id === p.model)?.label ?? p.model),
    p.mode ? mode.label : "no mode set", p.effort && `${p.effort} effort`].filter(Boolean).join(", ");
}

/** A mode with what it means. One nobody set is said as the desktop's own, which can change. */
export function sayModeView(m: ModeView, desktop: string): string {
  if (m.named || !m.id) return m.id ? `${m.label}. ${m.text}` : `not known. ${m.text}`;
  return `${desktop}'s own, now ${m.label}. It can be changed there at any time, also to one that asks nothing. ${m.text}`;
}
const modeLine = (lead: string, m: ModeView, desktop: string): Line => (needsCare(m) ? warn : plain)(`${lead} ${sayModeView(m, desktop)}`);

function queueLine(w: Waiting | null, m: ModeView, many: boolean): Line | null {
  const where = many ? "in these chats" : "in this chat";
  if (!w) return warn(`Prompts may be waiting ${where}. They run in the mode their chat has when they start, so in ${m.label} too.`);
  if (!w.prompts) return null;
  const own = w.named ? ` ${w.named === w.prompts ? (w.named === 1 ? "It brings" : "They bring") : `${w.named} of them bring${w.named === 1 ? "s" : ""}`} a mode or model of ${w.named === 1 ? "its" : "their"} own.` : "";
  return (needsCare(m) || w.named ? warn : plain)(`${count(w.prompts, "prompt")} ${w.prompts === 1 ? "waits" : "wait"} ${where} and will run in the mode the chat has then: ${m.label}.${own}`);
}

const startsOn = (n: NewChats): string => (n.profile ? `"${n.profile.name}"` : "no profile");
function newChatLines(r: Review, desktop: string): Line[] {
  const n = r.newChats;
  if (!n) return [];
  const { list: l, change: c } = r, everywhere = c.do !== "project" && !(c.do === "remove" && l.default !== c.was.id);
  const own = Object.keys(l.projectDefaults).filter((k) => l.profiles.some((p) => p.id === l.projectDefaults[k]) && l.projects.some((p) => p.key === k) && !(c.do === "remove" && l.projectDefaults[k] === c.was.id));
  // A project can have its own and be in no list.
  const hidden = Object.keys(l.projectDefaults).filter((k) => l.projectDefaults[k] !== (c.do === "remove" ? c.was.id : null) && !l.projects.some((p) => p.key === k)).length;
  const except = [...own.map((k) => projectNames(l, [k])), ...(hidden ? [`${count(hidden, "project")} this phone doesn't list`] : [])];
  const where = !everywhere ? `New chats in ${projectNames(l, n.projects)}` : `New chats on ${desktop}${except.length ? `, except in ${names(except, 4)},` : ", in every project,"}`;
  if (!n.then) return [warn(`${where} started on this profile. ${desktop} picks another one itself: its first Claude profile that can run, or none. Look which one afterwards.`)];
  const lines = [(r.becomesDefault ? warn : plain)(`${where} ${r.becomesDefault === "maybe" ? "may " : ""}start on ${startsOn(n.then)} from now on${n.now.profile ? `, instead of ${startsOn(n.now)}` : ""}.`)];
  if (n.then.profile && n.now.profile && n.then.profile.agent !== n.now.profile.agent) lines.push(warn(`They run on ${agentName(l, n.then.profile.agent)}, not ${agentName(l, n.now.profile.agent)}.`));
  lines.push(modeLine("Their mode:", n.then.mode, desktop));
  if (n.now.profile && looser(n.now.mode, n.then.mode)) lines.push(warn(`That asks less than now (${n.now.mode.label}).`));
  return lines;
}

const FIELD = { name: "Name", account: "Login", model: "Model", mode: "Mode", effort: "Effort" } as const;

export function askChange(r: Review, desktop: string): Asked {
  const { change: c, chats, mode, list: l } = r, lines: Line[] = [];
  const who = names(chats.map((x) => x.title));
  const known = chats.length ? `At least ${count(chats.length, "chat")} on ${desktop} ${chats.length === 1 ? "uses" : "use"} it: ${who}.` : `This phone sees no chat on it.`;
  const unseen = `${desktop} doesn't list helpers, or chats unused for 30 days. Any of those on this profile change too, and aren't counted here.`;
  let title: string, yes: string;
  if (c.do === "create") {
    title = `Make "${r.after!.name}" on ${desktop}?`; yes = "Make it";
    if (r.becomesDefault) lines.push(warn(r.becomesDefault === "maybe" ? `${desktop} doesn't say what new chats start on. If it has no default yet, this one becomes it by itself.` : `${desktop} has no default profile yet, so this one becomes it by itself, as soon as it is made.`));
    if (r.newChats) lines.push(...newChatLines(r, desktop)); else { lines.push(plain("No chat uses it until someone picks it.")); lines.push(modeLine("A chat on it runs in this mode:", mode.then!, desktop)); }
  } else if (c.do === "edit") {
    title = `Change "${c.was.name}" on ${desktop}?`; yes = "Change it";
    const a = r.after!, show = (k: keyof typeof FIELD, p: AgentProfile) => (k === "account" ? loginName(p.agent, p.account) : k === "mode" ? (p.mode ? (p === c.was ? mode.now! : mode.then!).label : "not set") : p[k] || "not set");
    for (const k of Object.keys(FIELD) as (keyof typeof FIELD)[]) if (a[k] !== c.was[k]) lines.push(plain(`${FIELD[k]}: ${show(k, c.was)} → ${show(k, a)}`));
    const runs = (["account", "model", "mode", "effort"] as const).filter((k) => a[k] !== c.was[k]);
    if (runs.length) {
      lines.push(plain(`${known} The change counts in every chat on it, from its next turn.`), warn(unseen));
      const keep = chats.filter((x) => runs.some((k) => x.own.includes(k === "mode" ? "permission_mode" : k as "model" | "effort")));
      if (keep.length) lines.push(plain(`${names(keep.map((x) => x.title))} ${keep.length === 1 ? "keeps what was" : "keep what was"} set there by hand.`));
      if (l.default === c.was.id) lines.push(plain("New chats start on this profile too."));
    }
    if (a.mode !== c.was.mode) {
      lines.push(modeLine("Its mode then:", mode.then!, desktop));
      if (looser(mode.now!, mode.then!)) lines.push(warn(`That asks less than now (${mode.now!.label}).`));
    }
    if (a.account !== c.was.account) {
      const claude = a.agent === "claude";
      lines.push((claude ? warn : plain)(claude ? `From its next turn, every chat on it goes to Claude under ${loginName(a.agent, a.account).toLowerCase()}, with all that was said in it. This phone can't tell whose login that is.`
        : `${desktop} refuses this when a chat on it already ran under the login it has now.`));
    }
    if (a.mode !== c.was.mode) lines.push(warn("Prompts that wait in a chat this phone doesn't see run in that mode too."));
    const q = a.mode !== c.was.mode && chats.length ? queueLine(r.waiting, mode.then!, chats.length > 1) : null;
    if (q) lines.push(q);
  } else if (c.do === "remove") {
    title = `Remove "${c.was.name}" from ${desktop}?`; yes = "Remove it";
    lines.push(plain("This can't be undone. Making one with the same name doesn't bring its chats back to it."));
    // Only a Claude one: the client refuses the others.
    lines.push(plain(`${known} A chat on it stays on Claude, with its history and the model, mode and effort it has now.`), warn(unseen));
    if (c.was.account) lines.push(warn(`They all go on under the default login from their next turn, not ${loginName("claude", c.was.account).toLowerCase()}, with all that was said in them. Prompts that wait go there too.`));
    lines.push(plain("Where helpers of a project start on it, they start on their chat's own profile instead."));
    lines.push(...newChatLines(r, desktop));
  } else {
    const p = c.do === "project" ? projectNames(l, [c.project]) : null;
    title = c.do === "default" ? `Start new chats on "${c.to.name}"?` : c.to ? `Start new chats in ${p} on "${c.to.name}"?` : `Let ${p} follow ${desktop}'s default?`;
    yes = c.do === "default" ? "Make it the default" : c.to ? "Use it there" : "Follow the default";
    lines.push(...newChatLines(r, desktop), plain("Chats that are there already keep what they have."));
  }
  return { title, lines, yes, no: "Don't", care: lines.some((x) => x.tone === "warn") };
}

const LOST: Record<string, string> = { model: "model", permission_mode: "mode", effort: "effort", style: "style", disabled_tools: "tool switches" };

export function askMove(m: AgentMove, desktop: string): Asked {
  const { history: h, into, from, mode, login } = m, low = (s: string) => s.replace(/^(The|Login)/, (x) => x.toLowerCase());
  const lines: Line[] = [plain(`Only this chat on ${desktop}: "${m.chat.title || "Untitled"}". From its next turn it runs on ${into}${!login && m.to?.account ? `, ${low(loginName(m.to.agent, m.to.account))}` : ""}, ${m.to ? `with the profile "${m.to.name}"` : "without a profile. It keeps the model, mode and effort it has now"}.`)];
  if (login) {
    lines.push(warn(`It stays on ${into}, but goes from ${low(login.from)} to ${low(login.into)}. That is another account: it uses that one's plan and limits, and what is sent is under that one's terms.`));
    lines.push(plain(`${desktop} tells this phone only which login it is, not whose. Look there, under Accounts, if you aren't sure.`));
  }
  if (login && !h && m.ran) lines.push(warn("It keeps its session. So everything in this chat, with what the tools returned, goes out under the other login with the next prompt, a waiting one too. Going back later doesn't undo that."));
  else if (!h) lines.push(plain("It hasn't run yet, so nothing has to be handed over."));
  else {
    lines.push(plain(h.resumes ? `${into} picks up the session it had here and is told the ${count(h.turns, "turn")} since.` : `${into} starts a new session here and is told what was said: ${count(h.turns, "turn")}, about ${short(h.tokens)} tokens.`));
    if (!h.fits) lines.push(warn(`That is more than ${into} takes at once (${short(h.budget)}). The newest part goes in, and the rest is only in a file it can open.`));
    lines.push(warn(`${into === from ? "The other login" : `${into}'s provider`} gets it with the next prompt, a waiting one too: your prompts, the answers, and which tools ran, with the start of each command or path.`));
    lines.push(warn(`${desktop} also writes the whole chat, with what the tools returned, to a file in the project (.mystical/handoff), and ${into} can open it. That is so with the last turns only, too.`));
    if (into !== from) lines.push(plain(`${from} keeps its own session, so you can move back later. It is then told what it missed.`));
    lines.push(plain(`If ${desktop} fails to prepare the history, the next turn runs without it, and only its own log says so.`));
  }
  lines.push(modeLine(`Mode now: ${mode.now.label}. After it:`, mode.then, desktop));
  if (m.to && looser(mode.now, mode.then)) lines.push(warn(`That asks less than now. The mode this chat has doesn't come along.`));
  if (m.lost.length) lines.push(plain(`Set by hand in this chat, and dropped: ${names(m.lost.map((k) => LOST[k] ?? k), 5)}.`));
  const q = queueLine(m.waiting, mode.then, false);
  if (q) lines.push(q);
  if (q) lines.push(warn(`${m.waiting.prompts === 1 ? "It was" : "They were"} written for ${login ? low(login.from) : from}, and will go to ${login ? low(login.into) : into}.`));
  return { title: login ? `Move this chat to another ${into} login?` : `Move this chat to ${into}?`, lines, yes: h ? "Move it, with the whole chat" : login ? `Use ${low(login.into)}` : `Move it to ${into}`, no: login ? `Keep ${low(login.from)}` : `Stay on ${from}`, care: lines.some((x) => x.tone === "warn") };
}
/** The second way to say yes, where there is more than the last few turns to tell. */
export const recentOnly = (m: AgentMove): string | null => (m.history && m.history.turns > m.history.recent && m.history.recent > 0 ? `Move it, with the last ${count(m.history.recent, "turn")} only` : null);

const STALE: Told = { tone: "warn", title: "Nothing was changed", body: "Something there changed while you were reading. Below is how it is now. Say yes again if you still want this." };
const refused = (p: ProfileProblem, desktop: string): Told => ({ tone: "warn", title: "Nothing was changed", body: sayProfileProblem(p, desktop) });
const lost = (desktop: string, more: string): string => `${desktop}'s answer got lost on the way. ${more}`;

export function sayOutcome(r: Review, o: Outcome<ProfileList>, desktop: string): Told {
  const c = r.change;
  if (o.state === "stale") return STALE;
  if (o.state === "refused") return refused(o.problem, desktop);
  if (o.state === "unsure") {
    return { tone: "warn", title: "It isn't known whether that was done", body: o.now ? lost(desktop, "It isn't there now, but it may still arrive in the next four minutes. Look again after that, before you try once more or send anything there.")
      : `${o.heard ? `${desktop} said yes, but the list couldn't be read afterwards.` : lost(desktop, "And the list couldn't be read either.")} Look again first.` };
  }
  const l = o.now, moved = l.default !== r.list.default && c.do !== "default";
  const start = moved ? ` New chats there now start on ${l.default ? `"${nameIn(l, l.default)}"` : "no profile"}.` : "";
  if (o.state === "other") return { tone: "warn", title: `${desktop} has something else now`, body: `It isn't as you asked, so somebody may have changed it at the same moment. Look at it below.${start}` };
  const what = c.do === "create" ? `"${r.after!.name}" is there` : c.do === "edit" ? `"${r.after!.name}" is changed` : c.do === "remove" ? `"${c.was.name}" is removed`
    : c.do === "default" ? `New chats start on "${c.to.name}"` : c.to ? `New chats in ${projectNames(r.list, [c.project])} start on "${c.to.name}"` : `${projectNames(r.list, [c.project])} follows the default`;
  return { tone: "ok", title: `${what} on ${desktop}`, body: `${o.heard ? "" : lost(desktop, "Reading it again shows that it was done.")}${start}`.trim() };
}

export function sayMoved(m: AgentMove, o: Outcome<{ profile_id?: string | null; agent?: string; permission_mode?: string | null }>, desktop: string): Told {
  if (o.state === "stale") return STALE;
  if (o.state === "refused") return refused(o.problem, desktop);
  if (o.state === "unsure") {
    return { tone: "warn", title: "It isn't known whether the chat moved", body: `${o.now ? lost(desktop, `It was still on ${m.login ? "its old login" : m.from} just now, but the change may yet arrive in the next four minutes.`) : o.heard ? `${desktop} said yes, but the chat couldn't be read afterwards.` : lost(desktop, "And the chat couldn't be read either.")} Look again before you send anything there.` };
  }
  const now = ` Its mode is ${sayModeView(o.state === "done" ? m.mode.then : modeView(o.now.agent ?? "claude", o.now.permission_mode, true), desktop)}`;
  if (o.state === "other") return { tone: "warn", title: "The chat isn't as you asked", body: `Somebody may have changed it at the same moment.${now} Look at it before you send anything there.` };
  return { tone: "ok", title: `This chat runs on ${m.login ? `another ${m.into} login` : m.into} from its next turn`, body: `${o.heard ? "" : `${lost(desktop, "Reading the chat again shows that it moved.")}`}${now}`.trim() };
}
