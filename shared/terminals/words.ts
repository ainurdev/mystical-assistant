/** Problems and phases as a person reads them. The first thing to say is whose fault and what still runs. */
import type { Checkout, Target, Terminal, TerminalProblem } from "./client.ts";
import type { Phase } from "./attach.ts";

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?…]$/.test(t) ? "" : "."}` : ""; };

export function sayProblem(p: TerminalProblem, desktop: string): string {
  switch (p.kind) {
    case "unreachable": return `Can't reach ${desktop}.`;
    case "uncertain": return `${desktop} didn't answer, so it may or may not have been done.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "address": return `Check ${desktop}'s address first.`;
    case "not_paired": return `This phone isn't paired with ${desktop}.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again to go on.`
      : p.why === "network" ? `${desktop} doesn't let this phone in over this network.`
        : p.why === "clock" ? `The clocks of this phone and ${desktop} are too far apart.` : `${desktop} refused this phone's signature.`;
    case "access": return `This phone's access on ${desktop} doesn't include terminals. You can change that on ${desktop}, under Settings, Nodes.`;
    case "unavailable": return `${desktop} can't do this from here: ${p.message}.`;
    case "desktop": return `${desktop} couldn't answer that just now.`;
    case "unsettled": return "Look at the last one first: nobody knows yet whether it opened.";
    default: return sentence(p.message);
  }
}

/** Whether asking the same again can help. */
export const canRetry = (p: TerminalProblem): boolean => !["access", "unavailable", "refused", "not_paired", "wrong_machine"].includes(p.kind);

/** `bad`: something is wrong. Null while it is live. */
export function sayPhase(p: Phase, desktop: string): { text: string; bad: boolean } | null {
  switch (p.k) {
    case "off": return { text: `Not connected. It goes on running on ${desktop}.`, bad: false };
    case "connecting": return { text: `Connecting to ${desktop}…`, bad: false };
    case "replay": return { text: "Getting what it printed so far…", bad: false };
    case "live": return null;
    case "waiting": return { text: `Lost the connection to ${desktop}. The terminal goes on there. Connecting again…`, bad: true };
    case "lost": return { text: `${p.problem ? sayProblem(p.problem, desktop) : `The connection to ${desktop} keeps dropping.`} The terminal itself wasn't closed.`, bad: true };
    case "refused": return { text: `${sayProblem(p.problem, desktop)} The terminal itself wasn't closed.`, bad: true };
    case "ended": return p.why === "exited" ? { text: `This terminal ended on ${desktop}.`, bad: false }
      : { text: `${desktop} doesn't have this terminal for you any more. It ended, Mystical restarted there, or this phone's access changed.`, bad: true };
  }
}

export const sayBadLine = (why: "break" | "control" | "long"): string =>
  why === "break" ? "This has a line break in it, which would run the first part at once. Send it a line at a time."
    : why === "control" ? "This has a hidden control character in it, so it isn't sent. Type it instead of pasting."
      : "This is too long for one line in a terminal.";

export const nameOfCheckout = (c: Pick<Checkout, "main" | "branch">): string => `${c.main ? "main checkout" : "worktree"}, on ${c.branch ?? "no branch"}`;
export const nameOfTarget = (t: Target): string => (t.k === "home" ? "home folder" : nameOfCheckout(t));

/** To find it in the desktop's own list, where two can look the same. */
export const markOf = (t: { id: string }): string => `#${t.id.slice(0, 4)}`;

/** What a list calls each one. Where two look the same, the start of its id tells them apart, and stays with it. */
export function namesOf(all: readonly Terminal[]): Map<string, string> {
  const name = (t: Terminal) => t.title || t.shell || "terminal", count = new Map<string, number>();
  for (const t of all) count.set(name(t), (count.get(name(t)) ?? 0) + 1);
  return new Map(all.map((t) => [t.id, count.get(name(t))! > 1 ? `${name(t)} ${markOf(t)}` : name(t)]));
}
