/** What the screen says about a shared browser. In one place, so nothing says more than is known. */
import type { BrowserLook, BrowserProblem, BrowserTarget } from "./look.ts";
import type { BrowserSeen, BrowserTab, Place } from "./read.ts";

export const plainPlace = (p: Place): string =>
  p.kind === "web" ? `${p.host}${p.path}` : p.kind === "blank" ? "An empty page" : p.kind === "failed" ? "A page that didn't load" : "Not a web page";
export const tabTitle = (t: BrowserTab): string => t.title || (t.place.kind === "web" ? "Page without a title" : plainPlace(t.place));

export function headline(s: BrowserSeen, desktop: string): string {
  if (s.engine === "app") return `Open in the desktop app on ${desktop}`;
  if (s.engine === "unclear") return `Set to the desktop app's own view on ${desktop}`;
  return s.tabs.length ? `Running on ${desktop}` : `Nothing is open on ${desktop}`;
}
export function explain(s: BrowserSeen): string {
  if (s.engine === "app") return "This view lives in that app's window and has sign-ins of its own.";
  if (s.engine === "unclear") return "The desktop doesn't say whether an app shows it right now.";
  if (s.wantsApp) return "This chat is set to the desktop app's own view, but no app shows it, so this is the streamed browser.";
  return s.tabs.length ? "It has no window of its own. The desktop shows it in the chat's design view." : "This chat's browser has no open tab. It may have been closed after 30 quiet minutes, or by a restart.";
}

/** Said before the press, and again under the answer. */
export function scope(t: BrowserTarget, desktop: string, chat: string, project: string): [name: string, value: string][] {
  const parent: [string, string][] = t.tabsOf.k === "parent" ? [["Whose tabs", `Those of “${t.tabsOf.title}”, the chat that started this helper.`]] : [];
  return [["Desktop", desktop], ["Chat", `“${chat}”${parent.length ? ", a helper" : ""}`], ...parent, ["Project", `${project}, going by the chat. The reply names neither, so it can't confirm it.`]];
}
export const SHARED = "The whole project, worktrees included, shares this browser's sign-ins.";
export const PRIVATE = "Page titles and addresses can hold private text. Sign-ins, long parts and what follows ? or # are cut from addresses.";
export const DIALOGS = "In the streamed browser, a page's own pop-up questions are answered with yes by themselves.";
export const BEFORE = "One press asks the desktop which tabs are open. It opens and loads nothing there.";
export const WHY_NO_PICTURE = "Asking for a picture can start the browser, load the last page again and bring another tab to the front. The desktop can't yet send one of a chosen tab without that, so this phone doesn't ask. Clicking and typing stay on the desktop too.";

/**
 * How to get to it. That card's button takes the browser to the card's address when it is on another site
 * by then (design_browser.handle "hello", `keep`), so that is said before the press.
 * `spot`: how to say which chat to look for, where the name alone may not be found there.
 */
export const desktopSteps = (desktop: string, chat: string, of: BrowserTarget["tabsOf"], spot = of.k === "unknown" ? `“${chat}”` : `the chat “${of.k === "parent" ? of.title : chat}”`): string[] => [
  of.k === "unknown" ? `On ${desktop}, find ${spot}. If it is a helper, open the chat that started it.` : `On ${desktop}, open ${spot}.`,
  "Find its Browser card. If the browser has gone to another site since, the card takes it back to the card's address.",
  "Press Preview design.",
];

export const goneLine = (g: BrowserLook["gone"]): string | null =>
  g === "left" ? "What was here was cleared when you left the app." : g === "changed" ? "The chat or its turn changed, so what was here was cleared." : null;

export function sayProblem(p: BrowserProblem, desktop: string): string {
  switch (p.kind) {
    case "not_asked": return p.why === "level" ? `The shared browser needs full access. Someone can give it to this phone on ${desktop}, in Settings, Nodes, under Paired devices.`
      : p.why === "elsewhere" ? "This chat runs on another machine, and so does its browser. Pair this phone with that machine, or look at it there."
        : p.why === "unclear" ? "This app can't tell whose tabs these would be. This chat may be a helper, and a helper uses its parent chat's browser. So nothing was asked."
        : p.why === "unknown" ? `It isn't known yet what ${desktop} lets this phone do.` : "This chat can't be asked about.";
    case "unavailable": return p.why === "off" ? `Experimental is off on ${desktop}. Turn it on there: Settings, System, Experimental.`
      : p.why === "folder" ? "This chat has no project folder, and a shared browser belongs to a project."
        : `${desktop} doesn't have this chat, or its Mystical is too old for a shared browser.`;
    case "access": return `The shared browser needs full access. Someone can give it to this phone on ${desktop}, in Settings, Nodes, under Paired devices.`;
    case "wrong_machine": return `Another machine answers at ${desktop}'s address. Nothing was sent to it.`;
    case "not_paired": return `This phone isn't paired with ${desktop} any more.`;
    case "refused": return p.why === "unpaired" ? `${desktop} removed this phone. Pair it again.`
      : p.why === "clock" ? `The clocks of this phone and ${desktop} are more than two minutes apart. Set them right.`
        : p.why === "network" ? `${desktop} lets this phone in only over another network.` : `${desktop} didn't accept this phone's signature.`;
    case "unreachable": return `${desktop} doesn't answer.`;
    case "address": return `Check ${desktop}'s address in its connection settings.`;
    case "invalid": return `${desktop} didn't take this question.`;
    default: return `${desktop} answered with something this app can't use.`;
  }
}
