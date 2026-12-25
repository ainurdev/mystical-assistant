/** Who can reach what, what a change does and what became of it, as a person reads it. No screen makes up its own. */
import type { Outcome, PlaceView, Review, Standing, ToolsProblem, ToolsView } from "./client.ts";
import { line, type Agent, type Level, type Rule } from "./wire.ts";

export interface Line { tone: "plain" | "warn"; text: string }
/** `facts` first: where, who, and what stands now and after. `care`: staying is the plain way out. */
export interface Asked { title: string; facts: { label: string; text: string }[]; lines: Line[]; yes: string; no: string; care: boolean;
  /** A yes of its own, before `yes` can be tapped. */
  first?: { label: string; sub: string };
}
export interface Told { tone: "ok" | "warn"; title: string; body: string }

const plain = (text: string): Line => ({ tone: "plain", text });
const warn = (text: string): Line => ({ tone: "warn", text });
const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };
export const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
export const names = (xs: readonly string[]): string => (xs.length < 2 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const labels = (as: readonly Agent[]): string => names(as.map((a) => a.label));
/** The phone's own time, a minute late rather than early. */
export function clockTime(ms: number): string { const d = new Date(ms + 59_999), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}`; }

/** What stays on the desktop, why, and where it is there. */
export const ON_THE_DESKTOP = {
  nearer: { what: "Share a server with one project or chat only", why: "The desktop tells those choices only together with its deny patterns, which are pieces of command lines. So this phone doesn't ask for them.", where: "Settings ▸ Agent Tools ▸ MCP, with the project or chat picked at the top" },
  clearShare: { what: "Clear a choice, so that the desktop decides by itself again", why: "This phone can't see what would count then.", where: "Settings ▸ Agent Tools ▸ MCP, then the server's row" },
  addServer: { what: "Add, remove or check a server", why: "It takes a command or an address, and can start the server.", where: "Settings ▸ Agent Tools ▸ MCP ▸ Claude's own servers" },
  signIn: { what: "Sign in to a server, or out", why: "Logins are made and kept there.", where: "Settings ▸ Agent Tools ▸ MCP, then the server's row" },
  listTools: { what: "List a server's tools", why: "The desktop starts the server for it.", where: "Settings ▸ Agent Tools ▸ MCP, then the server's row" },
  claudeServers: { what: "Which servers a Claude chat loads", why: "Its list comes with each server's command or address, which can hold a key.", where: "The chat's Tools button" },
  projectSkills: { what: "Share a project's skill", why: "Its switch goes by the name, for every project that has a skill called that.", where: "Settings ▸ Agent Tools ▸ Skills, with the project picked at the top" },
  installSkill: { what: "Install, update or remove a skill", why: "A skill is instructions to your agent, and can bring scripts. Read it there first.", where: "Settings ▸ Agent Tools ▸ Skills ▸ Claude's own skills. With Experimental off: Settings ▸ Claude Skills" },
  builtins: { what: "See or switch Claude's own tools, and its deny patterns", why: "The desktop sends the two together, and a pattern is a piece of a command line. So this phone doesn't ask for them.", where: "Settings ▸ Agent Tools ▸ Built-in" },
  mystical: { what: "See or switch Mystical's tools", why: "They come in the same answer as the deny patterns.", where: "Settings ▸ Agent Tools ▸ Mystical" },
  allowTool: { what: "Allow a tool that is held back", why: "A yes goes by the server's name and the tool's. It counts for every agent that gets a server with that name, in any project, now and later. This phone can't list those, so it can't show what you would allow. Holding one back again works from here.", where: "Settings ▸ Agent Tools ▸ MCP, then the server's row" },
  ruleLog: { what: "See what rules did", why: "The record can hold parts of commands.", where: "Settings ▸ Agent Tools ▸ Rules" },
  hooks: { what: "See, add or change hooks", why: "A hook is a command that runs as you. The desktop only lists hooks together with their commands, which can hold keys, so this phone doesn't ask for them.", where: "Settings ▸ Agent Tools ▸ Hooks" },
  plugins: { what: "See plugins, and turn one on or off", why: "The desktop lists plugins together with the addresses they came from, and an address can hold a password or a token. It sends that list after each switch too. So this phone asks for neither.", where: "Settings ▸ Agent Tools ▸ Skills ▸ Claude's own skills ▸ Plugins. With Experimental off: Settings ▸ Claude Skills ▸ Plugins" },
  pluginInstall: { what: "Install, update or remove a plugin, or its marketplace", why: "It downloads somebody else's code to that desktop.", where: "The same place" },
} as const;
export interface DesktopStep { what: string; why: string; where: string }

/** Rules this phone doesn't write, by why not. */
export const RULE_STAYS = {
  chat: { what: "Change a rule for one chat", why: "The desktop saves all of a chat's own settings together. A change from here could undo a tool or a pattern that somebody denies for this chat at that moment.", where: "Settings ▸ Agent Tools ▸ Rules, with the chat picked at the top" },
  fields: { what: "Change a rule that has settings, such as paths or a number", why: "The desktop saves or clears a rule's switch and its settings together. A change from here could undo paths that somebody saves at that moment.", where: "Settings ▸ Agent Tools ▸ Rules" },
  mode: { what: "Turn this rule off, clear it, or let it ask first", why: "The desktop saves its switch and what it does together, so a change from here could undo a stricter choice made at that moment. This phone only sets the strictest: on, and block.", where: "Settings ▸ Agent Tools ▸ Rules" },
  clear: { what: "Clear the desktop's own choice for a rule", why: "This phone can't see what would count then. Turn the rule on or off instead.", where: "Settings ▸ Agent Tools ▸ Rules" },
} as const;

/** When the lock on a setting ends, and what to do until then. */
export const sayLock = (until: number): string => `The first message can still arrive until ${clockTime(until)}, so until then this phone sends no other change of this setting. You can look again at any time. After ${clockTime(until)}, look once more: what it shows then is how it stays, and you can change it.`;

export function sayToolsProblem(p: ToolsProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `What agents can use on ${desktop} is only for a device with full access. Someone can give it there, under Paired devices.`;
    case "unavailable": return p.why === "experimental_off" ? `Agent Tools is one of ${desktop}'s experimental features, and those are off. Turn them on there, in Settings ▸ Experimental.` : `${desktop} runs an older Mystical that doesn't have this.`;
    case "not_found": return p.message === "not found" ? `That isn't on ${desktop} any more.` : sentence(p.message);
    case "desktop": return `${desktop} couldn't read that just now.`;
    case "waiting": return p.every ? `Before this app was closed or shut out, a change got no answer from ${desktop}. It can still arrive until ${clockTime(p.until)}, so until then this phone sends no change there. You can look at any time. After ${clockTime(p.until)}, look once more.` : `An earlier change of this got no answer from ${desktop}. ${sayLock(p.until)}`;
    default: return sentence(p.message);
  }
}

