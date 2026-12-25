/** What the accounts of a desktop mean, in words. Everything a review promises is here, in one place. */
import { fixed, hasName, type Account, type Plan, type ProvidersProblem } from "./client.ts";
import type { Act } from "./book.ts";

/** How an agent is signed in on a desktop: bridge/acp_agents.py PRESETS, held to it by contract/providers. */
export interface AgentWords { name: string; signIn: string }
export const AGENTS: Readonly<Record<string, AgentWords>> = {
  claude: { name: "Claude", signIn: "Signs in with a Claude subscription. More than one login can be added." },
  codex: { name: "Codex", signIn: "Uses that machine's own login, separate logins, or an API key." },
  kimi: { name: "Kimi Code", signIn: "Uses that machine's own login or separate logins. It takes no API key." },
  gemini: { name: "Gemini CLI", signIn: "Uses an API key only." },
  opencode: { name: "opencode", signIn: "Uses that machine's own login or separate logins, made in a terminal there. It takes no API key." },
};
/** In the order they are shown. An agent of a newer desktop comes after these, by its own id. */
export const agentName = (id: string): string => (Object.hasOwn(AGENTS, id) ? AGENTS[id]!.name : id);
export function agentsIn(all: readonly Account[]): string[] {
  const known = Object.keys(AGENTS), rank = (a: string) => (known.includes(a) ? known.indexOf(a) : known.length);
  return [...new Set(all.map((a) => a.agent))].filter((a) => a !== "claude").sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
}

/** Its number is in it: two emails can start the same, and the desktop only sends the part before the @. */
export function accountName(a: Account): string {
  if (a.slot !== null) return hasName(a) ? `${a.label} (login ${a.slot})` : `Login ${a.slot}`;
  const id = a.key.slice(a.agent.length + 1);
  return id ? a.label ?? `Account ${id}` : `${agentName(a.agent)}'s own login`;
}

type Tone = "ok" | "care" | "bad" | "quiet";
export function stateOf(a: Account): { word: string; about: string; tone: Tone } {
  const claude = a.slot !== null;
  switch (a.state) {
    case "ready": return a.apiKey ? { word: "API key", about: "A key is saved on the desktop, and it worked the last time it was used.", tone: "ok" }
      : { word: "Signed in", about: claude ? "The desktop holds its sign-in. It hasn't asked Claude whether it still works." : "It worked the last time it was used or tested.", tone: "ok" };
    case "untested": return { word: "Signed in", about: "It can't be used for reviews until it is tested on the desktop.", tone: "ok" };
    case "off": return { word: "Off", about: "New messages in chats set to it are refused, and at a usage limit no chat is moved to it. A chat that was already waiting for its limit to reset can still go on with it. Whether it is still signed in isn't shown while it is off.", tone: "quiet" };
    case "signed_out": return { word: "Not signed in", about: claude ? "It never was, or its sign-in has ended. Chats on it stop until someone signs in on the desktop." : "It was never tested, or its last use was refused. Sign in and test it on the desktop.", tone: "care" };
    case "spent": return { word: "Out of usage", about: `Back at ${a.back}, by the desktop's clock, from its last reading.`, tone: "care" };
    case "missing": return { word: "Not installed", about: "The program isn't on that desktop.", tone: "care" };
    case "removed": return { word: "Removed", about: "Only a review setting still names it.", tone: "bad" };
    case "unknown": return { word: "Not known", about: "This app doesn't understand what the desktop says about it. Look on the desktop.", tone: "care" };
  }
}
/** Why there is no switch. Null: there is one. */
export function whyFixed(a: Account): string | null {
  switch (fixed(a)) {
    case "agent": return "Mystical has no switch for accounts of other agents. To stop using one, give its profiles another account.";
    case "default": return "This is the login of the machine itself. Mystical can't turn it off.";
    case "gone": return "It isn't there any more, so there is nothing to switch.";
    case "unnamed": return "The desktop gives no name for it, so nobody can say here whose account it is. Turn it off or on at the desktop, where its email is shown.";
    case "hidden": return "Its name looks like an email, a link or a key, so it isn't shown, and this phone doesn't change a login it can't name. Turn it off or on at the desktop.";
    case "twin": return "Another login there has the same name, so it can't be told here which is which. Turn it off or on at the desktop, where its email is shown.";
    case "unknown": return "This app can't tell how it stands, so it doesn't offer to change it.";
    case null: return null;
  }
}

export const where = (p: Pick<Plan, "desktop" | "nodeId">): string => `${p.desktop} (${p.nodeId.slice(0, 6)})`;

