/** What the screens say. Pure, so the checks read it too. */
import { tagLabel, type ManagedChat, type ManageProblem } from "./client.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

export function sayManageProblem(p: Exclude<ManageProblem, { kind: "blocked" }>, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}. Nothing was changed.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done. Look at the chat before you try again.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `Managing chats on ${desktop} needs full access. Someone can change that there, under Paired devices.`;
    case "not_found": return `That chat isn't on ${desktop} any more, or this phone may not see it.`;
    case "unavailable": return `${desktop} runs an older Mystical that doesn't have this.`;
    case "desktop": return `${desktop} couldn't read that just now.`;
    default: return sentence(p.message);
  }
}

const day = (at: number): string => { const d = new Date(at * 1000); return `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getFullYear()}`; };

/** Why a job's chat goes by another name here than on its desktop. */
export const jobNamed = (c: Pick<ManagedChat, "name" | "continued">, desktop: string): string =>
  `${c.continued === "share" ? "This chat goes on with one that a teammate sent" : c.continued ? "This chat has messages copied from another one, and this phone can't tell from which" : "This is the chat of a Rivendell job"}${c.continued === "times" ? ". It" : ", and this phone"} calls it “${c.name}”. ${desktop} has its own name for it. That one can be the first words of ${c.continued ? "a" : "the"} job's prompt, so it isn't shown here.`;

/** Whether its title isn't said here, not even in the field of a rename: `name` is this phone's own. */
export const nameHidden = (c: Pick<ManagedChat, "job" | "held">): boolean => c.job || !!c.held;
/** What the field of a rename begins with. Never `name` of such a chat: sent, it would become the title there. */
export const fieldStart = (c: Pick<ManagedChat, "job" | "held" | "title">): string => (nameHidden(c) ? "" : c.title);
/** Why such a chat goes by another name here. Null: it goes by its own. */
export const whyNamed = (c: Pick<ManagedChat, "name" | "continued" | "job" | "held">, desktop: string): string | null =>
  c.job ? jobNamed(c, desktop) : c.held ? `This phone calls this chat “${c.name}”. Its name on ${desktop} reads like a message that Mystical wrote for an agent. That can tell what other chats are about, so it isn't shown here.` : null;

/** Over a list with such chats in it. */
export const namesHeld = (desktop: string): string => `Some names aren't shown. ${desktop} doesn't say in this list whether those chats are a Rivendell job's, and a job's name can be the first words of its prompt. Open one to see which it is.`;

/** The line under a chat's name in a list of one desktop. Two that read the same also get the end of their id. */
export function chatLine(c: ManagedChat, all: readonly ManagedChat[]): string {
  const said = (x: ManagedChat) => [x.projectName, tagLabel(x.tag), day(x.updated)].join(" · ");
  const twin = all.some((x) => x.chatId !== c.chatId && x.name === c.name && said(x) === said(c));
  return twin || c.unsure ? `${said(c)} · id …${c.chatId.slice(-6)}` : said(c);
}