const HERE: Record<Level, string> = { machine: "for the whole desktop", project: "for the project", chat: "for this chat" };
/** Who decided, after "On" or "Off". */
export const sayBy = (by: Level | null): string => (by === null ? "nobody picked" : `set ${HERE[by]}`);

export function sayPlace(p: PlaceView): string {
  return p.level === "machine" ? "The whole desktop" : p.level === "project" ? `Project ${p.name}` : `Chat "${p.title}" in ${p.name}`;
}
/** How far a pick at this place goes. Which others have their own no route tells. */
export function sayReach(p: PlaceView): string {
  return p.level === "machine" ? "Every project and chat, except those with a choice of their own. This phone can't list which have one."
    : p.level === "project" ? `Every chat in ${p.name}, except those with a choice of their own. This phone can't list which have one.`
      : `Only this chat. Its helpers don't take it over.`;
}

/** Said of every server. The phone isn't told what a server runs, and a harmless name proves nothing. */
export const browserRisk = (who: string): string => `If it drives a browser, ${who} can see and use what is open in that browser: local apps, internal sites, and accounts you are signed in to.`;
export const memoryRisk = (who: string): string => `If it keeps a memory, ${who} can read what was stored in it, private notes from other work included.`;

const after = (s: Standing, on: string, off: string): string => `${s.on ? on : off}${s.by === undefined ? "" : `, ${sayBy(s.by)}`}${s.mode && s.on ? `, ${s.mode === "ask" ? "asks first" : "blocks"}` : ""}`;