export interface Review { title: string; cares: string[]; facts: [string, string][]; /** The words of the second yes: every change takes one. */ second: string; button: string }
export function reviewOf(p: Plan): Review {
  const name = accountName(p.login), d = p.desktop, on = p.change.on, n = p.change.slot;
  const ready = p.others.length ? p.others.map(accountName).join(", ") : "None";
  const cares = on
    ? ["This phone can't see which account it is. If somebody signed another one in under the same number and name, messages go to that one.", "This doesn't sign it in. If its sign-in has ended, that shows after it is on."]
    : ["Waiting prompts can go to another account. This phone can't see which are waiting, or where each would go.", "Chats, projects and profiles set to it are refused from their next message, until it is on again or they get another login."];
  if (p.login.reviewer) cares.push(on ? "Reviews on this desktop will use it again." : "Reviews on this desktop use it. It sits them out while it is off.");
  if (p.last) cares.push(`No other Claude login on ${d} is known to be ready.`);
  const facts: [string, string][] = [
    ["Desktop", where(p)],
    ["Login", name],
    ["Now", on ? "Off" : `On. ${stateOf(p.login).word}`],
    ["After", on ? "On" : "Off"],
    ["Whose account it is", `Only the name "${hasName(p.login) ? p.login.label : "none"}" and number ${n} are known here. Another account signed in under both looks the same`],
    ["Holds for", `Every project on ${d}, and everybody who uses it. No other desktop`],
    ...(on ? [
      ["Chats set to it", "Their next message goes to it again. This sends none by itself"],
      ["Queued prompts", "One set to it by hand goes to it when its turn comes, and its chat can stay on it"],
      ["At a usage limit", "A chat can be moved to it or be offered it. Whether that goes by itself is set on the desktop, and isn't shown here"],
    ] : [
      ["New chats", "Refused where it was picked. Where nobody picked a default, the desktop takes another login, which may not be signed in"],
      ["Queued prompts", "One set to it by hand goes to its chat's own login instead, or to the machine's own login when the chat has none"],
      ["A turn cut off by a restart", "The same: its chat's own login or the machine's own. Refused when the chat is set to this one"],
      ["Chats waiting for its limit to reset", "Can still go on with it after the reset, although it is off"],
      ["At a usage limit", "No chat is moved to it or offered it"],
      ["Command explanations", "Where they are on, they can come from another login"],
    ] satisfies [string, string][]) as [string, string][],
    ["Running turns", "Go on as they are"],
    ["Conversations", "All stay. Claude logins on one desktop share the same chats, so whichever login goes on with a chat gets its history"],
    ["Its sign-in", "Stays as it is on the desktop"],
    ["Other Claude logins that are ready", ready],
  ];
  return {
    title: `Turn ${on ? "on" : "off"} ${name}?`, cares, facts, button: `Turn it ${on ? "on" : "off"} on ${d}`,
    second: on ? `Send messages to whichever account is signed in as login ${n} on ${d}` : `Let waiting prompts on ${d} go to another account${p.last ? ", with no other login known to be ready" : ""}`,
  };
}

/** Before the first read of a desktop's accounts. */
export const FIRST_READ = {
  title: "Read its accounts?",
  body: (d: string): string => `The list of accounts comes from the review settings of ${d}. If nobody has used those yet, reading them saves their starting choice there for good: the Claude login that new chats start on, and the first Codex account, as reviewers. A later change of the default login doesn't move them.`,
  more: (d: string): string => `If they were saved before, nothing changes. This phone can't tell which it is. No review starts, no provider is asked, and no sign-in leaves ${d}. You are asked again each time you open this page or come back to the app.`,
  names: (d: string): string => `The names of the accounts come to this phone, as somebody typed them on ${d}. Such a name can be an email or anything else. One that looks like an email, a link or a key isn't shown or kept here, but it does reach this phone. The names of the projects that agents other than Claude may review there come along too, and aren't kept.`,
  button: (d: string): string => `Read the accounts of ${d}`,
};

