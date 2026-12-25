/** What a failed screen says. Never the error: it can quote a chat, and nobody can act on it. */

/**
 * list: the sidebar. chat: transcript and composer. panel: a tab of the right panel. sheet, page:
 * what opens over them. new: the new chat's picks; start: its field and button. row: one entry of
 * a transcript. card: the card that waits. app: everything.
 */
export type Kind = "list" | "chat" | "panel" | "sheet" | "page" | "new" | "start" | "row" | "card" | "app";

export interface Said { title: string; text: string }

const UNSAVED = "What you had typed here and not saved may be gone. A change that had already left isn't sent again, and may have arrived.";

/** Each line is true whatever the cause. `desktop`: its name, where the screen belongs to one. */
export function say(kind: Kind, tries = 0, desktop?: string): Said {
  const there = desktop ?? "your desktop";
  const said = ((): Said => {
    switch (kind) {
      case "list": return { title: "The list couldn't be shown", text: "Nothing on your desktops was stopped or changed by this." };
      case "chat": return { title: "This chat couldn't be shown", text: `What you wrote is kept, and so are the files you picked while the app stays open. Nothing was sent again and no card was answered. This stopped nothing on ${there}.` };
      case "panel": return { title: "This panel couldn't be shown", text: `The chat behind it is still open. ${UNSAVED}` };
      case "sheet": case "page": return { title: "This page couldn't be shown", text: `What is behind it is still open. ${UNSAVED}` };
      case "new": return { title: "The new chat couldn't be shown", text: "What you wrote is kept while the app stays open. Nothing was started again. If a chat was being started, look for it in the list first." };
      case "start": return { title: "The Start button couldn't be shown", text: "What you wrote is kept while the app stays open. Nothing was started again." };
      case "row": return { title: "This part couldn't be shown", text: `The rest of the chat is here. Read this part on ${there}.` };
      case "card": return { title: "A card that needs you couldn't be shown", text: `It wasn't answered. Answer it on ${there}.` };
      case "app": return { title: "The app couldn't draw its screen", text: "What you wrote is kept, and so are the files you picked while the app stays open. Nothing was sent again and no card was answered. This stopped nothing on your desktops." };
    }
  })();
  return tries ? { ...said, title: `${said.title}, again` } : said;
}