export function askTools(r: Review, desktop: string): Asked {
  const c = r.change, who = labels(r.agents) || "no agent there", lines: Line[] = [], no = "Leave it as it is";
  const facts = (where: string, reach: string, on: string, off: string) => [
    { label: "Where", text: where }, { label: "Reaches", text: reach }, { label: "Agents", text: sentence(who) },
    { label: "Now", text: sentence(after(r.now, on, off)) }, { label: "After", text: sentence(after(r.then, on, off)) }].filter((f) => f.text);

  if (c.do === "share") {
    const s = r.server!, name = line(s.name), agent = r.agents[0]!.label;
    if (c.on) {
      lines.push(warn(`You allow a name, not this server. ${agent} gets any server called "${name}": also one that a project's own files bring, which is then used instead of yours, and one that replaces it later. Nobody is asked again, whatever that one runs.`));
      lines.push(warn(`This phone can't see whether a project has one already. What is said here is how "${name}" is set up outside projects now, and that can change.`));
      lines.push(warn(s.tools?.some((t) => t.sensitive && t.on) ? "Tools of it that could reveal a secret or change something were allowed before. That goes by the name too, so they count for this agent, and for any server called that." : "If somebody allowed a held back tool for this name before, that counts for this agent too. This phone only sees the tools the desktop has listed."));
      if (s.remote || s.signedIn) lines.push(warn("A sign-in is kept by the name too. Another remote server called that can be offered it."));
      lines.push(warn(`What this server returns goes to ${agent}, and so to the company that runs its model. That can be private.`));
      lines.push(warn(`This phone isn't told what the server runs, and its name is no proof. ${browserRisk(agent)} ${memoryRisk(agent)}`));
      if (s.recognised) lines.push(plain("Mystical recognises its program. That says what it is, not that what it returns is harmless."));
      if (s.holdsKey) lines.push(warn(`It has a key of its own. ${agent} doesn't get the key, but the server acts with it.`));
      lines.push(plain(s.remote ? "It is a remote server: what the agent asks it leaves the desktop." : `It is a program on ${desktop}. Mystical starts it when ${agent} uses it, with Mystical's own environment, which can hold keys. Your yes itself starts nothing.`));
      if (s.needsLogin) lines.push(plain(`It needs a sign-in on ${desktop} before it works.`));
    } else lines.push(plain(`This goes by the name: it counts for every server called "${name}", also a project's own. A project or chat that shares it by its own choice keeps doing so.`), plain("What the agent already got from it stays in its chats."));
    lines.push(plain("It counts from the agent's next call, also in a turn that runs now. It stays the desktop's choice until somebody clears it there."));
    return { title: c.on ? `Share "${name}" with ${agent}?` : `Stop sharing "${name}" with ${agent}?`, facts: facts(`${desktop}. The whole desktop`, sayReach({ level: "machine" }), "Shared", "Not shared"), lines, yes: c.on ? `Share with ${agent}` : "Stop sharing", no, care: c.on,
      ...(c.on ? { first: { label: `Yes to any server called "${name}"`, sub: `For ${agent}, in every project, now and later` } } : {}) };
  }
  if (c.do === "held") {
    // Only this way round: allowing one is refused in client.ts.
    lines.push(plain(`This goes by the names: it counts for every server called "${line(c.server)}", and every agent that gets one.`), plain("What an agent already got from it stays in its chats."), plain("Allowing it again is only on the desktop."));
    return { title: `Hold back "${line(c.tool)}" again?`, facts: facts(`${desktop}. Every agent, project and chat`, "", "Allowed", "Held back"), lines, yes: "Hold it back", no, care: false };
  }
  if (c.do === "skill") {
    const s = r.skill!, name = line(s.name);
    if (c.on) {
      lines.push(warn("A skill is instructions, and can bring scripts the agent runs. Read it on the desktop if you don't know it."));
      lines.push(warn(`You allow a name, not what the skill says now. Changes to it, and another skill of yours called "${name}" later, are shared too.`));
      if (s.claudeOnly) lines.push(warn("It was written for Claude. It names tools others don't have, or limits its tools in a way they may ignore, so it can do more there than with Claude."));
    }
    return { title: c.on ? `Share the skill "${name}"?` : `Stop sharing the skill "${name}"?`, facts: facts(`${desktop}. One of your own skills, in every project and chat`, "", "Shared", "Not shared"), lines, yes: c.on ? `Share with ${who}` : "Stop sharing", no, care: c.on };
  }
  const rule = r.rule!, safety = rule.group === "Safety", loosens = r.now.on && !r.then.on;
  lines.push(plain(sentence(rule.about)));
  if (loosens && safety) lines.push(warn("This takes a protection away. What it stopped until now goes through again."));
  if (r.then.on && safety) lines.push(warn("A rule compares text, so it stops accidents, not everything. If Mystical doesn't answer in time, the action goes ahead."));
  if (c.mode) lines.push(plain("This sets the rule to on and to block, both at once. If somebody turns it off or lets it ask at that moment, this replaces that."));
  if (r.then.on && rule.id === "format_on_edit") lines.push(warn(`The project's own formatter then runs on ${desktop} after each edit.`));
  lines.push(plain("It counts from the next turn at the latest."));
  const turned = c.on === null ? "Clear the choice for" : c.mode ? "Turn on, and block with," : c.on ? "Turn on" : "Turn off";
  return { title: `${turned} "${rule.name}"?`, facts: facts(`${desktop}. ${sayPlace(r.place)}`, sayReach(r.place), "On", "Off"), lines, yes: c.on === null ? "Clear it" : c.mode ? "Turn on, and block" : turned, no, care: lines.some((l) => l.tone === "warn") };
}