export function sayProblem(p: ProvidersProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `${desktop} can't be reached.`;
    case "uncertain": return `${desktop} didn't answer. It isn't known whether this was done. Nothing is sent again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `The address of ${desktop} needs a look, under its connection.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused":
      return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
        : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
          : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than 2 minutes apart.` : `${desktop} didn't accept this phone's signature.`;
    case "access": return `This phone may not see the accounts of ${desktop}. That takes the access "Everything", which is given on ${desktop}, under Settings, Nodes.`;
    case "unavailable": case "not_found": return `${desktop} doesn't have this. It may need an update.`;
    case "changed": return `Something this rests on was changed on ${desktop} meanwhile, so nothing was sent. Look at it as it is now.`;
    case "ask": return `The accounts of ${desktop} haven't been read yet.`;
    case "left": return "The app or this page was left before it went out, so nothing was sent.";
    case "conflict": return `Not now: ${p.message}.`;
    case "invalid": return p.message;
    case "desktop": return `${desktop} couldn't say. Try again in a moment.`;
  }
}
/** Whether looking again can help. */
export const worthRetry = (p: ProvidersProblem): boolean => !["access", "unavailable", "not_paired", "ask"].includes(p.kind) && !(p.kind === "refused" && p.why === "unpaired");

export interface Ending { tone: Tone; title: string; body: string }
export function endingOf(a: Act): Ending {
  const d = a.plan.desktop, name = accountName(a.plan.login), to = a.plan.change.on ? "on" : "off";
  if (a.phase === "sending") return { tone: "quiet", title: `Asking ${d}…`, body: `Checking once more, then turning ${name} ${to}.` };
  if (a.phase === "done") {
    if (a.done.kept) return { tone: "ok", title: `${name} is ${to}`, body: `Read back from ${d} after the change.` };
    if (a.done.kept === null) return { tone: "care", title: `${d} said yes`, body: `It couldn't be read afterwards, so look once more before you rely on it. ${a.done.trouble ? sayProblem(a.done.trouble, d) : ""}`.trim() };
    return { tone: "care", title: `${d} has something else`, body: `It said yes, but ${name} isn't ${to}. Look at it as it is now.` };
  }
  if (a.phase === "failed") return { tone: "bad", title: "Nothing was changed", body: sayProblem(a.problem, d) };
  if (a.looking) return { tone: "quiet", title: "Looking…", body: `Reading the accounts of ${d}. This changes nothing.` };
  if (a.trouble) return { tone: "care", title: "Still not known", body: `Looking didn't work. ${sayProblem(a.trouble, d)}` };
  if (a.fate === "as_asked") return { tone: "ok", title: `${name} is ${to}`, body: "Your change or somebody else's did that." };
  if (a.fate === "as_before") return { tone: "care", title: "It is as it was", body: `${name} hasn't changed on ${d}. What was sent could still arrive in the next minutes, so look once more before you ask again.` };
  if (a.fate === "other") return { tone: "care", title: "It is another login now", body: `${name} isn't on ${d} any more as it was, or this app can't read it. Look on the desktop.` };
  return { tone: "care", title: "No answer came", body: sayProblem({ kind: "uncertain", message: "" }, d) };
}

const FOLD = "Settings, AI MANAGEMENT, ACCOUNTS";
/** What this app leaves to the desktop: what, why, and the way there. */
export const ON_DESKTOP: readonly { what: string; why: string; how: string }[] = [
  { what: "Automatic switching at a usage limit", why: "The desktop shows Ask, Auto or Wait only together with the link of a sign-in that may be under way, and that link isn't for a phone. Without knowing what it is now, this app doesn't change it.", how: `${FOLD}: pick ASK, AUTO or WAIT beside "when a login runs out". A chat with a choice of its own keeps that.` },
  { what: "Fallback order, and which logins take part", why: "It can only be read the same way, and saving it writes the whole order, over what somebody changed there meanwhile.", how: `${FOLD}: drag the logins under "Auto-switch order". The switch on a row keeps that login out of it. It is shown with two or more logins.` },
  { what: "Sign in again, or finish a sign-in", why: "It takes a link and a code that open the account.", how: `${FOLD}: press RE-LOGIN on a Claude login, or LOG IN on Codex or Kimi Code under "Other agents". For opencode use its own sign-in in a terminal.` },
  { what: "Add an account or an API key", why: "Keys and codes never pass through this phone.", how: `${FOLD}: press + ADD ACCOUNT for Claude. Under "Other agents", press + API KEY or + SEPARATE LOGIN.` },
  { what: "Test an account", why: "A test starts the agent on the desktop and reaches its provider.", how: `${FOLD}: press TEST on the account under "Other agents".` },
  { what: "Remove an account", why: "It deletes a sign-in or a key, and can't be undone.", how: `${FOLD}: press ✕ on the account.` },
  { what: "The whole email, plan and default of a login", why: "They come with the same sign-in link. This phone gets the name before the @ and the login's number.", how: `${FOLD}: each login shows them.` },
];
