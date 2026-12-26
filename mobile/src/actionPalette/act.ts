/* Where each entry leads, in the app's own navigation. Nothing here writes to a desktop. */
import type { Act, ModelHandoff } from "../../../shared/actionPalette/index.ts";
import type { SidebarNav } from "../sidebar";

export interface Ways {
  nav: Pick<SidebarNav, "openChat" | "openDetail" | "openSheet" | "back">;
  /** The right panel's first tab, or none. */
  tab: string | null;
  handoff: ModelHandoff;
  /** Picks the sidebar's Recent tab and ends its search. */
  onRecent: () => void;
  /** Puts words in the open chat's empty message box. False: it didn't take them. */
  draft: (text: string) => boolean;
}

/** False: it couldn't be done, and nothing else was. */
export function perform(act: Act, { nav, tab, handoff, onRecent, draft }: Ways): boolean {
  /** One step back at a time, so a chat is left the way Back leaves it. */
  const home = () => { while (nav.back()); };
  switch (act.do) {
    // Over the palette, so Back returns to it and the sheet gets its own focus.
    case "new": nav.openSheet({ k: "new", ...(act.machine !== undefined ? { machine: act.machine, project: act.project } : {}) }); return true;
    case "settings": nav.openSheet({ k: "settings" }); return true;
    case "about": if (!tab) return false; nav.openDetail(tab); return true;
    case "tab": nav.openDetail(act.tab); return true;
    case "chat": nav.openChat({ machine: act.machine, id: act.id }); return true;
    case "sidebar": home(); return true;
    case "recent": onRecent(); home(); return true;
    case "draft": if (!draft(act.text)) return false; nav.openChat({ machine: act.machine, id: act.id }); return true;
    case "model":
      nav.openChat({ machine: act.machine, id: act.id }); // the same chat: only what covers it goes
      handoff.ask({ nodeId: act.machine, chatId: act.id, agent: act.agent, account: act.account, model: act.model });
      return true;
  }
}