/** How the setting of a review stands in `v`. */
function stands(r: Review, v: ToolsView): string {
  const c = r.change;
  if (c.do === "rule") {
    const x = v.rules.find((y) => y.id === c.id);
    return x ? `${x.name}: ${sayRule(x)}` : "That rule isn't there any more.";
  }
  if (c.do === "skill") {
    const s = v.skills.find((y) => y.key === c.key);
    return s ? `${line(s.name)}: ${s.on ? "shared" : "not shared"}.` : "That skill isn't there any more.";
  }
  const s = v.servers.find((y) => y.name === c.server);
  if (c.do === "held") {
    const t = s?.tools?.find((y) => y.name === c.tool);
    return t ? `${line(c.tool)}: ${t.on ? "allowed for every agent" : "held back"}.` : "That tool isn't listed any more.";
  }
  const on = s?.shared[c.agent];
  return on === undefined ? `${line(c.server)} isn't there any more.` : `${line(c.server)} with ${r.agents[0]!.label}: ${on ? "shared" : "not shared"}.`;
}
export function sayTools(r: Review, o: Outcome<ToolsView>, desktop: string): Told {
  switch (o.state) {
    case "done": return { tone: "ok", title: "Done", body: `${o.until === null ? "" : `${desktop}'s answer got lost, but it stands like this there now. `}${stands(r, o.now)}${o.until === null ? "" : ` ${sayLock(o.until)}`}` };
    case "other": return { tone: "warn", title: o.swapped ? "It is about something else now" : "It stands otherwise",
      body: `${o.until === null ? `${desktop} took the change, but shows something else now.` : `${desktop}'s answer got lost, and it shows something else now.`} ${stands(r, o.now)}${o.swapped ? " While it was sent, somebody there changed which server has that name, or which agents get it. If that isn't what you want, turn it off." : ""} Nothing was sent again.${o.until === null ? "" : ` ${sayLock(o.until)}`}` };
    case "unsure": return { tone: "warn", title: "Not known", body: o.until === null ? `${desktop} took the change, but couldn't be read afterwards. Look again to see how it stands.` : `${desktop} didn't answer${o.now ? ", and it stands as before there" : ""}. Nothing was sent again. ${sayLock(o.until)}` };
    case "stale": return { tone: "warn", title: "It changed there meanwhile", body: "Nothing was sent. Look at it again as it stands now." };
    case "refused": return { tone: "warn", title: "Nothing was changed", body: sayToolsProblem(o.problem, desktop) };
  }
}

export const sayRule = (r: Rule): string => sentence(`${r.on ? "On" : "Off"}, ${r.by === null ? "as it comes" : sayBy(r.by)}${r.on && r.fields.mode ? `, ${r.fields.mode === "ask" ? "asks first with Claude, blocks elsewhere" : "blocks"}` : ""}`);
/** Agents there that a rule doesn't act on. */
export const notReached = (r: Rule, agents: readonly Agent[]): string => labels(agents.filter((a) => !r.agents.includes(a.id)));
